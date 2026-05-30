# Validation & Auto-correction Loop

What turns this project from a one-shot *generator* into an *agent*: after
producing SQL, the system **observes** the result (validates it) and, if
something is wrong, **acts** again (asks the model to fix it) — closing a
generate → validate → fix loop.

```
                    ┌───────────────────────────────────────────┐
                    │                                           ▼
  request ──▶ [ generate SQL ] ──▶ [ validate ] ──ok?──▶ return { sql, trace }
                    ▲                   │ no
                    │                   ▼
                    └──── [ build fix message from the issues ] ◀── (up to MAX_FIX_ATTEMPTS)
```

Implemented in [`../server/proxy.js`](../server/proxy.js) (the loop) and
[`../server/validator.js`](../server/validator.js) (the checks).

---

## The loop

```js
let sql    = await callLLM(systemPrompt, injectFewShots(message, fewShots));
let result = await validate(sql, { mode, databaseUrl });   // observe

let fixes = 0;
while (!result.ok && fixes < MAX_FIXES) {                   // act again
  fixes++;
  sql    = await callLLM(systemPrompt, buildFixMessage(message, sql, result.issues));
  result = await validate(sql, { mode, databaseUrl });
}
```

The response includes `attempts`, `valid`, `validatedBy` and a `trace` of the
issues found at each attempt — the UI renders this as
*"✓ Validated on first attempt"* or *"🔧 Auto-corrected in N attempts"*.

The loop is **bounded** by `MAX_FIX_ATTEMPTS` (default `2`), so the worst case is
three LLM calls. If issues remain after the cap, they are returned to the analyst
rather than hidden.

---

## Two validators, one interface

Both return `{ ok, issues: [{ severity, code, message }] }`.

### 1. Static validator (default — no database)

High-precision, rule-based checks. It only flags things that are *genuinely*
wrong, so a correct query never wastes a fix iteration. It enforces the same
guard-rails the system prompt asks for:

| Code | Severity | Catches |
|------|----------|---------|
| `empty` | error | model returned nothing |
| `unbalanced_parens` | error | structural breakage |
| `avg_rate` | error | `AVG(monthly_interest_rate)` instead of the weighted rate |
| `bool_protection` | error | `has_protection = true` (boolean) instead of `'true'` (string) |
| `unknown_table` | error | a `FROM`/`JOIN` target that is neither a known table nor a CTE |
| `money_cast` | warning | `protection_premium` / `outstanding_at_cancellation` without `CAST(... AS DECIMAL)` |
| `nullif` | warning | a division with no `NULLIF` guard |
| `no_funnel_table` | warning | query never references `orders_funnel` |

Comments and string literals are stripped before matching, so a rule never fires
on text inside a quote or a comment.

### 2. Live validator (optional — `EXPLAIN` dry-run)

When `DATABASE_URL` is set and the optional `pg` package is installed, the
validator runs `EXPLAIN <sql>` against a real PostgreSQL/Redshift connection.
`EXPLAIN` parses, binds columns and plans the query **without executing it or
returning rows** — so it catches real syntax errors and *unknown columns* that
static rules can't see, at zero data cost. Errors come back as a
`db_explain` issue and feed the same fix loop.

Live validation runs only for single-statement modes (the D0 script is a
multi-statement batch, so it stays on static checks).

---

## Why this matters

A plain text-to-SQL generator fails silently: it returns confident-looking SQL
that may reference a column that doesn't exist or average a rate that should be
weighted. The analyst finds out only when the query errors or — worse — returns
a *wrong number*.

The loop converts those failures into **self-corrections before the analyst ever
sees the query**, and surfaces anything it couldn't fix. That is the difference
between a suggestion engine and an agent that takes responsibility for its
output.

## Extending it

- Add rules to `staticValidate` as new correctness invariants emerge (each
  approved/rejected feedback is a candidate rule).
- Point `DATABASE_URL` at a read-only replica to get full column-level
  validation.
- Raise `MAX_FIX_ATTEMPTS` for harder schemas — but measure: most fixes succeed
  on the first retry.
