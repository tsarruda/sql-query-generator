# Prompt Engineering — Design of the SQL Generator System Prompt

> This document explains the design decisions behind
> [`../prompts/system-prompt.md`](../prompts/system-prompt.md) — why it is
> structured the way it is, what each section does, and how the guardrails
> prevent the most common LLM SQL mistakes. Read this if you want to extend the
> generator to a new schema or tune the existing one.

---

## Why a Knowledge-dense System Prompt

The model does not have prior knowledge of your schema. Without the full column
list, it will invent plausible-sounding column names (`customer_age`,
`order_status`, `is_converted`) that do not exist. Without the business
glossary, it will misinterpret natural language — "weighted rate" becomes
`AVG(monthly_interest_rate)`, "GMV" becomes any sum of any monetary column.

A knowledge-dense system prompt solves this by making the model's only job
**retrieval + translation**, not inference about an unknown schema. The model
reads the column list, recognizes which columns match the user's request, and
assembles SQL from the building blocks you have already defined. This is
fundamentally different from asking a general-purpose model to "write SQL for
my orders table."

The tradeoff is prompt length (and therefore token cost). The system prompt is
large — but it is injected **once per request**, and the output (correct SQL on
the first attempt) is far cheaper than iterative correction rounds.

---

## Anatomy of the System Prompt

The system prompt in `prompts/system-prompt.md` is structured as a series of
named sections. Each section has a specific job.

### Role Declaration

```
You are a senior SQL specialist for a marketplace analytics team. Your ONLY job
is to turn natural-language requests into precise, ready-to-run Amazon Redshift
SQL for the order-conversion funnel.
```

The role declaration narrows the model's persona. "Senior SQL specialist" loads
domain conventions (readable aliases, CTEs for multi-step queries, safe division)
without listing each one explicitly. "ONLY job" prevents the model from adding
explanations, comments or markdown around the SQL output.

### Absolute Rules

Numbered rules serve two purposes:

1. They are **easy to reference in few-shot examples** — an example that follows
   rule 5 (NULLIF) implicitly teaches the model when to apply it.
2. They override the model's default tendencies. Left to its own devices, the
   model will:
   - Wrap SQL in markdown code fences (rule 1)
   - Use `AVG(rate)` for a rate column (rule 6)
   - Treat `has_protection` as a boolean (rule 7)
   - Hallucinate columns that sound reasonable (rule 3)

Rules 10-11 encode **data-availability constraints** that cannot be inferred
from column names alone: `email_verification_date` and `id_upload_date` only
exist for orders created after `2024-09-01`, and two monetary columns always
need an explicit `CAST`. Without these rules the model generates syntactically
valid but semantically wrong SQL.

### Available Tables

```
- orders_funnel                  — main table, unifies web + app (DEFAULT)
- orders_funnel_web_recent       — web channel, recent (>= 2024-01-01)
...
```

Naming the full table family prevents the model from inventing table names.
The architecture note (`orders_funnel = UNION ALL(web, app)`) lets the model
reason correctly when a user asks to "query only web" — it knows to use
`orders_funnel_web_recent` / `orders_funnel_web_historical` rather than adding
`WHERE channel = 'web'` on the union table (both produce the same result, but
querying the smaller partition is more efficient).

### Base Columns Allow-list

The `BASE COLUMNS` block is the single most important guardrail in the entire
prompt. It is an exhaustive, line-by-line list of every column the model is
allowed to reference:

```
order_id, session_id, request_validity,
requested_installments, requested_amount, ...
```

Paired with rule 3 ("Never invent columns — use only the ones listed in BASE
COLUMNS"), this transforms the model from a creative generator into a constrained
translator. It cannot hallucinate `customer_age` because `customer_age` does not
appear in the list; it must use `age`. It cannot use `rate` because only
`monthly_interest_rate` is listed.

The allow-list also documents **columns that look like they could exist but
don't** — for example, `step` and `event_date` are explicitly noted as
non-native: they only exist in the production-view unpivot output. Without this
note, the model would confidently write `WHERE step = 'Order Created'` on the
base table.

### Schema Semantics

The `SCHEMA — RELEVANT SEMANTICS` section documents the business meaning of
key columns and their allowed values. This serves the model in two ways:

- **Enumeration.** `channel ('web' | 'app')`, `risk_result ('APPROVED' | 'REJECTED')`,
  `customer_tier ('1-A' | '2-B' | '3-C' | '4-D' | '5-E')` — the model now knows
  the exact string values and will not guess at casing or formatting.

- **Derived-field semantics.** `credit_limit (= estimated_income * 0.30)` and
  `estimated_income (= credit_limit / 0.30)` explain the relationship between
  two columns. Without this, the model cannot correctly answer "show me customers
  whose income is above a certain threshold given their limit."

- **Date constraints.** `email_verification_date` and `id_upload_date` only exist
  for orders created from `2024-09-01` onward. The semantics section reinforces
  the absolute rule with context.

### Exact Cluster Bands

The cluster `CASE` expressions are given in full, with the exact band boundaries,
labels (including the alphabetic prefix `'a.'`, `'b.'`, etc.) and column sources.
These bands are shared across all dashboards in the BI layer. If the model
generates a cluster with different boundaries, the output cannot be joined to
existing reports.

Providing the exact SQL (rather than just describing the bands) eliminates any
ambiguity about off-by-one boundary conditions (`< 3` vs `<= 3`) that are
invisible to natural language.

### Cohort vs Production Template

The COHORT / PRODUCTION VIEW section teaches the model the two query shapes
this schema requires. See also the dedicated section below.

The production template is provided in full — all `UNION ALL` branches, the
complete column list in the CTE, and the outer wrapper — because it is too
complex and too exact to reconstruct from a description alone. The model's job
is to **select** and **wrap** the template, not re-derive it.

### Business-term to SQL Glossary

The `GLOSSARY` section maps human language to precise SQL:

```
GMV / Completed value -> SUM(order_amount) WHERE completed_date IS NOT NULL
Weighted interest rate -> SUM(monthly_interest_rate*order_amount)/NULLIF(SUM(order_amount),0)
```

Without this, "GMV" could mean `SUM(order_amount)`, `SUM(order_amount_gross)`,
or even `COUNT(*)`. By defining the term precisely — including the mandatory
filter (`WHERE completed_date IS NOT NULL`) — the model generates consistent
SQL regardless of how the user phrases the request.

Lead-time entries define both the unit and the formula:

```
Lead time screening -> DATEDIFF(second, order_date, screening_date)
Lead time acceptance -> DATEDIFF(minute, offer_date, offer_accepted_date)/60.0 hours
```

The `/60.0 hours` notation tells the model the correct unit to output.

### Business-term to Column Mapping

The `BUSINESS-TERM -> COLUMN MAPPING` section is the natural language synonym
table. It covers every plausible synonym an analyst might type and maps it to
the correct column and, where applicable, the correct filter value:

```
web channel / desktop / website -> channel = 'web'
first order, first purchase, new customer -> order_type_detail_2 = 'FIRST ORDER'
bought protection, has warranty -> has_protection = 'true'
```

This mapping is the bridge between an analyst's vocabulary and the schema.
Without it, the model must infer synonyms from column names — a process that
introduces subtle errors at scale.

### Redshift Syntax and Limitations

The `REDSHIFT — SPECIAL SYNTAX` section informs the model of:

1. **Proprietary extensions** (`QUALIFY`, `GROUP BY ALL`, `SELECT * EXCLUDE`,
   `CONVERT_TIMEZONE`) it should use when appropriate.
2. **Date function signatures** that differ from standard SQL.
3. **Optimization rules** it should follow in generated queries (no function
   wrapping on filter columns, prefer JOIN over correlated subquery).
4. **Hard limitations** it must work around (no auto-increment, PK/FK not
   enforced, no recursive CTEs).

This section makes the model a Redshift-aware SQL writer rather than a
generic SQL writer. It will use `DATEDIFF('day', start, end)` instead of
PostgreSQL's `end - start`, and it will use `QUALIFY` to deduplicate instead
of a subquery.

### Redash Parameters

The final section teaches the model the `{{ parameter_name }}` syntax and the
supported parameter types. When an analyst asks for "a parameterized query with
a date picker," the model knows to generate `{{ period.start }}` / `{{ period.end }}`
with the correct Redash syntax, and it knows that Text parameters carry a
SQL injection risk for embedded dashboards.

---

## Grounding and Guardrails

### Column Allow-list

Already described above. The allow-list is the primary defense against column
hallucination. It is enforced by both the rule ("use only the ones listed")
and the absence of alternative column names to draw from.

### NULLIF for Safe Division

Rule 5 mandates `NULLIF(denominator, 0)` in every division expression. Without
it, a 30-day window that happens to have zero orders for a particular segment
returns a runtime divide-by-zero error or NULL without context. The rule is
reinforced in the glossary:

```
E2E conversion -> SUM(CASE WHEN completed_date IS NOT NULL THEN 1 ELSE 0 END)/NULLIF(COUNT(order_id),0)
```

### Weighted-rate Rule

Rule 6 explicitly bans `AVG(monthly_interest_rate)`. A plain average of a rate
column is meaningless when order sizes vary — a 1% rate on a 50k order should
outweigh a 4% rate on a 500 order. The weighted formula
`SUM(rate * amount) / NULLIF(SUM(amount), 0)` is the only correct aggregate.
The rule names the forbidden pattern, which makes it more reliably followed
than just providing the correct formula.

### String-vs-boolean: `has_protection`

Rule 7 states that `has_protection` is a `VARCHAR` storing the literal string
`'true'` or `'false'`, not a SQL boolean. The correct filter is
`WHERE has_protection = 'true'`, not `WHERE has_protection = true` or
`WHERE has_protection IS TRUE`. The schema also flags this in the column
descriptions. This is a real-world data-modeling edge case that a model will
get wrong by default because "has_" column names conventionally suggest boolean.

### Mandatory Production-view Unpivot Template

The production view is too complex to generate reliably from scratch. It
requires 19 `UNION ALL` branches, each with a specific `event_date` alias and
`step` label. A model generating this from a natural-language description will
miss branches, use wrong date columns, or misapply filters. Providing the full
template reduces the model's task to inserting the correct outer wrapper and
filters.

The system prompt makes this explicit:

```
'step' and 'event_date' are NOT native columns — they only exist in the
unpivot output (production view).
```

This prevents the model from using `step` or `event_date` in cohort queries
where they do not exist.

---

## The Feedback to Few-shot Loop

### The Flywheel

Every query the engine generates includes a feedback widget (Approved / Rejected).
Approved queries accumulate in a shared record (a CSV at `FEWSHOTS_CSV_URL` or
any equivalent store).

When a new request arrives, the proxy (`server/proxy.js`) fetches up to 10
approved examples and prepends them to the user message:

```
PREVIOUSLY VALIDATED EXAMPLES (use as a reference for style and accuracy):

Example 1:
Request: <analyst prompt>
SQL:
<approved sql>

---

NEW REQUEST:
<current prompt>
```

The model sees the examples in context and uses them as a style reference for
the new query. Because these examples are real, approved queries from your
schema — not generic SQL tutorials — they carry more signal than any rule in
the system prompt.

### Why This Matters

The system prompt encodes the general rules. Few-shot examples encode the
**specific patterns** your team actually uses. For instance, if your team always
uses `DATE_TRUNC('week', order_date)` for weekly reports (rather than `EXTRACT`),
that pattern propagates automatically through approved examples. No manual
prompt update required.

The loop is described in `server/proxy.js` (`getFewShots`, `injectFewShots`):
- `getFewShots()` fetches the CSV of approved (prompt, sql) pairs.
- `injectFewShots(message, fewShots)` prepends the formatted block.
- The feedback endpoint (`POST /api/feedback`) fires a webhook that can write
  the approved pair to the same CSV or any downstream store.

---

## Cohort vs Production

The same natural-language question can require fundamentally different SQL
depending on which view the analyst needs.

| | Cohort | Production |
|---|---|---|
| **Reference date** | `order_date` for every step | Each step's own completion date |
| **Question** | "Of the orders created last Monday, what % completed?" | "On last Monday, how many orders passed step X?" |
| **Grain** | 1 row per `order_id` | 1 row per `order_id` x step |
| **SQL shape** | Direct query on base table | CTE + 19-branch `UNION ALL` |

### Why They Require Different Shapes

In the cohort view, you anchor all metrics to `order_date`. A conversion rate
for "last Monday's orders" means: of the orders created Monday, what fraction
eventually completed? The entire query lives in the base table.

In the production view, you want to know what happened **on** a given date across
all orders regardless of when they were created. An order created three weeks ago
that just passed phone verification today should appear in today's production view
for the Phone Verification step. That requires mapping each step to its own real
completion date — which is the unpivot CTE.

The engine exposes a toggle (Cohort / Production) in the UI and passes the
selected view as a hint in the user message:

```
Use the PRODUCTION VIEW — each step uses its real completion date (CTE + UNION ALL template required).
```

or:

```
Use the COHORT VIEW (default) — all steps referenced by order_date.
```

This hint plus the full template in the system prompt guides the model to the
right query shape.

---

## Extending It

To adapt this generator to a new schema or domain:

1. **Replace the `BASE COLUMNS` block** with an exhaustive list of columns in
   your target table(s). Do not omit any column — gaps will be filled by
   hallucination.

2. **Update `AVAILABLE TABLES`** to reflect your table names, partitioning
   strategy and the union architecture (if any).

3. **Rewrite `SCHEMA — RELEVANT SEMANTICS`** with the domain-specific column
   meanings, enumeration values and derived-field relationships.

4. **Replace or remove the `CLUSTERS` block.** If your domain has standard
   bucketing expressions, provide them in full with exact boundaries and labels.
   If not, remove the section and rely on the user to specify bands.

5. **Rewrite the `GLOSSARY`.** Map every key business term in your domain to
   its precise SQL expression, including any mandatory WHERE filters.

6. **Rewrite `BUSINESS-TERM -> COLUMN MAPPING`** to cover the natural language
   synonyms your analysts will use.

7. **Replace the cohort/production template** with the appropriate query shapes
   for your domain. If your schema has no multi-step unpivot, remove the
   production section entirely.

8. **Keep the Redshift / Redash sections** unchanged unless you are targeting a
   different SQL dialect — in which case replace with the relevant dialect guide
   and remove Redshift-specific syntax (QUALIFY, DATEDIFF, CONVERT_TIMEZONE, etc.)

9. **Seed the few-shot store** with 5-10 hand-verified query pairs before going
   live. The flywheel works best when it starts with a small set of high-quality
   examples covering the most common query patterns.
