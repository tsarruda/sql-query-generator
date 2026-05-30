-- =============================================================================
-- orders_funnel_etl.sql
-- =============================================================================
-- Purpose : ETL that builds the unified orders_funnel table.
-- Grain   : 1 row per order_id (checkout simulation / request).
-- Refresh : Daily, scheduled in the BI tool.
-- Engine  : Amazon Redshift
--
-- Architecture:
--   orders_funnel_web  = UNION ALL(orders_funnel_web_historical,  orders_funnel_web_recent)
--   orders_funnel_app  = UNION ALL(orders_funnel_app_historical,  orders_funnel_app_recent)
--   orders_funnel      = UNION ALL(orders_funnel_web, orders_funnel_app)
--     + analytical CTEs:
--       prior_completed_orders  — completed-order count before the current order_date
--       channel_classification  — WEB ONLY / APP ONLY / MIGRATED WEB TO APP / MIGRATED APP TO WEB
--       partners                — first order date via PARTNERS traffic_source (flow='Funnel')
--       web_orders              — last web-channel order date per customer
--       partner_lead_time       — DATEDIFF(day, last_web_order_date, first_app_order_date)
--       max_limit               — MAX(credit_limit) over prior orders per (customer_id, order_date, order_id)
-- =============================================================================


-- ---------------------------------------------------------------------------
-- STEP 1 — Rebuild orders_funnel_web
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS orders_funnel_web;

CREATE TABLE orders_funnel_web AS (
    SELECT * FROM orders_funnel_web_historical
    UNION ALL
    SELECT * FROM orders_funnel_web_recent
);


-- ---------------------------------------------------------------------------
-- STEP 2 — Rebuild orders_funnel_app
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS orders_funnel_app;

CREATE TABLE orders_funnel_app AS (
    SELECT * FROM orders_funnel_app_historical
    UNION ALL
    SELECT * FROM orders_funnel_app_recent
);


-- ---------------------------------------------------------------------------
-- STEP 3 — Rebuild orders_funnel (unified, enriched)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS orders_funnel;

CREATE TABLE orders_funnel AS (

WITH

-- ---- Base: add a literal channel column to each source ----

web_base AS (
    SELECT
        *,
        'web' AS channel
    FROM orders_funnel_web
),

app_base AS (
    SELECT
        *,
        'app' AS channel
    FROM orders_funnel_app
),

-- Unified base before analytical enrichment
unified_base AS (
    SELECT * FROM web_base
    UNION ALL
    SELECT * FROM app_base
),

-- ---- Analytical CTE 1: prior_completed_orders ----
-- For each order, count how many orders the same customer completed
-- BEFORE the current order_date (exclusive).

prior_completed_orders AS (
    SELECT
        order_id,
        COUNT(CASE WHEN completed_date IS NOT NULL
                        AND b2.order_date < b1.order_date
                   THEN b2.order_id END)
            AS prior_completed_order_count
    FROM unified_base b1
    LEFT JOIN unified_base b2
           ON b1.customer_id = b2.customer_id
    GROUP BY order_id
),

-- ---- Analytical CTE 2: channel_classification ----
-- Derives whether a customer is WEB ONLY, APP ONLY,
-- MIGRATED WEB TO APP, or MIGRATED APP TO WEB.
-- Logic: compare MIN(order_date) for web vs MIN(order_date) for app.

channel_classification AS (
    SELECT
        customer_id,
        MIN(CASE WHEN channel = 'web' THEN order_date END) AS first_web_order_date,
        MIN(CASE WHEN channel = 'app' THEN order_date END) AS first_app_order_date_cc,
        CASE
            WHEN MIN(CASE WHEN channel = 'web' THEN order_date END) IS NOT NULL
             AND MIN(CASE WHEN channel = 'app' THEN order_date END) IS NULL
                THEN 'WEB ONLY'
            WHEN MIN(CASE WHEN channel = 'web' THEN order_date END) IS NULL
             AND MIN(CASE WHEN channel = 'app' THEN order_date END) IS NOT NULL
                THEN 'APP ONLY'
            WHEN MIN(CASE WHEN channel = 'web' THEN order_date END) IS NOT NULL
             AND MIN(CASE WHEN channel = 'app' THEN order_date END) IS NOT NULL
             AND MIN(CASE WHEN channel = 'web' THEN order_date END)
                 <= MIN(CASE WHEN channel = 'app' THEN order_date END)
                THEN 'MIGRATED WEB TO APP'
            WHEN MIN(CASE WHEN channel = 'web' THEN order_date END) IS NOT NULL
             AND MIN(CASE WHEN channel = 'app' THEN order_date END) IS NOT NULL
             AND MIN(CASE WHEN channel = 'app' THEN order_date END)
                 < MIN(CASE WHEN channel = 'web' THEN order_date END)
                THEN 'MIGRATED APP TO WEB'
            ELSE NULL
        END AS channel_classification
    FROM unified_base
    GROUP BY customer_id
),

-- ---- Analytical CTE 3: partners ----
-- Per customer: first order_date where traffic_source = 'PARTNERS'
-- and flow = 'Funnel' → first_app_order_date (via partners traffic).

partners AS (
    SELECT
        customer_id,
        MIN(CASE WHEN traffic_source = 'PARTNERS'
                  AND flow = 'Funnel'
                 THEN order_date END) AS first_app_order_date
    FROM unified_base
    GROUP BY customer_id
),

-- ---- Analytical CTE 4: web_orders ----
-- Per customer: last order_date where channel = 'web'.

web_orders AS (
    SELECT
        customer_id,
        MAX(CASE WHEN channel = 'web' THEN order_date END) AS last_web_order_date
    FROM unified_base
    GROUP BY customer_id
),

-- ---- Analytical CTE 5: partner_lead_time ----
-- Days between a customer's last web order and their first partners order.

partner_lead_time AS (
    SELECT
        w.customer_id,
        DATEDIFF(day, w.last_web_order_date, p.first_app_order_date)
            AS partner_lead_time
    FROM web_orders  w
    LEFT JOIN partners p ON p.customer_id = w.customer_id
),

-- ---- Analytical CTE 6: max_limit ----
-- Per (customer_id, order_date, order_id): the MAX(credit_limit) seen
-- in the customer's prior orders (orders with an earlier order_date).

max_limit AS (
    SELECT
        b1.order_id,
        MAX(b2.credit_limit) AS max_credit_limit
    FROM unified_base b1
    LEFT JOIN unified_base b2
           ON b1.customer_id = b2.customer_id
          AND b2.order_date  < b1.order_date
    GROUP BY b1.order_id
)

-- ---- Final SELECT: join all CTEs back to unified_base ----

SELECT
    ub.order_id,
    ub.session_id,
    ub.request_validity,
    ub.requested_installments,
    ub.requested_amount,
    ub.credit_limit,
    ub.estimated_income,
    ub.passed_fraud_screening,
    ub.screening_reason,
    ub.screening_reason_detail,
    ub.risk_result,
    ub.risk_rejection_reason,
    ub.offer_validity,
    ub.offered_installments,
    ub.installment_amount,
    ub.offered_amount,
    ub.order_amount,
    ub.order_amount_gross,
    ub.monthly_interest_rate,
    ub.monthly_cet,
    ub.platform_id,
    ub.order_number,
    ub.final_approval_result,
    ub.final_policy_full_data,
    ub.final_policy_min_data,
    ub.approval_rejection_reason,
    ub.order_date,
    ub.screening_date,
    ub.risk_assessment_date,
    ub.risk_assessment_finished_date,
    ub.offer_date,
    ub.offer_accepted_date,
    ub.register_date,
    ub.email_verification_date,
    ub.phone_verification_date,
    ub.id_upload_date,
    ub.id_document_date,
    ub.identity_check_date,
    ub.personal_data_date,
    ub.address_date,
    ub.final_approval_date,
    ub.final_approval_analyses_date,
    ub.payment_method_date,
    ub.order_issued_date,
    ub.order_confirmed_date,
    ub.fulfillment_date,
    ub.completed_date,
    ub.merchant_id,
    ub.merchant_name,
    ub.category_description,
    ub.merchant_legal_name,
    ub.merchant_trade_name,
    ub.merchant_size,
    ub.primary_category_code,
    ub.customer_id,
    ub.account_age_months,
    ub.age,
    ub.gender,
    ub.city,
    ub.state,
    ub.occupation_code,
    ub.base_credit_limit,
    ub.credit_score,
    ub.negative_records_count,
    ub.customer_tier,
    ub.merchant_risk,
    ub.utm_source,
    ub.utm_medium,
    ub.utm_campaign,
    ub.lead_form_type,
    ub.order_type,
    ub.traffic_source,
    ub.contact_medium,
    ub.campaign,
    ub.crm_track,
    ub.offer_expiration_status,
    ub.last_step_before_expiration,
    ub.fulfillment_error_date,
    ub.fulfillment_error,
    ub.protection_type,
    ub.protection_rate,
    ub.has_protection,
    CAST(ub.protection_premium AS DECIMAL(18,2))     AS protection_premium,
    ub.ab_test_id,
    ub.ab_test_group,
    ub.strategy_type,
    ub.approval_flow,
    ub.blocklist_flag,
    ub.repeat_order_type,
    ub.seller_group_id,
    ub.seller_group_name,
    ub.seller_size_segment,
    ub.enabled_features,
    ub.onboarding_flow,
    ub.account_manager,
    ub.team_lead,
    ub."Lead Source",
    ub."Returning Base",
    ub.segment_tier,
    ub.flow,
    ub.vip_list,
    ub.category_section,
    ub.category_division,
    ub.category_group,
    ub.category_class,
    ub.channel,
    ub.customer_order_seq,
    ub.completed_order_seq,
    ub.order_type_detail,
    ub.order_type_detail_2,
    ub.total_completed_orders,
    ub.order_seq,
    ub.first_order,

    -- Analytical enrichment columns
    pco.prior_completed_order_count,
    cc.channel_classification,
    wo.last_web_order_date,
    pa.first_app_order_date,
    plt.partner_lead_time,
    ml.max_credit_limit,
    ub.active_installments_sum

FROM unified_base ub

LEFT JOIN prior_completed_orders pco ON pco.order_id           = ub.order_id
LEFT JOIN channel_classification  cc  ON cc.customer_id         = ub.customer_id
LEFT JOIN web_orders              wo  ON wo.customer_id         = ub.customer_id
LEFT JOIN partners                pa  ON pa.customer_id         = ub.customer_id
LEFT JOIN partner_lead_time       plt ON plt.customer_id        = ub.customer_id
LEFT JOIN max_limit               ml  ON ml.order_id            = ub.order_id

);
