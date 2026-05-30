# Backend proxy

A tiny Express server that sits between the browser and the LLM provider so the
**API key never reaches the client**. It is **provider-agnostic**: point it at
any OpenAI-compatible `/chat/completions` endpoint.

## What it does

- Loads the system prompt for the requested mode from
  [`../prompts`](../prompts) (`system-prompt.md` or `d0-system-prompt.md`) — a
  single source of truth, versioned with the repo.
- Optionally fetches **few-shot examples** from a public CSV (`prompt,sql`) and
  injects them ahead of the user request.
- Forwards the call to the configured provider with the key from `.env`.
- Runs an **agentic generate → validate → fix loop**: the generated SQL is
  validated (see [`validator.js`](validator.js)); if there are issues, the model
  is asked to fix them and the result is re-validated, up to `MAX_FIX_ATTEMPTS`
  times. See [`../docs/validation-loop.md`](../docs/validation-loop.md).
- Optionally mirrors generated queries and analyst feedback to a logging webhook
  (fire-and-forget).

## Endpoints

| Method | Path | Body | Returns |
|--------|------|------|---------|
| `POST` | `/api/generate` | `{ mode, message, view, dialect }` | `{ sql, attempts, valid, validatedBy, issues, trace }` |
| `POST` | `/api/feedback` | `{ prompt, sql, quality, reason }` | `{ ok: true }` |
| `GET`  | `/health` | — | `{ ok: true }` |

`attempts` is the number of LLM generations (1 = correct on first try);
`validatedBy` is `"static"` or `"live"`; `trace` lists the issues found at each
attempt.

## Setup

```bash
cd server
npm install
cp ../.env.example ../.env     # then edit ../.env with your provider + key
npm start
```

The proxy reads configuration from the repository-root `.env` (see
[`../.env.example`](../.env.example)):

| Variable | Purpose |
|----------|---------|
| `PORT` | Port to listen on (default `8787`). |
| `LLM_API_BASE_URL` | Base URL of an OpenAI-compatible API. |
| `LLM_API_KEY` | Your provider key — **stays on the server**. |
| `LLM_MODEL` | Model name to request. |
| `LLM_MAX_TOKENS` | Max output tokens. |
| `MAX_FIX_ATTEMPTS` | Max auto-correction iterations (default `2`, `0` disables). |
| `DATABASE_URL` | Optional PostgreSQL/Redshift DSN — enables live `EXPLAIN` validation (needs the optional `pg` package). |
| `LOG_WEBHOOK_URL` | Optional webhook for query/feedback logging. |
| `FEWSHOTS_CSV_URL` | Optional public CSV (`prompt,sql`) of validated examples. |
| `ALLOWED_ORIGINS` | Comma-separated CORS allowlist. |

> The default `LLM_API_BASE_URL` / `LLM_API_KEY` are placeholders. The server
> will start and warn you until you provide real values in `.env`.
