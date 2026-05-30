# Dashboard Layout — Order Funnel Analytics

> This document describes the structure and content of the order-funnel analytics
> dashboard. It serves as a textual replacement for screenshot-based documentation.
>
> **Platform**: generic BI tool (e.g. Redash, Metabase, or equivalent)
> **Engine**: Amazon Redshift
>
> **Primary datasets**:
> - **Cohort view** — `orders_funnel` queried directly; 1 row per `order_id`;
>   all steps reference `order_date` as the cohort entry date.
> - **Production view** — `orders_funnel` unpivoted via `UNION ALL`; 1 row per
>   `order_id x step`; each step uses its own real event date (`event_date`).
> - **Intraday event stream** — near-real-time feed of today's orders and step
>   events, refreshed every few minutes.
> - **Merchant rates** — a separate table with merchant-level aggregates
>   (completed orders, GMV, protection attach rate, lead times).

---

## Tab 1 — Production Funnel

**Dataset**: Production view (unpivot)
**Objective**: Show how many orders passed through each step on a given calendar
day/week/month, regardless of when those orders were originally created.

**Key visuals**:
- Waterfall/bar chart — step-by-step order volume using `# <Step>` metrics
  for all 17 production steps from `'Order Created'` to `'Order Completed'`.
- Step-over-step conversion table — each row is a step, columns show:
  volume, step-to-step conversion %, and cumulative E2E conversion %.
- Time-series line chart — daily production volume for a selected step,
  toggled via the `${selected_step}` parameter.
- KPI cards — `# Orders Created`, `# Completed`, `% Completed E2E`,
  `GMV`, `Gross GMV`.
- Filters: date range (`event_date`), `channel`, `order_type_detail`,
  `segment_tier`, `merchant_id`.

---

## Tab 2 — Cohort Funnel

**Dataset**: Cohort view (base table)
**Objective**: For orders created in a given period, show what fraction
progressed through each step — classic retention-style funnel.

**Key visuals**:
- Funnel chart — absolute and relative counts per step, indexed to
  `# Orders Created` = 100%.
- Conversion table — columns: step name, `# <Step>` (order count),
  `# <Step>` (customer count), step-to-step %, E2E %.
- KPI cards — `# Orders Created`, `# Completed`, `% Completed E2E`,
  `GMV`, `Average Completed Ticket`, `Weighted Monthly Interest Rate`.
- Split view — `channel = 'web'` vs `channel = 'app'` side-by-side.
- Filters: cohort date range (`order_date`), `channel`, `flow`,
  `order_type_detail_2`, `customer_tier`, `segment_tier`.

---

## Tab 3 — Today (Intraday)

**Dataset**: Intraday event stream
**Objective**: Real-time monitoring of today's order volume and step
completion as the day progresses.

**Key visuals**:
- Hourly bar chart — orders created and completed by hour of day
  (x-axis: `EXTRACT(hour FROM event_date)`).
- Running-total line — cumulative `# Orders Created` and `# Completed`
  from midnight to current time.
- KPI scorecards — today's counts vs same weekday last week:
  `# Orders Created`, `# Offers Sent`, `# Completed`, `GMV`.
- Heatmap — hour x step, showing volume intensity across the funnel.
- Alert indicators — steps with completion below expected hourly pace
  (threshold configurable).
- Filters: `channel`, `traffic_source`, `order_type_detail`.

---

## Tab 4 — Today Lead Time

**Dataset**: Intraday event stream
**Objective**: Monitor automated-step latency in near-real-time to detect
processing degradation on the current day.

**Key visuals**:
- Distribution histograms — lead-time bands for each automated step:
  `cluster_lt_screening`, `cluster_lt_risk`, `cluster_lt_offer`
  (bands: `0. up to 1 sec` through `4. 5+ min`).
- Percentile table — P50, P90, P95, P99 for screening, risk, and offer
  lead times (in seconds).
- Time-series scatter — individual order lead times plotted over the day;
  color-coded by `channel`.
- KPI cards — median screening lead time, median risk lead time,
  median offer generation time.
- Filters: `channel`, `approval_flow`, `customer_tier`.

---

## Tab 5 — Cohort Curves

**Dataset**: Cohort view
**Objective**: Visualize how cohorts (groups of orders by entry week/month)
convert over time — a "time-to-convert" survival-curve perspective.

**Key visuals**:
- Multi-line chart — each line is a cohort (grouped by
  `DATE_TRUNC('week', order_date)` or `'month'`); y-axis is cumulative
  completion rate; x-axis is days since `order_date`.
- Cohort grid table — rows are cohorts, columns are days elapsed (D+0,
  D+1, D+3, D+7, D+14, D+30), cells show cumulative `% Completed E2E`.
- Cohort comparison — latest N cohorts overlaid for trend comparison.
- KPI cards — median time-to-completion, % completed within 24 hours,
  % completed within 7 days.
- Filters: cohort granularity (`day`/`week`/`month`), `channel`, `flow`,
  `order_type_detail_2`.

---

## Tab 6 — Production Charts

**Dataset**: Production view
**Objective**: Time-series charts of production-mode metrics — volume and GMV
plotted against the real event dates of each step.

**Key visuals**:
- Area/line chart — daily or weekly `# Orders Created`, `# Completed`,
  `GMV` over a rolling 90-day window.
- Step breakdown bar — stacked or grouped bars showing step volumes
  side-by-side for a selected date range.
- Dual-axis chart — `# Offers Sent` (left axis, bars) and
  `% Offer Accepted` (right axis, line) over time.
- Channel split — `web` vs `app` trend lines for `# Orders Created`
  and `# Completed`.
- Filters: date range, `channel`, `segment_tier`, `order_type_detail`,
  `traffic_source`.

---

## Tab 7 — Cohort Charts

**Dataset**: Cohort view
**Objective**: Time-series of cohort-mode metrics plotted by `order_date`,
enabling volume and quality trend analysis.

**Key visuals**:
- Bar + line combo — daily `# Orders Created` (bars) and
  `% Completed E2E` (line).
- Stacked bar — `# Completed` broken down by `order_type_detail_2`
  (First Order / Repeat / Upgrade).
- GMV trend — `GMV` and `Gross GMV` over time.
- Interest-rate trend — `Weighted Monthly Interest Rate` over time,
  segmented by `customer_tier`.
- Filters: date range (`order_date`), `channel`, `flow`,
  `order_type_detail_2`, `customer_tier`, `merchant_size`.

---

## Tab 8 — Customer Profile 1

**Dataset**: Cohort view
**Objective**: Demographic and financial profile breakdown of the customer
base that initiates orders.

**Key visuals**:
- Horizontal bar charts — distribution of `# Orders Created` by:
  `cluster_age`, `gender`, `cluster_income`, `cluster_credit_limit`.
- Stacked bars — `cluster_tenure` (`account_age_months`) split by
  `channel`.
- Scatter plot — `credit_score` (x) vs `% Completed E2E` (y), colored
  by `customer_tier`.
- Table — customer tier breakdown (`1-A` through `5-E`): volume,
  `% Completed E2E`, `GMV`, `Average Completed Ticket`.
- KPI cards — median `age`, median `estimated_income`, median
  `credit_score`, median `account_age_months`.
- Filters: date range, `channel`, `order_type_detail_2`, `gender`.

---

## Tab 9 — Customer Profile 2

**Dataset**: Cohort view
**Objective**: Behavioral and geographic segmentation of the order base.

**Key visuals**:
- Map / choropleth — `# Completed` and `GMV` by `state`.
- Bar chart — top 20 cities by `# Completed`.
- `cluster_ticket` distribution — `# Orders Created` by
  requested-amount band.
- `cluster_installments` distribution — orders by installment-term band.
- Order-sequence analysis — `# Orders Created` and `% Completed E2E`
  by `customer_order_seq` (1st, 2nd, 3rd, … order for each customer).
- `negative_records_count` vs conversion — grouped bar showing
  `% Completed E2E` by number of negative records.
- Filters: date range, `channel`, `state`, `customer_tier`.

---

## Tab 10 — Conversions by Segment

**Dataset**: Cohort view
**Objective**: Slice conversion metrics across all major business segments
to identify high- and low-performing cohorts.

**Key visuals**:
- Pivot / cross-tab table — rows: `segment_tier` (`Premium Segment` /
  `Open Market`), `channel_classification`, `order_type_detail_2`,
  `approval_flow`; columns: `# Orders Created`, `# Completed`,
  `% Completed E2E`, `GMV`.
- Funnel comparison — side-by-side step conversion for
  `segment_tier = 'Premium Segment'` vs `'Open Market'`.
- Heat table — `customer_tier` (rows) x `cluster_income` (columns),
  cell = `% Completed E2E`.
- Traffic source bar — `# Completed` and `% Completed E2E` by
  `traffic_source` (web: `WEB`; app: `CRM` / `SALES` / `PARTNERS` / etc.).
- Filters: date range, `channel`, `flow`, `merchant_size`.

---

## Tab 11 — Dynamic Chart

**Dataset**: Cohort view or Production view (toggled via parameter)
**Objective**: A fully parameterized, analyst-facing exploration chart —
any metric on any dimension over any date range.

**Key visuals**:
- Single configurable chart area — user selects:
  - **Y-axis metric**: any volume metric (`# Orders Created` … `# Completed`),
    conversion rate, or financial metric (`GMV`, `Protection Revenue`).
  - **X-axis / time granularity**: `day` / `week` / `month` / `quarter`.
  - **Color / group-by dimension**: `channel`, `cluster_age`,
    `cluster_income`, `customer_tier`, `merchant_size`, `segment_tier`,
    `order_type_detail_2`, `traffic_source`, `state`, etc.
  - **View mode**: Cohort (by `order_date`) vs Production (by `event_date`).
- Summary table below the chart — breakdowns matching the selected
  group-by.
- Export button (CSV).
- Filters: date range, `channel`, `segment_tier`.

---

## Tab 12 — Repeat Orders

**Dataset**: Cohort view
**Objective**: Analyze the behavior and value of repeat customers — orders
where `order_type_detail_2 = 'TOTAL REPEAT'` or `'REPEAT MIGRATION'`.

**Key visuals**:
- Bar chart — `# Orders Created` split by `order_type_detail_2`
  (First Order / Repeat / Upgrade / Repeat Migration) over time.
- Completion rate comparison — `% Completed E2E` for first orders vs
  repeat orders.
- GMV mix — `GMV` by `order_type_detail_2` as stacked area.
- Channel migration funnel — `channel_classification` breakdown:
  `WEB ONLY` / `APP ONLY` / `MIGRATED WEB TO APP` / `MIGRATED APP TO WEB`.
- `partner_lead_time` distribution — histogram of days between
  `last_web_order_date` and `first_app_order_date` for migrated customers.
- `completed_order_seq` curve — average `% Completed E2E` by completed
  order sequence number (1st through 10th+).
- Filters: date range, `channel`, `flow`, `segment_tier`.

---

## Tab 13 — Lead Time

**Dataset**: Cohort view
**Objective**: Deep-dive into processing and customer-response latency at
every funnel transition.

**Key visuals**:
- Distribution bar charts — lead-time band distributions for each step:
  - Screening (`cluster_lt_screening`, seconds)
  - Risk assessment (`cluster_lt_risk`, seconds)
  - Offer generation (`cluster_lt_offer`, seconds)
  - Offer acceptance (`cluster_lt_acceptance`, hours)
  - Fulfillment (`cluster_lt_fulfillment`, hours from order creation)
  - Completion (`cluster_lt_completion`, hours from order creation)
- Percentile table — P25, P50, P75, P90, P95 for all six transitions,
  segmented by `channel` and `approval_flow`.
- Trend lines — weekly median lead time for each step over the past 90 days.
- Heatmap — `cluster_lt_completion` (rows) x `customer_tier` (columns),
  cell = % of orders in that bucket.
- KPI cards — median lead time for each step (current period vs prior period).
- Filters: date range, `channel`, `approval_flow`, `order_type_detail_2`.

---

## Tab 14 — Policy Results

**Dataset**: Cohort view
**Objective**: Analyze approval policy outcomes — screening rejections,
risk decisions, final-approval results — to support policy calibration.

**Key visuals**:
- Stacked bar — `# Orders Created` split into:
  - Passed screening (`passed_fraud_screening = true`)
  - Rejected at screening (`passed_fraud_screening = false`)
  - Not reached screening
- Screening rejection breakdown — `# Orders Created` by `screening_reason`
  (top 10 reasons, bar chart).
- Risk decision chart — `risk_result` (`APPROVED` / `REJECTED`) volume
  and rates over time; `risk_rejection_reason` breakdown.
- Final approval chart — `final_policy_full_data` (`APPROVED` / `REJECTED`)
  and `approval_rejection_reason` Pareto.
- `approval_flow` split — `Auto - Business Hours` vs `Auto - Off Hours`
  vs `Manual Review - Not eligible for auto approval` volume and conversion.
- A/B test table — `ab_test_id` / `ab_test_group` cross-tab:
  `# Orders Created`, `% Risk Approved`, `% Final Approved`, `% Completed E2E`.
- Filters: date range, `channel`, `customer_tier`, `merchant_size`,
  `strategy_type`.

---

## Tab 15 — Offer Expirations

**Dataset**: Cohort view
**Objective**: Track offers that are at risk of expiring or have already
expired without the customer completing the order.

**Key visuals**:
- Summary KPI cards — `# Offers Sent`, `# Offers Accepted`,
  `% Offer Accepted`, count of `offer_expiration_status = 'Offer Expired'`,
  count of offers about to expire
  (`offer_expiration_status IS NOT NULL AND offer_expiration_status <> 'Offer Expired'`).
- Expiration status bar — `# Orders` grouped by `offer_expiration_status`
  label (days remaining buckets + `'Offer Expired'`).
- `last_step_before_expiration` breakdown — where in the post-offer funnel
  customers dropped off before expiry.
- Trend line — daily expired-offer count vs accepted-offer count.
- Segment breakdown — expired offers by `channel`, `segment_tier`,
  `cluster_income`, `customer_tier`.
- Re-engagement opportunity table — list of orders with offer expiring
  within 3 days: `order_id`, `customer_id`, `merchant_name`,
  `offer_expiration_status`, `last_step_before_expiration`.
- Filters: date range, `channel`, `segment_tier`, `customer_tier`.

---

## Tab 16 — Merchant View

**Dataset**: Cohort view joined with merchant rates
**Objective**: Merchant-level performance analytics for the partner program
and account-management team.

**Key visuals**:
- Merchant leaderboard table — sorted by `GMV` DESC, columns:
  `merchant_name`, `merchant_size`, `segment_tier`, `# Orders Created`,
  `# Completed`, `% Completed E2E`, `GMV`, `Protection Revenue`,
  `# Merchants with Completed Order`, `Weighted Monthly Interest Rate`.
- Category breakdown — `# Completed` and `GMV` by `category_section`
  and `category_description` (treemap or nested bar).
- Seller group view — `seller_group_name` aggregated metrics:
  total GMV, completed orders, E2E conversion rate.
- Protection attach rate by merchant — bar chart of
  `% Completed with Protection` per `merchant_id` (top 20).
- Merchant size funnel comparison — step-by-step conversion for
  `MICRO` / `SMALL` / `MEDIUM` / `LARGE` side-by-side.
- Account manager table — `account_manager` / `team_lead` aggregates:
  `# Completed`, `GMV`, `% Completed E2E`, merchant count.
- `merchant_risk` distribution — `# Completed` by merchant risk label.
- Filters: date range, `merchant_size`, `segment_tier`,
  `category_section`, `account_manager`, `seller_group_name`.
