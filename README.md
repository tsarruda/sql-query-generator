# SQL Query Generator — Order Funnel

Turn plain-English analytics requests into **ready-to-run Amazon Redshift SQL**
for a multi-step order-conversion funnel.

This is a portfolio project that demonstrates how to build a reliable
**text-to-SQL** assistant for a real analytical domain: not a toy "SELECT * "
demo, but a system that encodes a full data model, a business glossary and
hard SQL-correctness rules into an LLM, **validates and self-corrects its own
output** in a bounded generate → validate → fix loop, exposes it through a clean
UI, and keeps the API key safe behind a backend proxy.

> **Domain:** a *fictional* e-commerce / marketplace platform with an installment
> ("Buy Now, Pay Later") checkout. Every table, column, metric and rule in this
> repository is a **generic example** — it models the *kind* of complexity a real
> analytics team faces without exposing any proprietary data.

---

## Why it exists

Analytics teams lose hours hand-writing the same funnel queries: volume per
step, step-to-step conversion, cohort curves, lead times, financial roll-ups,
customer-profile cuts. An analyst knows *what* they want ("daily funnel by
channel with GMV and E2E conversion") but still has to remember 100+ column
names, the weighted-rate rule, the cohort-vs-production distinction, and a dozen
Redshift gotchas.

This tool closes that gap: **describe the analysis, get correct SQL.**

---

## What it does

```
 "Daily funnel for the last 30 days by channel,         ┌─────────────────────────────────────┐
  with GMV, E2E conversion and average ticket"   ──────▶│  SELECT order_date::date AS day,     │
                                                         │         channel,                      │
                                                         │         COUNT(order_id) AS orders,    │
                                                         │         SUM(CASE WHEN completed_date  │
                                                         │             IS NOT NULL THEN ...      │
                                                         │  FROM orders_funnel                   │
                                                         │  WHERE order_date::date >= ...        │
                                                         │  GROUP BY 1, 2 ORDER BY 1, 2          │
                                                         └─────────────────────────────────────┘
```

Three input modes:

| Mode | For | What you get |
|------|-----|--------------|
| **✏️ Natural Language** | ad-hoc questions | free-text + view/table/dialect + 8 ready templates |
| **⚙️ Preset** | structured asks | a form (analysis type, steps, columns, `WHERE`/`GROUP BY`/`ORDER BY`/`LIMIT`) |
| **📡 D0 Operational** | CRM / Product action | a *complete* event-stream script that finds customers who **stopped** at a step **today** |

Plus: a **self-correction trace** (✓ validated / 🔧 auto-corrected in N
attempts), SQL syntax highlighting, copy/download `.sql`, query history, and a
👍/👎 feedback loop that turns approved queries into future few-shot examples.

---

## Architecture

```
   Browser (engine)            Backend proxy (Node)            LLM provider
 ┌──────────────────┐  POST   ┌────────────────────┐  POST    ┌──────────────┐
 │  React, app.jsx  │ ───────▶│ attaches system    │ ────────▶│ OpenAI-      │
 │  builds the      │ /api/   │ prompt + few-shots │ /chat/   │ compatible   │
 │  user message    │ generate│ key stays in .env  │ ...      │ endpoint     │
 │  ← highlighted   │ ◀───────│                    │ ◀────────│              │
 │     SQL          │ { sql } └────────────────────┘ { sql }  └──────────────┘
 └──────────────────┘
```

- The **browser** only builds the *request*; it never holds a key.
- The **proxy** attaches the [system prompt](prompts/system-prompt.md) (the
  schema + glossary + rules), injects validated few-shots, and forwards the call
  to **any** OpenAI-compatible provider.
- Accuracy comes from prompt design — a column allow-list, exact cluster bands,
  `NULLIF` division, weighted-rate rule, and a mandatory unpivot template. See
  [`docs/prompt-engineering.md`](docs/prompt-engineering.md).

Full write-up: [`docs/architecture.md`](docs/architecture.md).

---

## Repository structure

```
sql-query-generator/
├── README.md                  ← you are here
├── LICENSE                    ← MIT
├── .env.example               ← proxy configuration template
├── package.json
│
├── prompts/                   ← the knowledge base injected into the LLM
│   ├── system-prompt.md       ← schema, glossary, rules, cluster bands, templates
│   └── d0-system-prompt.md    ← operational "stopped-at-step" generator
│
├── engine/                    ← front-end (zero-build React)
│   ├── index.html
│   ├── app.jsx                ← the full UI + prompt builders
│   └── README.md
│
├── server/                    ← provider-agnostic backend proxy
│   ├── proxy.js               ← key stays here; runs the generate→validate→fix loop
│   ├── validator.js           ← static rule checks + optional EXPLAIN dry-run
│   ├── package.json
│   └── README.md
│
├── docs/
│   ├── architecture.md        ← how it all fits together
│   ├── data-dictionary.md     ← the full generic schema (tables + ~120 columns)
│   ├── calculated-fields.md   ← BI metric catalog (volume / conversion / $ / lead time)
│   ├── sql-writing-guide.md   ← Amazon Redshift + Redash best-practices reference
│   ├── dashboard-layout.md    ← textual description of the analytics dashboard tabs
│   ├── validation-loop.md     ← the agentic generate→validate→fix loop
│   └── prompt-engineering.md  ← why the system prompt is built the way it is
│
├── examples/
│   ├── prompt-to-sql/         ← 6 prompt → SQL pairs (the heart of the demo)
│   └── generated-sql/         ← runnable ETL, production view, daily aggregate, D0
│
├── integrations/              ← optional no-code blueprints (log → curate → reuse)
│   ├── flow1_log_query.json
│   ├── flow2_feedback.json
│   └── README.md
│
└── sample-logs/
    └── queries_log.csv        ← example of logged prompt/sql/feedback rows
```

---

## Quick start

**Prerequisites:** Node 18+.

```bash
# 1. Configure the proxy
cp .env.example .env
#    edit .env: set LLM_API_BASE_URL, LLM_API_KEY and LLM_MODEL for your provider

# 2. Start the backend proxy (keeps the key server-side)
cd server && npm install && npm start
#    → proxy on http://localhost:8787

# 3. Serve the engine (in another terminal)
cd engine && npx serve .
#    → open http://localhost:3000 (or whatever port `serve` prints)
```

The proxy is **provider-agnostic** — point `LLM_API_BASE_URL` at any
OpenAI-compatible `/chat/completions` endpoint. The key lives only in `.env`
(git-ignored), never in the browser.

---

## How it stays accurate

| Technique | Prevents |
|-----------|----------|
| **Column allow-list** in the prompt | hallucinated / non-existent columns |
| **Exact cluster bands** (age, income, ticket, term, rate, tenure, limit) | inconsistent segmentation across reports |
| **`NULLIF(denominator, 0)`** rule | divide-by-zero failures |
| **Weighted rate** `SUM(rate*amount)/SUM(amount)` (never `AVG`) | wrong blended interest rates |
| **`has_protection = 'true'`** (string, not boolean) | type-mismatch bugs |
| **Mandatory unpivot template** | broken production-view queries |
| **Business glossary** (GMV, attach rate, lead time, …) | term → SQL ambiguity |
| **Generate → validate → fix loop** ([details](docs/validation-loop.md)) | bad SQL reaching the analyst — it self-corrects first |
| **Feedback → few-shot loop** | repeated mistakes; drift over time |

See [`examples/prompt-to-sql/`](examples/prompt-to-sql) for end-to-end pairs and
[`examples/generated-sql/`](examples/generated-sql) for full runnable scripts
(ETL, production view, daily aggregate, D0 operational).

---

## Tech stack

- **Front-end:** React 18 (single file, in-browser Babel — no build step) + Tailwind
- **Back-end:** Node 18+ / Express, provider-agnostic
- **Warehouse:** Amazon Redshift (PostgreSQL dialect optional)
- **BI:** Redash / generic BI tool
- **LLM:** any OpenAI-compatible chat-completions endpoint

---

## License

[MIT](LICENSE) © 2026 Thiago Arruda
