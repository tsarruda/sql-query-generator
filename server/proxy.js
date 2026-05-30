// ─────────────────────────────────────────────────────────────────────────────
// Backend proxy for the SQL Query Generator.
//
// Why a proxy? So the LLM API key NEVER reaches the browser. The front-end only
// sends the user message + mode; this server attaches the system prompt, injects
// validated few-shot examples and forwards the request to ANY OpenAI-compatible
// chat-completions endpoint (provider-agnostic).
//
// Run: `npm install && npm start` (needs Node 18+ for the global fetch).
// Configure via environment variables — see ../.env.example
// ─────────────────────────────────────────────────────────────────────────────

import express from 'express';
import cors from 'cors';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import 'dotenv/config';
import { validate, buildFixMessage } from './validator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = join(__dirname, '..', 'prompts');

const {
  PORT = 8787,
  LLM_API_BASE_URL = 'https://your-llm-provider.example.com/v1',
  LLM_API_KEY = 'YOUR_API_KEY_HERE',
  LLM_MODEL = 'your-model-name-here',
  LLM_MAX_TOKENS = '8192',
  LOG_WEBHOOK_URL = '',
  FEWSHOTS_CSV_URL = '',
  ALLOWED_ORIGINS = 'http://localhost:5173,http://localhost:8080',
  // Agentic validation loop
  MAX_FIX_ATTEMPTS = '2',
  DATABASE_URL = '', // optional — enables live EXPLAIN validation
} = process.env;

const MAX_FIXES = Number(MAX_FIX_ATTEMPTS);

// ─── App ───────────────────────────────────────────────────────────────────

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(cors({ origin: ALLOWED_ORIGINS.split(',').map(s => s.trim()) }));

// ─── System-prompt loading (single source of truth = ../prompts/*.md) ────────
// The prompt markdown files wrap the actual prompt in a ```text fenced block.
// We extract that block and cache it.

const promptCache = {};

function extractFencedBlock(md) {
  const match = md.match(/```(?:text)?\s*\n([\s\S]*?)\n```/);
  return match ? match[1].trim() : md.trim();
}

async function loadSystemPrompt(mode) {
  const file = mode === 'd0' ? 'd0-system-prompt.md' : 'system-prompt.md';
  if (!promptCache[file]) {
    const raw = await readFile(join(PROMPTS_DIR, file), 'utf8');
    promptCache[file] = extractFencedBlock(raw);
  }
  return promptCache[file];
}

// ─── Few-shot examples (optional, from a public CSV: columns prompt,sql) ──────

function parseFewShotsCSV(csv) {
  const lines = csv.trim().split('\n');
  if (lines.length < 2) return [];
  return lines.slice(1).map(line => {
    const sep = line.indexOf(',');
    if (sep === -1) return null;
    const prompt = line.slice(0, sep).replace(/^"|"$/g, '').replace(/""/g, '"');
    const sql = line.slice(sep + 1).replace(/^"|"$/g, '').replace(/""/g, '"');
    return prompt && sql ? { prompt, sql } : null;
  }).filter(Boolean).slice(0, 10); // at most 10 few-shots
}

async function getFewShots() {
  if (!FEWSHOTS_CSV_URL) return [];
  try {
    const res = await fetch(FEWSHOTS_CSV_URL);
    if (!res.ok) return [];
    return parseFewShotsCSV(await res.text());
  } catch {
    return [];
  }
}

function injectFewShots(message, fewShots) {
  if (!fewShots.length) return message;
  const block = fewShots
    .map((e, i) => `Example ${i + 1}:\nRequest: ${e.prompt}\nSQL:\n${e.sql}`)
    .join('\n\n---\n\n');
  return `PREVIOUSLY VALIDATED EXAMPLES (use as a reference for style and accuracy):\n\n${block}\n\n---\n\nNEW REQUEST:\n${message}`;
}

// ─── Fire-and-forget logging webhook ─────────────────────────────────────────

function fireWebhook(payload) {
  if (!LOG_WEBHOOK_URL) return;
  fetch(LOG_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

// ─── LLM call (OpenAI-compatible /chat/completions) ──────────────────────────

async function callLLM(systemPrompt, userMessage) {
  const res = await fetch(`${LLM_API_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${LLM_API_KEY}`,
    },
    body: JSON.stringify({
      model: LLM_MODEL,
      max_tokens: Number(LLM_MAX_TOKENS),
      temperature: 0,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Provider HTTP ${res.status}`);
  }

  const raw = (data.choices?.[0]?.message?.content || '').trim();
  // The model is told to return pure SQL, but strip code fences defensively.
  return raw.startsWith('```')
    ? raw.replace(/^```(?:sql)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim()
    : raw;
}

// ─── Routes ──────────────────────────────────────────────────────────────────

app.get('/health', (_req, res) => res.json({ ok: true }));

app.post('/api/generate', async (req, res) => {
  const { mode = 'natural', message = '', view = 'cohort', dialect = 'redshift' } = req.body || {};
  if (!message.trim()) return res.status(400).json({ error: 'message is required' });

  try {
    const systemPrompt = await loadSystemPrompt(mode);
    // Few-shots only for the funnel modes — the D0 template is fixed.
    const fewShots = mode !== 'd0' ? await getFewShots() : [];

    // ── Agentic loop: generate → validate → fix → re-validate ──────────────
    let sql = await callLLM(systemPrompt, injectFewShots(message, fewShots));
    let result = await validate(sql, { mode, databaseUrl: DATABASE_URL });
    const trace = [{ attempt: 1, issues: result.issues }];

    let fixes = 0;
    while (!result.ok && fixes < MAX_FIXES) {
      fixes++;
      sql = await callLLM(systemPrompt, buildFixMessage(message, sql, result.issues));
      result = await validate(sql, { mode, databaseUrl: DATABASE_URL });
      trace.push({ attempt: fixes + 1, issues: result.issues });
    }

    const attempts = fixes + 1;
    fireWebhook({ type: 'query', prompt: message, sql, mode, view, dialect, attempts, valid: result.ok, ts: new Date().toISOString() });
    res.json({
      sql,
      attempts,
      valid: result.ok,
      validatedBy: result.validatedBy,
      issues: result.issues,
      trace,
    });
  } catch (err) {
    res.status(502).json({ error: err.message || 'LLM provider error' });
  }
});

app.post('/api/feedback', (req, res) => {
  const { prompt = '', sql = '', quality = '', reason = '' } = req.body || {};
  fireWebhook({ type: 'feedback', prompt, sql, quality, reason, ts: new Date().toISOString() });
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`SQL Query Generator proxy listening on http://localhost:${PORT}`);
  console.log(`Validation: ${DATABASE_URL ? 'live EXPLAIN + static rules' : 'static rules'} · max fix attempts: ${MAX_FIXES}`);
  if (LLM_API_KEY === 'YOUR_API_KEY_HERE') {
    console.warn('⚠  LLM_API_KEY is not set — copy .env.example to .env and fill it in.');
  }
});
