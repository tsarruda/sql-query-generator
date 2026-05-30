# Prompt-to-SQL Examples

These six examples illustrate the kinds of natural-language analyst requests the order-funnel SQL generator translates into ready-to-run Amazon Redshift queries.

| # | File | Description |
|---|------|-------------|
| 1 | [01-daily-funnel.md](01-daily-funnel.md) | Daily cohort funnel for the last 30 days by channel: orders, step conversion rates, GMV, and E2E conversion. |
| 2 | [02-cohort-conversion.md](02-cohort-conversion.md) | Weekly cohort conversion rates across the five main funnel steps (screening → risk → offer → acceptance → completion). |
| 3 | [03-lead-time.md](03-lead-time.md) | Average lead time in hours between each funnel step pair, by channel, for the last 30 days. |
| 4 | [04-top-merchants.md](04-top-merchants.md) | Top 20 merchants by completed GMV, with average ticket, weighted monthly interest rate, and average term. |
| 5 | [05-web-vs-app.md](05-web-vs-app.md) | Side-by-side comparison of web vs app: order volume, E2E conversion, GMV, weighted interest rate, and protection attach rate. |
| 6 | [06-segmentation-clusters.md](06-segmentation-clusters.md) | E2E conversion segmented by customer tier, ticket cluster, and age cluster, with inline CASE band expressions. |
