## Prompt

Daily funnel for the last 30 days by channel: orders, % passed screening, % risk approved, % offer accepted, completed, GMV, and end-to-end conversion rate.

## Generated SQL

```sql
SELECT
    order_date::date                                                              AS order_day,
    channel,

    COUNT(order_id)                                                               AS orders,

    -- Screening pass rate
    SUM(CASE WHEN passed_fraud_screening = true THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_passed_screening,

    -- Risk approval rate (among screened)
    SUM(CASE WHEN risk_result = 'APPROVED' THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_risk_approved,

    -- Offer acceptance rate
    SUM(CASE WHEN offer_accepted_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_offer_accepted,

    -- Completed orders
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)                   AS completed_orders,

    -- GMV (net, completed only)
    SUM(CASE WHEN completed_date IS NOT NULL THEN order_amount ELSE 0 END)        AS gmv,

    -- End-to-end conversion
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS e2e_conversion_rate

FROM orders_funnel
WHERE order_date::date >= CURRENT_DATE - 30
GROUP BY order_date::date, channel
ORDER BY order_day DESC, channel;
```

## Notes

- **Cohort view**: every metric is anchored to `order_date`, so the denominator is always the full cohort created on that day, not a daily activity count.
- **Safe division**: every rate uses `NULLIF(COUNT(order_id), 0)` to prevent division-by-zero on days with no orders.
- **GMV**: defined as `SUM(order_amount)` restricted to rows where `completed_date IS NOT NULL` (net value, consistent with the glossary).
- **E2E conversion**: completed / created — the standard end-to-end metric for the funnel.
- **No weighted rate here**: interest rate is not requested, so `AVG`/weighted-rate logic is not needed.
- The query hits `orders_funnel` (the unified table) so both channels appear in a single result set grouped by `channel`.
