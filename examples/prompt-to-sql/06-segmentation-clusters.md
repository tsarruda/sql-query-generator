## Prompt

End-to-end completion conversion segmented by customer tier, ticket cluster (requested amount), and age cluster, for the last 30 days.

## Generated SQL

```sql
SELECT
    -- Customer risk grade
    customer_tier,

    -- Ticket cluster (requested amount bands)
    CASE
        WHEN requested_amount >= 0     AND requested_amount <= 1000  THEN 'a. 0-1k'
        WHEN requested_amount >  1000  AND requested_amount <= 5000  THEN 'b. 1k-5k'
        WHEN requested_amount >  5000  AND requested_amount <= 10000 THEN 'c. 5k-10k'
        WHEN requested_amount >  10000 AND requested_amount <= 20000 THEN 'd. 10k-20k'
        WHEN requested_amount >  20000 AND requested_amount <= 30000 THEN 'e. 20k-30k'
        WHEN requested_amount >  30000                               THEN 'f. 30k+'
        ELSE 'N/A'
    END                                                                            AS cluster_ticket,

    -- Age cluster
    CASE
        WHEN age < 18                   THEN 'a. -18 yrs'
        WHEN age BETWEEN 18 AND 25      THEN 'b. 18-25 yrs'
        WHEN age BETWEEN 26 AND 35      THEN 'c. 26-35 yrs'
        WHEN age BETWEEN 36 AND 45      THEN 'd. 36-45 yrs'
        WHEN age BETWEEN 46 AND 60      THEN 'e. 46-60 yrs'
        WHEN age > 60                   THEN 'f. 60+ yrs'
        ELSE 'N/A'
    END                                                                            AS cluster_age,

    -- Volume
    COUNT(order_id)                                                                AS orders,

    -- Completed orders
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)                    AS completed_orders,

    -- E2E conversion rate
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0) * 100.0                                       AS e2e_conversion_rate

FROM orders_funnel
WHERE order_date::date >= CURRENT_DATE - 30
GROUP BY
    customer_tier,
    cluster_ticket,
    cluster_age
ORDER BY
    customer_tier,
    cluster_ticket,
    cluster_age;
```

## Notes

- **Cluster CASE expressions are inline**: Redshift does not allow referencing a column alias in the same `SELECT`'s `GROUP BY` without a subquery; the CASE blocks are repeated in the `GROUP BY` clause by alias (Redshift supports alias references in `GROUP BY`). If the planner rejects alias references, replace with `GROUP BY 1, 2, 3` or repeat the full CASE expressions.
- **Canonical bands**: the `cluster_ticket` and `cluster_age` expressions use the exact band labels defined in the system prompt (e.g. `'a. 0-1k'`, `'b. 18-25 yrs'`) so that downstream dashboards can sort alphabetically to get the correct numeric order.
- **`customer_tier` values**: `'1-A'` through `'5-E'` — already sortable as strings.
- **NULLIF on conversion denominator**: standard guard for segments that may have zero orders (e.g. `age < 18` combined with a high-ticket band).
- **Cohort view**: single `WHERE order_date::date` filter; no production-view unpivot needed.
- **Extensible**: add `channel` to the `GROUP BY` to split the segmentation by web vs app without changing any other logic.
