## Prompt

Average lead time between funnel steps, in hours, by channel, for the last 30 days. Show screening, risk assessment, offer, acceptance, fulfillment, and completion lead times.

## Generated SQL

```sql
SELECT
    channel,

    -- Order created → Fraud screening completed (hours)
    AVG(
        NULLIF(DATEDIFF('minute', order_date, screening_date), 0) / 60.0
    )                                                                             AS avg_hours_to_screening,

    -- Screening → Risk assessment started (hours)
    AVG(
        NULLIF(DATEDIFF('minute', screening_date, risk_assessment_date), 0) / 60.0
    )                                                                             AS avg_hours_screening_to_risk,

    -- Risk assessment → Offer sent (hours)
    AVG(
        NULLIF(DATEDIFF('minute', risk_assessment_date, offer_date), 0) / 60.0
    )                                                                             AS avg_hours_risk_to_offer,

    -- Offer sent → Offer accepted (hours)
    AVG(
        NULLIF(DATEDIFF('minute', offer_date, offer_accepted_date), 0) / 60.0
    )                                                                             AS avg_hours_offer_to_acceptance,

    -- Order created → Fulfillment registered (hours)
    AVG(
        NULLIF(DATEDIFF('minute', order_date, fulfillment_date), 0) / 60.0
    )                                                                             AS avg_hours_to_fulfillment,

    -- Order created → Order completed (end-to-end lead time, hours)
    AVG(
        NULLIF(DATEDIFF('minute', order_date, completed_date), 0) / 60.0
    )                                                                             AS avg_hours_to_completion,

    COUNT(order_id)                                                               AS orders

FROM orders_funnel
WHERE order_date::date >= CURRENT_DATE - 30
GROUP BY channel
ORDER BY channel;
```

## Notes

- **DATEDIFF in minutes then /60.0**: Redshift's `DATEDIFF('hour', ...)` truncates to whole hours, losing sub-hour precision. Using `'minute'` and dividing by `60.0` preserves fractional hours.
- **NULLIF inside AVG**: wrapping the `DATEDIFF` result with `NULLIF(..., 0)` excludes orders where start and end timestamps are identical (same-second events), which would otherwise distort the average with artificial zeros. `AVG` naturally ignores `NULL`.
- **Step boundaries follow the glossary**: screening = `order_date → screening_date`; risk = `screening_date → risk_assessment_date`; offer = `risk_assessment_date → offer_date`; acceptance = `offer_date → offer_accepted_date`; fulfillment and completion are measured from `order_date` (E2E).
- **Cohort view**: all timestamps are absolute dates on the same order row — no unpivot needed.
- **No filter on intermediate NULLs**: `AVG` automatically skips rows where either timestamp is NULL, so each metric reflects only orders that reached that step.
