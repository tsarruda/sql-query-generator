## Prompt

Compare web vs app for the last 30 days: order volume, completion conversion rate, GMV, weighted monthly interest rate, and protection attach rate.

## Generated SQL

```sql
SELECT
    channel,

    -- Volume
    COUNT(order_id)                                                                AS orders,

    -- Completion (E2E) conversion rate
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                       AS e2e_conversion_rate,

    -- GMV (net, completed)
    SUM(CASE WHEN completed_date IS NOT NULL THEN order_amount ELSE 0 END)         AS gmv,

    -- Weighted monthly interest rate across completed orders
    SUM(
        CASE WHEN completed_date IS NOT NULL
             THEN monthly_interest_rate * order_amount ELSE 0 END
    ) / NULLIF(
        SUM(CASE WHEN completed_date IS NOT NULL THEN order_amount ELSE 0 END),
        0
    )                                                                              AS weighted_monthly_interest_rate,

    -- Protection attach rate: customers who added warranty / customers who got an offer
    COUNT(CASE WHEN has_protection = 'true' AND offer_date IS NOT NULL THEN 1 END)
        / NULLIF(
            SUM(CASE WHEN offer_date IS NOT NULL THEN 1 END),
            0
        ) * 100.0                                                                  AS protection_attach_rate

FROM orders_funnel
WHERE order_date::date >= CURRENT_DATE - 30
GROUP BY channel
ORDER BY channel;
```

## Notes

- **`has_protection = 'true'`**: the column is a STRING, not a boolean — single-quoted `'true'` is mandatory.
- **Weighted rate restricted to completed orders**: the `CASE WHEN completed_date IS NOT NULL` guard ensures the rate reflects actual disbursed portfolio, not pipeline.
- **Protection attach rate denominator**: `SUM(CASE WHEN offer_date IS NOT NULL THEN 1 END)` — only orders that received an offer are eligible for the add-on, so they form the correct denominator. `NULLIF(..., 0)` guards against channels with no offers in the period.
- **`NULLIF` on every division**: applied consistently to prevent any division-by-zero.
- **Cohort view**: all metrics share `order_date` as the reference date; the 30-day window is applied once on `order_date::date`.
- **No `CAST(protection_premium AS DECIMAL(18,2))` here**: the attach-rate metric counts rows, not sums premiums, so no monetary cast is needed in this query.
