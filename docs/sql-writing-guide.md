# SQL Writing Guide — Amazon Redshift & Redash

> Practical reference for writing analytical queries against the `orders_funnel`
> schema. Covers Redshift architecture, SQL syntax, table design, optimization
> patterns, known limitations and Redash parameterization. All examples use the
> generic `orders_funnel` domain unless noted otherwise.

---

## 1. Amazon Redshift Overview

### What Redshift Is

Amazon Redshift is a **fully managed, petabyte-scale data warehouse** built on a
massively-parallel-processing (MPP) architecture. Key characteristics that affect
how you write queries:

| Property | Detail |
|---|---|
| **Storage model** | Columnar — each column stored separately on disk |
| **Execution model** | MPP — query work split across multiple compute nodes (slices) |
| **SQL dialect** | PostgreSQL 8.0.2 heritage + many proprietary extensions |
| **Strong at** | Full-table scans, aggregations, large joins on distributed keys |
| **Weak at** | Point lookups by primary key, frequent small updates, row-level triggers |

### Why Columnar Matters for Queries

Because each column lives in its own storage block, Redshift only reads the
columns your query actually references. A `SELECT *` on a 200-column table
forces the engine to read 200 column stores instead of the 5 you actually need.
This is the single biggest practical insight for writing fast analytical SQL.

### Node Architecture

Redshift distributes table rows across **slices** (virtual processing units). A
typical cluster has a leader node (query planning) and one or more compute nodes,
each with multiple slices. The `DISTKEY` on a table controls which slice each row
lands on; the `SORTKEY` controls the physical on-disk ordering within a slice.

---

## 2. Data Types and Recommendations

### Choosing the Right Type

| Use case | Recommended type | Avoid |
|---|---|---|
| Integer identifiers | `BIGINT` / `INTEGER` | `VARCHAR` for numeric ids |
| Monetary values | `DECIMAL(18,2)` | `FLOAT` / `REAL` (precision loss) |
| Timestamps | `TIMESTAMP` (no TZ) or `TIMESTAMPTZ` | `VARCHAR` for dates |
| Short codes, flags | `VARCHAR(n)` with a tight `n` | Unbounded `VARCHAR(MAX)` |
| Boolean-like flags stored as text | `VARCHAR(5)` — e.g. `'true'`/`'false'` | Assuming actual `BOOLEAN` |
| JSON / semi-structured | `SUPER` (Redshift native) | `VARCHAR(MAX)` with string parsing |

### Encoding Recommendations

Redshift compresses each column independently. Choosing a good encoding reduces
both storage and I/O:

| Data characteristic | Good encoding |
|---|---|
| General text / VARCHAR | `ZSTD` |
| Timestamps, sequential numbers | `AZ64` |
| Low-cardinality text (≤ 256 distinct values) | `BYTEDICT` |
| High-cardinality text (UUIDs, hashes) | `ZSTD` |
| Columns rarely or never filtered | `ZSTD` |

> When you run `ANALYZE COMPRESSION table_name;`, Redshift inspects the data and
> suggests the best encoding for each column. Use it after initial data load.

### The `DECIMAL(18,2)` Rule for Money

Always cast monetary columns to `DECIMAL(18,2)` before aggregation:

```sql
-- Correct
SELECT SUM(CAST(protection_premium AS DECIMAL(18,2))) AS total_premium
FROM orders_funnel
WHERE has_protection = 'true';

-- Wrong — FLOAT can silently accumulate rounding errors
SELECT SUM(protection_premium::FLOAT) FROM orders_funnel;
```

---

## 3. Supported SQL Commands

### DDL — Data Definition Language

```sql
-- Create a table with distribution and sort keys
CREATE TABLE orders_summary (
    order_date  DATE         NOT NULL,
    channel     VARCHAR(10)  ENCODE BYTEDICT,
    merchant_id BIGINT,
    order_count INTEGER,
    gmv         DECIMAL(18,2)
)
DISTSTYLE KEY DISTKEY (merchant_id)
SORTKEY (order_date);

-- Add a column (Redshift supports ALTER TABLE ADD COLUMN)
ALTER TABLE orders_summary ADD COLUMN avg_ticket DECIMAL(18,2);

-- Drop a table
DROP TABLE IF EXISTS orders_summary;

-- Truncate (fast delete, not logged row-by-row)
TRUNCATE orders_summary;
```

> Note: `ALTER TABLE DROP COLUMN` requires a full table rebuild — plan ahead.

### DML — Data Manipulation Language

```sql
-- Insert from a SELECT
INSERT INTO orders_summary (order_date, channel, merchant_id, order_count, gmv)
SELECT
    order_date::date,
    channel,
    merchant_id,
    COUNT(order_id),
    SUM(order_amount)
FROM orders_funnel
WHERE completed_date IS NOT NULL
GROUP BY ALL;

-- Update (use CTEs or subqueries for multi-table logic)
UPDATE orders_summary
SET    avg_ticket = gmv / NULLIF(order_count, 0);

-- Delete
DELETE FROM orders_summary WHERE order_date < '2022-01-01';
```

### DCL — Data Control Language

```sql
GRANT SELECT ON orders_funnel TO GROUP analytics_team;
REVOKE ALL ON orders_funnel FROM GROUP untrusted;
```

---

## 4. SELECT Syntax — Core and Redshift Extras

### Standard SELECT Structure

```sql
SELECT  <columns or expressions>
FROM    <table or subquery>
[JOIN   <other_table> ON <condition>]
[WHERE  <filter>]
[GROUP  BY <columns>]
[HAVING <aggregate filter>]
[ORDER  BY <columns>]
[LIMIT  n];
```

### Redshift-Only Extensions

#### `QUALIFY` — Filter on a Window Function Result

Without `QUALIFY`, filtering a window function requires a subquery:

```sql
-- Standard SQL (verbose)
SELECT * FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_date DESC) AS rn
    FROM orders_funnel
) WHERE rn = 1;

-- Redshift QUALIFY (cleaner)
SELECT *
FROM orders_funnel
QUALIFY ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_date DESC) = 1;
```

#### `GROUP BY ALL` — Auto-group by All Non-aggregated Columns

```sql
-- Instead of listing every dimension column in GROUP BY:
SELECT
    order_date::date  AS day,
    channel,
    customer_tier,
    COUNT(order_id)   AS orders,
    SUM(order_amount) AS gmv
FROM orders_funnel
WHERE completed_date IS NOT NULL
GROUP BY ALL;
```

#### `SELECT * EXCLUDE` — Return All Columns Except Some

```sql
SELECT * EXCLUDE (customer_id, estimated_income, credit_score)
FROM orders_funnel
WHERE order_date::date = CURRENT_DATE - 1
LIMIT 100;
```

### Window Functions

Window functions operate across a set of rows related to the current row without
collapsing them (unlike `GROUP BY`):

```sql
-- Running total of GMV by channel
SELECT
    order_date::date                              AS day,
    channel,
    SUM(order_amount)                             AS daily_gmv,
    SUM(SUM(order_amount)) OVER (
        PARTITION BY channel
        ORDER BY order_date::date
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )                                             AS cumulative_gmv
FROM orders_funnel
WHERE completed_date IS NOT NULL
  AND order_date >= CURRENT_DATE - 90
GROUP BY ALL;

-- Rank merchants by GMV within each category
SELECT
    category_description,
    merchant_name,
    SUM(order_amount) AS gmv,
    RANK() OVER (PARTITION BY category_description ORDER BY SUM(order_amount) DESC) AS gmv_rank
FROM orders_funnel
WHERE completed_date IS NOT NULL
GROUP BY ALL
QUALIFY gmv_rank <= 5;
```

### Date Functions

| Function | Purpose | Example |
|---|---|---|
| `DATEDIFF(unit, start, end)` | Difference between two dates | `DATEDIFF('day', order_date, completed_date)` |
| `DATEADD(unit, n, date)` | Add/subtract time | `DATEADD('month', -1, CURRENT_DATE)` |
| `DATE_TRUNC('unit', ts)` | Truncate to period start | `DATE_TRUNC('month', order_date)` |
| `EXTRACT(part FROM col)` | Extract year/month/dow | `EXTRACT(month FROM order_date)` |
| `CURRENT_DATE` | Today (date only, no time) | `WHERE order_date::date >= CURRENT_DATE - 30` |
| `GETDATE()` / `SYSDATE` | Current timestamp | `GETDATE()` |
| `CONVERT_TIMEZONE(from, to, ts)` | Convert timezone | `CONVERT_TIMEZONE('UTC', 'America/New_York', order_date)` |

> Redshift stores timestamps in UTC internally. Always convert when displaying
> to users in a different timezone.

### Aggregate Functions and Safe Division

```sql
-- Always guard against division by zero with NULLIF
SELECT
    COUNT(order_id)                                            AS total_orders,
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END) AS completed,
    SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)
        / NULLIF(COUNT(order_id), 0)::DECIMAL                  AS e2e_conversion_rate
FROM orders_funnel
WHERE order_date::date >= CURRENT_DATE - 30;

-- Weighted average — NEVER use plain AVG on a rate weighted by volume
-- Wrong:
SELECT AVG(monthly_interest_rate) FROM orders_funnel;

-- Correct (volume-weighted):
SELECT
    SUM(monthly_interest_rate * order_amount)
        / NULLIF(SUM(order_amount), 0) AS weighted_rate
FROM orders_funnel
WHERE completed_date IS NOT NULL;
```

---

## 5. Table Design — DISTKEY, SORTKEY, Compression

### Distribution Styles

Redshift needs to know how to physically distribute rows across slices. The
choice affects JOIN performance.

| Style | When to use |
|---|---|
| `DISTSTYLE KEY DISTKEY (col)` | The column is frequently used in JOINs or GROUP BY |
| `DISTSTYLE ALL` | Small dimension tables that are joined to many large tables |
| `DISTSTYLE EVEN` | No clear join key; distributes rows in round-robin fashion |
| `DISTSTYLE AUTO` | Let Redshift choose (good default for new tables) |

For the `orders_funnel` schema, `merchant_id` or `customer_id` are natural
DISTKEY candidates because many aggregations group or join on those columns.

### Sort Keys

The sort key controls the physical ordering of rows within each slice.
Redshift stores zone maps (min/max per block) for the sort key — a filter
on the sort key can skip entire blocks.

```sql
-- Compound sort key: primary sort is order_date, secondary is channel.
-- Best when queries typically filter on order_date (possibly also channel).
SORTKEY (order_date, channel)

-- Interleaved sort key: equal weight given to all sort key columns.
-- Better when queries filter on any of the listed columns independently.
INTERLEAVED SORTKEY (order_date, merchant_id, customer_tier)
```

> For a funnel table where most queries filter by `order_date`,
> a single-column `SORTKEY (order_date)` is usually optimal.

### Block-Level Compression

Each column block is individually compressed. Well-chosen encodings reduce I/O
by 50-80% on typical analytical data.

```sql
CREATE TABLE orders_funnel_snapshot (
    order_id            VARCHAR(36)   ENCODE ZSTD,
    order_date          TIMESTAMP     ENCODE AZ64,
    channel             VARCHAR(10)   ENCODE BYTEDICT,
    customer_tier       VARCHAR(5)    ENCODE BYTEDICT,
    order_amount        DECIMAL(18,2) ENCODE AZ64,
    monthly_interest_rate DECIMAL(8,4) ENCODE AZ64,
    merchant_id         BIGINT        ENCODE AZ64,
    screening_reason    VARCHAR(200)  ENCODE ZSTD
)
DISTSTYLE KEY DISTKEY (merchant_id)
SORTKEY (order_date);
```

---

## 6. Query Optimization

### Rule 1 — Filter on the Sort Key Directly

Redshift uses zone maps to skip blocks only when the filter value can be
compared directly to the sort key. Wrapping the column in a function defeats
this entirely.

```sql
-- Bad: function on filter column — no zone-map benefit
WHERE YEAR(order_date) = 2024

-- Bad: function on filter column
WHERE DATE_TRUNC('month', order_date) = '2024-01-01'

-- Good: range predicate, Redshift can skip blocks
WHERE order_date >= '2024-01-01' AND order_date < '2025-01-01'

-- Good: cast to date (Redshift still uses zone maps here)
WHERE order_date::date >= CURRENT_DATE - 30
```

### Rule 2 — Avoid `SELECT *` in Production Queries

```sql
-- Avoid in dashboards — reads all ~100 columns
SELECT * FROM orders_funnel WHERE order_date::date = CURRENT_DATE - 1;

-- Better — reads only what you need
SELECT order_id, channel, order_amount, completed_date
FROM orders_funnel
WHERE order_date::date = CURRENT_DATE - 1;
```

### Rule 3 — Avoid Functions on Filter Columns

The pattern extends beyond dates. Any function applied to a filtered column
prevents Redshift from using zone maps and may force full segment scans.

```sql
-- Bad
WHERE LOWER(channel) = 'web'

-- Good — store values in a consistent case and filter directly
WHERE channel = 'web'
```

### Rule 4 — Use `EXISTS` Instead of `IN` with Subqueries

When the subquery can return many rows, `EXISTS` short-circuits at the first
match; `IN` materializes the full result set.

```sql
-- Less efficient for large subqueries
SELECT order_id FROM orders_funnel
WHERE merchant_id IN (SELECT merchant_id FROM top_merchants WHERE tier = 'Premium');

-- More efficient
SELECT o.order_id FROM orders_funnel o
WHERE EXISTS (
    SELECT 1 FROM top_merchants t
    WHERE t.merchant_id = o.merchant_id AND t.tier = 'Premium'
);

-- Best (often): a JOIN, which the optimizer can hash
SELECT o.order_id
FROM orders_funnel o
JOIN top_merchants t ON t.merchant_id = o.merchant_id AND t.tier = 'Premium';
```

### Rule 5 — JOIN Instead of Correlated Subqueries

A correlated subquery re-executes for every row of the outer query. A JOIN
executes once and hashes the result.

```sql
-- Bad: correlated subquery — runs once per order_id
SELECT order_id,
       (SELECT COUNT(*) FROM orders_funnel i WHERE i.customer_id = o.customer_id) AS customer_orders
FROM orders_funnel o;

-- Good: a single JOIN
SELECT o.order_id, c.customer_orders
FROM orders_funnel o
JOIN (
    SELECT customer_id, COUNT(*) AS customer_orders
    FROM orders_funnel
    GROUP BY customer_id
) c ON c.customer_id = o.customer_id;
```

### Rule 6 — CTEs for Multi-stage Queries

Common Table Expressions (`WITH` blocks) improve readability and allow the
query planner to materialize intermediate results:

```sql
WITH daily_stats AS (
    SELECT
        order_date::date                                         AS day,
        channel,
        COUNT(order_id)                                          AS orders,
        SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END) AS completed,
        SUM(order_amount)                                        AS gmv
    FROM orders_funnel
    WHERE order_date::date >= CURRENT_DATE - 30
    GROUP BY ALL
),
with_rates AS (
    SELECT *,
           completed / NULLIF(orders, 0)::DECIMAL AS conversion_rate
    FROM daily_stats
)
SELECT * FROM with_rates ORDER BY day DESC, channel;
```

### Rule 7 — LIMIT When Exploring

When inspecting data quality or exploring column values, always add `LIMIT`:

```sql
SELECT * EXCLUDE (customer_id)
FROM orders_funnel
WHERE merchant_id = 12345
ORDER BY order_date DESC
LIMIT 50;
```

---

## 7. VACUUM and ANALYZE

Redshift does not auto-update statistics or auto-recover space from deleted rows
(unlike PostgreSQL). Two maintenance commands address this.

### VACUUM

Reclaims space from deleted rows and restores physical sort order.

```sql
-- Full vacuum (sort + reclaim)
VACUUM orders_funnel;

-- Reclaim space only, skip re-sort (faster)
VACUUM DELETE ONLY orders_funnel;

-- Re-sort only, skip reclaim
VACUUM SORT ONLY orders_funnel;
```

> On large tables (hundreds of millions of rows) a full `VACUUM` can take hours.
> Schedule it during low-traffic windows. Modern Redshift also runs
> auto-vacuum in the background for tables flagged as needing it.

### ANALYZE

Updates the statistics the query planner uses to choose optimal execution plans.

```sql
-- Full table
ANALYZE orders_funnel;

-- Specific columns (faster — target the most commonly filtered columns)
ANALYZE orders_funnel (order_date, channel, merchant_id, customer_tier);
```

> Run `ANALYZE` after any bulk load and after `VACUUM`. Without up-to-date stats,
> the planner may choose hash joins over merge joins, or pick sub-optimal
> distribution strategies.

---

## 8. Redshift Limitations to Know

| Limitation | Detail |
|---|---|
| **No auto-increment** | Use `IDENTITY(seed, step)` in the column definition |
| **PK / FK not enforced** | Declared for documentation and planner hints only |
| **No native arrays** | Use `SUPER` type for JSON/semi-structured data |
| **UPDATE / DELETE with complex JOINs** | Wrap the JOIN in a CTE or subquery |
| **Max SQL statement size** | 16 MB |
| **No partial indexes** | You cannot create an index on a subset of rows |
| **Sequences behave differently** | Gaps possible; not guaranteed to be gapless |
| **`DISTINCT ON`** | Not supported — use `QUALIFY ROW_NUMBER() = 1` instead |
| **`RETURNING` clause in DML** | Not supported |
| **Recursive CTEs** | Not supported |

---

## 9. Cost Reduction Patterns

Redshift pricing is based on compute node type and quantity (provisioned) or
RPU-seconds (Serverless). SQL patterns that reduce data scanned reduce cost.

1. **Partition-prune using the sort key.** Queries that filter on `order_date`
   with a direct range predicate skip the majority of blocks.

2. **Use channel-specific tables when possible.** `orders_funnel_web_recent`
   is a fraction of the size of `orders_funnel`. If your analysis covers
   web only and the recent period, query the smaller table.

3. **Avoid `SELECT *` in dashboards.** Columnar storage means unused columns
   are read for free only if you do not select them.

4. **Materialize expensive CTEs into temp tables.** If the same CTE result is
   referenced twice, Redshift may recompute it both times:

   ```sql
   CREATE TEMP TABLE daily_base AS
   SELECT order_date::date AS day, channel, COUNT(*) AS orders
   FROM orders_funnel
   WHERE order_date::date >= CURRENT_DATE - 90
   GROUP BY ALL;

   -- Now join / aggregate daily_base multiple times cheaply
   ```

5. **Use concurrency scaling selectively.** Route infrequent heavy reports to
   off-peak schedules rather than triggering concurrency-scaling capacity.

---

## 10. Redash — Writing Queries and Parameters

### What Redash Is

Redash is an open-source business intelligence tool that connects directly to
data sources (including Redshift) and lets analysts write SQL, share results
as visualizations and build dashboards. It is the primary BI layer used with
the `orders_funnel` data model.

### Writing a Query in Redash

1. Open **New Query**, select the Redshift data source.
2. Write your SQL in the editor. Redash forwards it verbatim to Redshift.
3. Run with `Ctrl+Enter` (or the Execute button).
4. The result appears in the table below the editor.
5. Add a **Visualization** (table, chart, counter, etc.) from the results pane.
6. **Publish** and add to a dashboard.

### Dynamic Parameters

Redash supports `{{ parameter_name }}` placeholders that generate input controls
on the query page and dashboard.

#### Text Parameter

```sql
SELECT *
FROM orders_funnel
WHERE channel = '{{ channel }}'
  AND order_date::date >= CURRENT_DATE - 30
LIMIT 500;
```

Redash renders a text input for `channel`. The value is injected as-is.

> **Security warning:** Text parameters are directly interpolated into the SQL
> string without any escaping. They are vulnerable to SQL injection. **Never use
> Text parameters in embedded/public dashboards.** Prefer Dropdown List or Number
> parameters wherever possible.

#### Date Range Parameter

```sql
WHERE order_date::date BETWEEN '{{ period.start }}' AND '{{ period.end }}'
```

Redash renders a date-range picker and injects start/end as `YYYY-MM-DD`.

#### Number Parameter

```sql
WHERE age > {{ min_age }}
  AND requested_installments >= {{ min_installments }}
```

No quotes around number parameters — Redash injects the raw numeric value.

#### Dropdown List (Multi-select)

```sql
WHERE customer_tier IN ({{ tiers }})
```

When you configure the parameter as "Dropdown List" with multi-select enabled,
Redash injects the selected values as a comma-separated list already wrapped in
quotes: `'1-A', '2-B'`.

#### Supported Parameter Types

| Type | Editor control | Injected format | SQL injection risk |
|---|---|---|---|
| Text | Free text input | Raw string | High |
| Number | Numeric input | Raw number | None |
| Date | Date picker | `YYYY-MM-DD` | None |
| Date and Time | Datetime picker | `YYYY-MM-DD HH:MM` | None |
| Date Range | Date range picker | `.start` / `.end` | None |
| Dropdown List | Select (single/multi) | Quoted string(s) | Low |

### Query Snippets

Redash supports **query snippets** — reusable fragments that can be inserted
by typing a trigger word. Define snippets for:

- Standard date-range filters
- The production-view CTE (the full `orders_funnel_qs` block)
- Cluster CASE expressions (`cluster_age`, `cluster_income`, etc.)
- Weighted-rate formula

Example snippet (trigger: `cluster_age`):

```sql
CASE WHEN age < 18 THEN 'a. -18 yrs'
     WHEN age BETWEEN 18 AND 25 THEN 'b. 18-25 yrs'
     WHEN age BETWEEN 26 AND 35 THEN 'c. 26-35 yrs'
     WHEN age BETWEEN 36 AND 45 THEN 'd. 36-45 yrs'
     WHEN age BETWEEN 46 AND 60 THEN 'e. 46-60 yrs'
     WHEN age > 60             THEN 'f. 60+ yrs'
     ELSE 'N/A' END
```

### Visualizations

After a query runs, click **Add Visualization** to create:

- **Table** — paginated, sortable, with conditional formatting
- **Chart** — line, bar, area, scatter, pie; maps series to columns
- **Counter** — single big number for KPI tiles
- **Cohort** — retention/cohort matrix (useful for conversion tracking)
- **Pivot Table** — cross-tabulation directly from query output
- **Map** — choropleth or point map (requires lat/lon or geography codes)

### Dashboards and Embedded Parameters

Dashboards aggregate multiple query visualizations. When a parameter is added
to a dashboard widget, Redash can link parameters across widgets — changing the
date range on the dashboard updates all linked queries simultaneously.

To embed a dashboard:

1. Enable **embedding** in the dashboard settings.
2. Use the embed URL with query parameters: `?p_channel=web&p_period_start=2024-01-01`.
3. **Use only Date, Number or Dropdown List parameters in embedded dashboards.**
   Text parameters on embedded pages are a direct SQL injection risk.

### Performance Tips for Redash Queries

- Add `LIMIT` to exploratory queries — Redash fetches all rows before rendering.
- Use `DATE_TRUNC` for time-series charts (group by week/month instead of day to
  reduce result row count).
- Cache results: set the **refresh schedule** instead of running on every page
  load. A 10-minute cache eliminates redundant Redshift queries for popular
  dashboards.
- If a query feeds a high-traffic dashboard, consider materializing its result
  into a summary table and querying that instead.
