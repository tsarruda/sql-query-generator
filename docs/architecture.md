# Architecture

How the **Order Funnel SQL Query Generator** turns a natural-language request
into ready-to-run SQL — and why it stays accurate.

---

## 1. The big picture

```
   Analyst (browser)                     Backend proxy (Node)                  LLM provider
 ┌────────────────────┐   POST          ┌──────────────────────┐   POST       ┌──────────────┐
 │ engine/app.jsx     │  /api/generate  │ server/proxy.js      │  /chat/...   │ OpenAI-      │
 │  • Natural mode    │ ───────────────▶│  • load system prompt│ ────────────▶│ compatible   │
 │  • Preset mode     │  { mode,        │    (prompts/*.md)    │   key in env │ endpoint     │
 │  • D0 mode         │    message }    │  • inject few-shots  │ ◀────────────│              │
 │  ← highlighted SQL │ ◀───────────────│  • generate ▸validate│   { sql }    └──────────────┘
 │    + valid. trace  │ { sql, trace }  │    ▸fix (loop)       │
 └────────────────────┘                 │  • log (optional)    │
         │  👍 / 👎                       └──────────────────────┘
         └─────── POST /api/feedback ──────────────┘ ──▶ logging webhook ──▶ few-shot store
```

Three layers, one responsibility each:

| Layer | Responsibility | Key file |
|-------|----------------|----------|
| **Engine** (front-end) | Build the *user message* from the UI; render and let the analyst copy/refine the SQL. | [`engine/app.jsx`](../engine/app.jsx) |
| **Proxy** (back-end) | Hold the secret key; attach the *system prompt*; inject few-shots; call the provider. | [`server/proxy.js`](../server/proxy.js) |
| **Knowledge base** | The schema, glossary, rules and cluster definitions the model needs. | [`prompts/system-prompt.md`](../prompts/system-prompt.md) |

---

## 2. Request flow

1. **The analyst** picks a mode and describes what they need (or fills the
   preset form / selects a D0 step).
2. **The engine** assembles a compact *user message* — `buildNaturalPrompt`,
   `buildPresetPrompt` or `buildD0Prompt`. It only encodes the *request* (view,
   table, dialect, steps, columns, filters), never the schema.
3. **The proxy** receives `{ mode, message, view, dialect }`, loads the right
   system prompt (`system-prompt.md` for the funnel, `d0-system-prompt.md` for
   operational), optionally prepends validated few-shot pairs, and calls the LLM
   with `temperature: 0`.
4. **The model** returns pure SQL. The proxy **validates** it and, if there are
   issues, asks the model to **fix** them and re-validates — a bounded
   generate → validate → fix loop (see
   [`validation-loop.md`](validation-loop.md)). It returns
   `{ sql, attempts, valid, validatedBy, issues, trace }`.
5. **The engine** highlights the SQL, shows the validation/self-correction
   trace, offers copy / download, and asks for 👍/👎 feedback (`/api/feedback`).

### Why the key lives on the server

The original prototype called the model API directly from the browser, which
exposes the key to anyone who opens dev-tools. Here the browser talks **only** to
the proxy; the provider credential never leaves the server (`.env`). This also
makes the generator **provider-agnostic** — swap the endpoint in one place.

---

## 3. The two views: Cohort vs Production

The same business question produces two different SQL shapes, so the generator
must know which one is wanted.

- **Cohort** (default) — every step is referenced by `order_date`. One row per
  `order_id`. Answers *"of the orders created on day X, how many converted?"*.
  A direct query on `orders_funnel`.
- **Production** — each step uses its **own** completion date. Built by
  *unpivoting* the table into one row per `order_id × step` via `UNION ALL`.
  Answers *"on day X, how many orders passed through step Y?"*.

The mandatory unpivot template lives in the system prompt and a runnable copy is
in [`../examples/generated-sql/orders_funnel_production_view.sql`](../examples/generated-sql/orders_funnel_production_view.sql).

---

## 4. Accuracy guardrails

Reliability comes from the prompt design, not from hoping the model "knows" the
schema. See [`prompt-engineering.md`](prompt-engineering.md) for the full
rationale. The load-bearing pieces:

- **Column allow-list** — the model may use *only* the listed `BASE COLUMNS`,
  which prevents hallucinated columns.
- **Exact cluster bands** — bucketing rules are pinned so every report segments
  identically.
- **Hard SQL rules** — safe division (`NULLIF`), weighted interest rate (never
  `AVG`), `has_protection` is a string, monetary `CAST(... AS DECIMAL(18,2))`.
- **Mandatory unpivot template** — guarantees a correct production view.
- **Business glossary** — maps natural-language terms ("GMV", "attach rate",
  "lead time") to the exact SQL expression.

These guard-rails are **preventive** (they shape what the model generates). They
are backed by a **corrective** step — the generate → validate → fix loop in
[`validation-loop.md`](validation-loop.md) — which re-checks the output against
the same rules (and, optionally, a real `EXPLAIN`) and asks the model to fix
anything that slipped through, before the analyst ever sees it.

---

## 5. The feedback flywheel

Approved queries can become **few-shot examples** that make future generations
more accurate:

```
generate → analyst approves (👍) → query stored → injected as a few-shot on the next run
```

The proxy can fetch a public CSV of approved `prompt,sql` pairs
(`FEWSHOTS_CSV_URL`) and prepend up to 10 of them to the user message. The
optional [integrations](../integrations) show one way to wire the
log → curate → store loop with a no-code automation platform.

---

## 6. The data model

The example domain is a fictional marketplace BNPL checkout funnel. Full schema
in [`data-dictionary.md`](data-dictionary.md); metric catalog in
[`calculated-fields.md`](calculated-fields.md). The funnel runs from
`Order Created` → `Fraud Screening` → `Risk Assessment` → `Offer Sent` →
`Offer Accepted` → identity/verification steps → `Final Approval` →
`Payment Method Verified` → `Order Issued` → `Order Confirmed` →
`Fulfillment Registered` → `Order Completed`.

---

## 7. Tech stack

| Concern | Choice |
|---------|--------|
| Front-end | React 18 (single-file, in-browser Babel — zero build) + Tailwind |
| Back-end | Node 18+ / Express |
| LLM access | Any OpenAI-compatible `/chat/completions` endpoint |
| Validation | Static rule checks + optional `EXPLAIN` dry-run (via `pg`) |
| Target warehouse | Amazon Redshift (PostgreSQL dialect optional) |
| BI consumption | Redash / generic BI tool |
| Automation (optional) | No-code webhook → spreadsheet for logging & few-shots |
