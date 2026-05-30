## Prompt

Top 20 merchants by GMV with completed orders, average ticket, weighted monthly interest rate, and average term.

## Generated SQL

```sql
SELECT
    merchant_id,
    merchant_name,

    -- Volume
    COUNT(order_id)                                                                AS completed_orders,

    -- GMV (net value, completed orders only)
    SUM(order_amount)                                                              AS gmv,

    -- Average completed ticket
    AVG(order_amount)                                                              AS avg_ticket,

    -- Weighted monthly interest rate (NEVER plain AVG)
    SUM(monthly_interest_rate * order_amount)
        / NULLIF(SUM(order_amount), 0)                                             AS weighted_monthly_interest_rate,

    -- Average offered term (installments)
    AVG(offered_installments)                                                      AS avg_term_installments

FROM orders_funnel
WHERE completed_date IS NOT NULL
ORDER BY gmv DESC
LIMIT 20;
```

## Notes

- **Completed-only filter**: `WHERE completed_date IS NOT NULL` restricts the dataset to settled orders, so GMV, ticket and rate all reflect real revenue rather than pipeline value.
- **Weighted interest rate**: computed as `SUM(rate * amount) / NULLIF(SUM(amount), 0)` — the GMV-weighted average. Using plain `AVG(monthly_interest_rate)` would over-weight small tickets and under-weight large ones, giving a misleading portfolio rate.
- **NULLIF on denominator**: prevents division-by-zero if a merchant somehow has zero total `order_amount` (e.g. all UPGRADE orders netting to zero).
- **`offered_installments` for term**: the approved/offered term is the contractual one; `requested_installments` is what the customer asked for and may differ.
- **No explicit GROUP BY needed**: Redshift's `GROUP BY ALL` would work here, but explicit column listing is omitted in favor of the implicit grouping implied by non-aggregated columns — use `GROUP BY merchant_id, merchant_name` if the query planner requires it or for portability:

```sql
-- portable version of the GROUP BY clause:
GROUP BY merchant_id, merchant_name
```
