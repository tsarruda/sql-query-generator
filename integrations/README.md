# Integrations (optional)

Two no-code automation blueprints that implement the **log → curate → reuse**
flywheel described in [`../docs/architecture.md`](../docs/architecture.md). They
are written in a generic Make/Zapier-style scenario format and contain **no real
credentials** — every connection and spreadsheet id is a `YOUR_*_HERE`
placeholder.

These are entirely optional. The generator works without them; they just turn
analyst feedback into better future generations.

## The two flows

### `flow1_log_query.json` — Log Query
A webhook receives every generated query (`{ prompt, sql, mode, view, dialect, ts }`)
and appends a row to a `queries_log` spreadsheet.

```
proxy /api/generate ──(LOG_WEBHOOK_URL)──▶ webhook ──▶ append row to queries_log
```

### `flow2_feedback.json` — Feedback & Few-shot Curation
A webhook receives analyst feedback, updates the matching `queries_log` row with
the verdict and reason, and — **only when the query was approved** — appends the
`prompt,sql` pair to a `few_shots` sheet (capped at 200 rows, FIFO).

```
proxy /api/feedback ──(LOG_WEBHOOK_URL)──▶ webhook ──▶ update queries_log
                                                   └─▶ if approved: append to few_shots
```

The `few_shots` sheet is then published as CSV and pointed to by the proxy's
`FEWSHOTS_CSV_URL` — closing the loop.

## Wiring it up

1. Import each blueprint into your automation platform.
2. Set the connection and spreadsheet id placeholders.
3. Copy each scenario's webhook URL into the proxy's `.env`:
   - `LOG_WEBHOOK_URL` → the flow-1 webhook (query logging).
   - `FEWSHOTS_CSV_URL` → the published CSV of the `few_shots` sheet.
4. Both `/api/generate` and `/api/feedback` already post to `LOG_WEBHOOK_URL`
   (see [`../server/proxy.js`](../server/proxy.js)); route by the `type` field
   (`query` vs `feedback`) if you prefer a single scenario.

### Spreadsheet layout

`queries_log` columns: `ts | prompt | sql | mode | view | dialect | quality | reason`

`few_shots` columns: `prompt | sql`
