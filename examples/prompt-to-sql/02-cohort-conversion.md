## Prompt

Conversion rates by weekly order cohort for the main steps: screening passed, risk approved, offer sent, offer accepted, and order completed.

## Generated SQL

```sql
SELECT
    DATE_TRUNC('week', order_date)                                                AS cohort_week,

    COUNT(order_id)                                                               AS orders,

    -- Screening: passed fraud/eligibility check
    SUM(CASE WHEN passed_fraud_screening = true THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_passed_screening,

    -- Risk: credit policy approved
    SUM(CASE WHEN risk_result = 'APPROVED' THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_risk_approved,

    -- Offer sent
    SUM(CASE WHEN offer_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_offer_sent,

    -- Offer accepted by the customer
    SUM(CASE WHEN offer_accepted_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_offer_accepted,

    -- Order completed (E2E)
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                      AS pct_completed

FROM orders_funnel
GROUP BY DATE_TRUNC('week', order_date)
ORDER BY cohort_week DESC;
```

## Notes

- **Cohort view**: `DATE_TRUNC('week', order_date)` groups every order by the ISO week in which it was created; all conversion rates share the same denominator (`COUNT(order_id)` for that week).
- **No date filter**: the query returns all history so an analyst can compare cohort maturity across weeks. Add `WHERE order_date >= CURRENT_DATE - 90` to restrict to recent cohorts.
- **Step progression**: the five steps follow the canonical funnel sequence — screening → risk → offer sent → offer accepted → completed — making drop-off at each gate immediately visible.
- **NULLIF**: applied on every division to handle weeks with zero orders (e.g. data-load gaps).
- **No production-view unpivot needed**: cohort questions use direct column flags, not the `event_date` / `step` unpivot construct.
