-- =============================================================================
-- daily_aggregated_funnel.sql
-- =============================================================================
-- Purpose : Cohort daily-aggregate query on orders_funnel.
--           Reference date is order_date for every metric (cohort semantics).
--           1 row per unique combination of all dimension columns.
-- Period  : Default last 30 days (order_date::date >= CURRENT_DATE - 30).
-- Engine  : Amazon Redshift  —  uses GROUP BY ALL (Redshift extension).
-- =============================================================================

SELECT

    -- ---- Time dimensions ----
    order_date::date                                              AS day,
    TO_CHAR(order_date::date, 'YYYY-MM')                          AS month,

    -- Day-of-week label (0 = Sunday in Redshift's EXTRACT dow)
    CASE EXTRACT(dow FROM order_date::date)
        WHEN 0 THEN '0-Sun'
        WHEN 1 THEN '1-Mon'
        WHEN 2 THEN '2-Tue'
        WHEN 3 THEN '3-Wed'
        WHEN 4 THEN '4-Thu'
        WHEN 5 THEN '5-Fri'
        WHEN 6 THEN '6-Sat'
        ELSE 'N/A'
    END                                                           AS day_of_week,

    -- ---- Channel / flow dimensions ----
    channel,
    flow,
    COALESCE(order_type_detail_2, 'N/A')                         AS order_type,

    -- ---- Segment dimensions ----
    COALESCE(segment_tier,         'N/A')                        AS segment_tier,
    COALESCE(traffic_source,       'N/A')                        AS traffic_source,
    COALESCE(customer_tier,        'N/A')                        AS customer_tier,
    COALESCE(seller_size_segment,  'N/A')                        AS seller_size_segment,

    -- ---- Cluster: age ----
    CASE
        WHEN age < 18                    THEN 'a. -18 yrs'
        WHEN age BETWEEN 18 AND 25       THEN 'b. 18-25 yrs'
        WHEN age BETWEEN 26 AND 35       THEN 'c. 26-35 yrs'
        WHEN age BETWEEN 36 AND 45       THEN 'd. 36-45 yrs'
        WHEN age BETWEEN 46 AND 60       THEN 'e. 46-60 yrs'
        WHEN age > 60                    THEN 'f. 60+ yrs'
        ELSE 'N/A'
    END                                                           AS cluster_age,

    -- ---- Cluster: income (estimated_income) ----
    CASE
        WHEN estimated_income >= 0    AND estimated_income <= 1500  THEN 'a. 0-1.5k'
        WHEN estimated_income >  1500 AND estimated_income <= 3000  THEN 'b. 1.5k-3k'
        WHEN estimated_income >  3000 AND estimated_income <= 4500  THEN 'c. 3k-4.5k'
        WHEN estimated_income >  4500 AND estimated_income <= 6000  THEN 'd. 4.5k-6k'
        WHEN estimated_income >  6000 AND estimated_income <= 7500  THEN 'e. 6k-7.5k'
        WHEN estimated_income >  7500                               THEN 'f. 7.5k+'
        ELSE 'N/A'
    END                                                           AS cluster_income,

    -- ---- Cluster: credit_limit ----
    CASE
        WHEN credit_limit >= 0    AND credit_limit <  50    THEN 'a. 0-50'
        WHEN credit_limit >= 50   AND credit_limit <  300   THEN 'b. 50-300'
        WHEN credit_limit >= 300  AND credit_limit <  600   THEN 'c. 300-600'
        WHEN credit_limit >= 600  AND credit_limit <  800   THEN 'd. 600-800'
        WHEN credit_limit >= 800  AND credit_limit <  1000  THEN 'e. 800-1000'
        WHEN credit_limit >= 1000 AND credit_limit <  2000  THEN 'f. 1000-2000'
        WHEN credit_limit >= 2000                           THEN 'g. 2000+'
        ELSE 'N/A'
    END                                                           AS cluster_credit_limit,

    -- ---- Cluster: tenure (account_age_months) ----
    CASE
        WHEN account_age_months >= 0  AND account_age_months <  3   THEN 'a. 0-3 months'
        WHEN account_age_months >= 3  AND account_age_months <  7   THEN 'b. 3-6 months'
        WHEN account_age_months >= 7  AND account_age_months <  13  THEN 'c. 7-12 months'
        WHEN account_age_months >= 13 AND account_age_months <  37  THEN 'd. 13-36 months'
        WHEN account_age_months >= 37 AND account_age_months <  61  THEN 'e. 37-60 months'
        WHEN account_age_months >= 61                                THEN 'f. 60+ months'
        ELSE 'N/A'
    END                                                           AS cluster_tenure,

    -- ---- Cluster: ticket (requested_amount) ----
    CASE
        WHEN requested_amount >= 0     AND requested_amount <= 1000  THEN 'a. 0-1k'
        WHEN requested_amount >  1000  AND requested_amount <= 5000  THEN 'b. 1k-5k'
        WHEN requested_amount >  5000  AND requested_amount <= 10000 THEN 'c. 5k-10k'
        WHEN requested_amount >  10000 AND requested_amount <= 20000 THEN 'd. 10k-20k'
        WHEN requested_amount >  20000 AND requested_amount <= 30000 THEN 'e. 20k-30k'
        WHEN requested_amount >  30000                               THEN 'f. 30k+'
        ELSE 'N/A'
    END                                                           AS cluster_ticket,

    -- ---- Cluster: installments (requested_installments) ----
    CASE
        WHEN requested_installments >= 0  AND requested_installments <= 12 THEN 'a. 0-12 installments'
        WHEN requested_installments >= 13 AND requested_installments <= 24 THEN 'b. 13-24 installments'
        WHEN requested_installments >= 25 AND requested_installments <= 36 THEN 'c. 25-36 installments'
        WHEN requested_installments >= 37 AND requested_installments <= 48 THEN 'd. 37-48 installments'
        WHEN requested_installments >= 49 AND requested_installments <= 60 THEN 'e. 49-60 installments'
        WHEN requested_installments >  60                                  THEN 'f. 60+ installments'
        ELSE 'N/A'
    END                                                           AS cluster_installments,

    -- ---- Cluster: interest rate (monthly_interest_rate) ----
    CASE
        WHEN monthly_interest_rate >= 0 AND monthly_interest_rate <= 2 THEN 'a. < 2%'
        WHEN monthly_interest_rate >  2 AND monthly_interest_rate <= 3 THEN 'b. > 2% and < 3%'
        WHEN monthly_interest_rate >  3 AND monthly_interest_rate <= 4 THEN 'c. > 3% and < 4%'
        WHEN monthly_interest_rate >  4 AND monthly_interest_rate <= 5 THEN 'd. > 4% and < 5%'
        WHEN monthly_interest_rate >  5                                THEN 'e. > 5%'
        ELSE 'No offer'
    END                                                           AS cluster_interest_rate,

    -- ---- Volume metrics ----
    COUNT(order_id)                                               AS orders,
    COUNT(DISTINCT customer_id)                                   AS customers,

    -- ---- Completion metrics ----
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)   AS completed,

    -- ---- GMV (net, completed orders only) ----
    SUM(CASE WHEN completed_date IS NOT NULL
             THEN order_amount ELSE 0 END)                        AS gmv,

    -- ---- Weighted monthly interest rate (never AVG) ----
    SUM(monthly_interest_rate * order_amount)
        / NULLIF(SUM(order_amount), 0)                            AS weighted_monthly_interest_rate,

    -- ---- Protection revenue (completed orders with protection) ----
    SUM(CASE WHEN has_protection = 'true'
              AND completed_date IS NOT NULL
             THEN CAST(protection_premium AS DECIMAL(18,2))
             ELSE 0 END)                                          AS protection_revenue,

    -- ---- E2E conversion rate ----
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)::FLOAT
        / NULLIF(COUNT(order_id), 0)                              AS e2e_conversion_rate

FROM orders_funnel
WHERE order_date::date >= CURRENT_DATE - 30
GROUP BY ALL;
