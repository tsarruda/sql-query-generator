-- =============================================================================
-- orders_funnel_production_view.sql
-- =============================================================================
-- Purpose : Production (unpivot) view of the order funnel.
--
-- COHORT vs PRODUCTION:
--   Cohort   — reference date is order_date for every step; 1 row per order_id.
--              Use: "Of the orders created on day X, how many converted?"
--   Production — each step uses its OWN real completion date; 1 row per
--              (order_id × step) via UNION ALL unpivot.
--              Use: "On day X, how many orders passed through step Y?"
--
-- This file implements the PRODUCTION view.  The outer query (bottom of file)
-- further aggregates to one row per (event_date, step) for the last 30 days.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- Inner: unpivot template — 1 row per (order_id × step)
-- ---------------------------------------------------------------------------
WITH orders_funnel_qs AS (
  SELECT
    order_id, session_id, request_validity,
    requested_installments, requested_amount,
    credit_limit, estimated_income, passed_fraud_screening,
    screening_reason, screening_reason_detail,
    risk_result, risk_rejection_reason, offer_validity,
    offered_installments, installment_amount,
    offered_amount, order_amount, order_amount_gross,
    monthly_interest_rate, monthly_cet, platform_id, order_number,
    final_approval_result, final_policy_full_data,
    final_policy_min_data, approval_rejection_reason,
    order_date, screening_date, risk_assessment_date, risk_assessment_finished_date,
    offer_date, offer_accepted_date, register_date,
    email_verification_date, phone_verification_date,
    id_upload_date, id_document_date, identity_check_date,
    personal_data_date, address_date, final_approval_date,
    final_approval_analyses_date, payment_method_date,
    order_issued_date, order_confirmed_date, fulfillment_date,
    completed_date, merchant_id, merchant_name,
    category_description, merchant_legal_name, merchant_trade_name, merchant_size,
    primary_category_code, customer_id, account_age_months, age, gender,
    city, state, occupation_code, base_credit_limit, credit_score,
    negative_records_count, customer_tier, merchant_risk,
    utm_source, utm_medium, utm_campaign, lead_form_type,
    order_type, traffic_source, contact_medium, campaign,
    crm_track, offer_expiration_status, last_step_before_expiration,
    fulfillment_error_date, fulfillment_error, protection_type, protection_rate,
    has_protection, protection_premium, ab_test_id, ab_test_group,
    strategy_type, approval_flow, blocklist_flag, repeat_order_type,
    seller_group_id, seller_group_name, seller_size_segment, enabled_features,
    onboarding_flow, account_manager, team_lead, "Lead Source", "Returning Base",
    segment_tier, flow, vip_list, category_section, category_division, category_group,
    category_class, channel, customer_order_seq, completed_order_seq,
    order_type_detail, order_type_detail_2, total_completed_orders,
    order_seq, first_order, channel_classification,
    channel_classification_completed, last_web_order_date,
    first_app_order_date, partner_lead_time, max_credit_limit, active_installments_sum
  FROM orders_funnel
),

-- ---------------------------------------------------------------------------
-- Unpivot: one UNION ALL branch per funnel step
-- event_date = the real date this step occurred for this order
-- ---------------------------------------------------------------------------
unpivoted AS (
  SELECT * FROM (

    SELECT *, order_date AS event_date, 'Order Created' AS step
      FROM orders_funnel_qs
     WHERE order_date IS NOT NULL

    UNION ALL

    -- Data Enriched: web orders pass at order_date;
    -- app orders pass only when NOT rejected at screening
    SELECT *,
           CASE
             WHEN channel = 'web' THEN order_date
             WHEN channel = 'app'
              AND screening_reason <> 'Rejected - customer or merchant not eligible'
             THEN order_date
           END AS event_date,
           'Data Enriched' AS step
      FROM orders_funnel_qs
     WHERE channel = 'web'
        OR (channel = 'app'
            AND screening_reason <> 'Rejected - customer or merchant not eligible')

    UNION ALL

    SELECT *, screening_date AS event_date, 'Fraud Screening' AS step
      FROM orders_funnel_qs
     WHERE screening_date IS NOT NULL
       AND passed_fraud_screening = true

    UNION ALL

    SELECT *, risk_assessment_date AS event_date, 'Risk Assessment' AS step
      FROM orders_funnel_qs
     WHERE risk_assessment_date IS NOT NULL
       AND risk_result = 'APPROVED'

    UNION ALL

    SELECT *, offer_date AS event_date, 'Offer Sent' AS step
      FROM orders_funnel_qs
     WHERE offer_date IS NOT NULL

    UNION ALL

    SELECT *, offer_accepted_date AS event_date, 'Offer Accepted' AS step
      FROM orders_funnel_qs
     WHERE offer_accepted_date IS NOT NULL

    UNION ALL

    SELECT *, email_verification_date AS event_date, 'Email Verification' AS step
      FROM orders_funnel_qs
     WHERE email_verification_date IS NOT NULL

    UNION ALL

    SELECT *, phone_verification_date AS event_date, 'Phone Verification' AS step
      FROM orders_funnel_qs
     WHERE phone_verification_date IS NOT NULL

    UNION ALL

    SELECT *, id_upload_date AS event_date, 'ID Upload Started' AS step
      FROM orders_funnel_qs
     WHERE id_upload_date IS NOT NULL

    UNION ALL

    SELECT *, id_document_date AS event_date, 'ID Document Check' AS step
      FROM orders_funnel_qs
     WHERE id_document_date IS NOT NULL

    UNION ALL

    SELECT *, identity_check_date AS event_date, 'Identity Verification' AS step
      FROM orders_funnel_qs
     WHERE identity_check_date IS NOT NULL

    UNION ALL

    SELECT *, personal_data_date AS event_date, 'Personal Data' AS step
      FROM orders_funnel_qs
     WHERE personal_data_date IS NOT NULL

    UNION ALL

    SELECT *, address_date AS event_date, 'Address' AS step
      FROM orders_funnel_qs
     WHERE address_date IS NOT NULL

    UNION ALL

    SELECT *, final_approval_date AS event_date, 'Final Approval' AS step
      FROM orders_funnel_qs
     WHERE final_approval_date IS NOT NULL
       AND final_policy_full_data = 'APPROVED'

    UNION ALL

    SELECT *, payment_method_date AS event_date, 'Payment Method Verified' AS step
      FROM orders_funnel_qs
     WHERE payment_method_date IS NOT NULL

    UNION ALL

    SELECT *, order_issued_date AS event_date, 'Order Issued' AS step
      FROM orders_funnel_qs
     WHERE order_issued_date IS NOT NULL

    UNION ALL

    SELECT *, order_confirmed_date AS event_date, 'Order Confirmed' AS step
      FROM orders_funnel_qs
     WHERE order_confirmed_date IS NOT NULL

    UNION ALL

    SELECT *, fulfillment_date AS event_date, 'Fulfillment Registered' AS step
      FROM orders_funnel_qs
     WHERE fulfillment_date IS NOT NULL

    UNION ALL

    SELECT *, completed_date AS event_date, 'Order Completed' AS step
      FROM orders_funnel_qs
     WHERE completed_date IS NOT NULL

  ) AS sub
  WHERE event_date IS NOT NULL
)

-- ---------------------------------------------------------------------------
-- Outer: aggregate to (event_date, step) for the last 30 days
-- ---------------------------------------------------------------------------
SELECT
    event_date::date                                                        AS event_date,
    step,
    COUNT(order_id)                                                         AS orders,
    COUNT(DISTINCT customer_id)                                             AS customers,
    SUM(CASE WHEN completed_date IS NOT NULL THEN order_amount ELSE 0 END) AS gmv,
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)            AS completed_orders,
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)::FLOAT
        / NULLIF(COUNT(order_id), 0)                                        AS e2e_conversion_rate,
    SUM(monthly_interest_rate * order_amount)
        / NULLIF(SUM(order_amount), 0)                                      AS weighted_monthly_interest_rate
FROM unpivoted
WHERE event_date::date >= CURRENT_DATE - 30
GROUP BY 1, 2
ORDER BY 1, 2;
