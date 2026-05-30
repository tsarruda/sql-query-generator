# Engine (front-end)

A single-file React app (`app.jsx`) that turns natural-language requests into
SQL for the order-conversion funnel. It has **zero build step** — `index.html`
loads React and Babel standalone from a CDN and transpiles the JSX in the
browser.

## How it works

```
┌──────────────┐   POST /api/generate    ┌────────────────┐   /chat/completions  ┌──────────────┐
│  Browser     │ ──────────────────────▶ │  Backend proxy │ ───────────────────▶ │ LLM provider │
│ (app.jsx)    │   { mode, message }     │  (/server)     │   key from .env       │ (any OpenAI- │
│              │ ◀────────────────────── │  + system      │ ◀─────────────────── │  compatible) │
└──────────────┘     { sql }             │    prompt      │      { sql }          └──────────────┘
                                         │  + few-shots   │
                                         └────────────────┘
```

The browser never sees the API key. It only builds the **user message** from the
UI (`buildNaturalPrompt` / `buildPresetPrompt` / `buildD0Prompt`); the proxy
attaches the system prompt from [`../prompts`](../prompts) and forwards the call.

## Three modes

| Mode | What it does |
|------|--------------|
| **Natural Language** | Free-text request + view (Cohort/Production), table and dialect selectors, plus 8 ready-made templates. |
| **Preset** | Structured form: analysis type, funnel steps, columns, `WHERE` / `GROUP BY` / `ORDER BY` / `LIMIT`. |
| **D0 Operational** | Builds a full event-stream script that finds customers who *stopped* at a given step *today* (for CRM / Product action). |

Other features: SQL syntax highlighting, copy / download `.sql`, query history,
and a 👍/👎 feedback panel that posts to `/api/feedback`.

## Run it

1. Start the backend proxy first — see [`../server`](../server).
2. Serve this folder over HTTP (Babel standalone needs HTTP, not `file://`):

   ```bash
   # any static server works
   npx serve .
   # or
   python -m http.server 8080
   ```

3. Open `http://localhost:8080`. If your proxy is not on
   `http://localhost:8787`, edit `window.PROXY_URL` in `index.html`.

> **Note on the in-browser build:** loading React/Babel from a CDN keeps the demo
> dependency-free and faithful to the original single-file artifact. For a
> production deployment you would migrate this to a bundled Vite/Next.js app —
> the component code in `app.jsx` ports over unchanged.
