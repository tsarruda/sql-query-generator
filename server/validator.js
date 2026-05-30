// ─────────────────────────────────────────────────────────────────────────────
// SQL validator — the "observe" half of the agentic generate→validate→fix loop.
//
// Two backends, same interface:
//   • staticValidate(sql, {mode})  — no database required. Applies the project's
//     correctness rules (the same guard-rails encoded in the system prompt) plus
//     structural checks. High precision: only flags things that are genuinely
//     wrong, so it never wastes a fix iteration on correct SQL.
//   • liveValidate(sql, dbUrl)     — optional. Runs `EXPLAIN` (a dry run that
//     validates syntax AND column existence without returning rows) against a
//     real PostgreSQL/Redshift connection. Requires the optional `pg` package
//     and DATABASE_URL; silently no-ops otherwise.
//
// validate() prefers live validation when configured and falls back to static.
// ─────────────────────────────────────────────────────────────────────────────

// Base tables of the order-funnel domain (see ../docs/data-dictionary.md).
const KNOWN_TABLES = new Set([
  'orders_funnel',
  'orders_funnel_web', 'orders_funnel_app',
  'orders_funnel_web_recent', 'orders_funnel_web_historical',
  'orders_funnel_app_recent', 'orders_funnel_app_historical',
  'orders_funnel_qs', // the production-view unpivot CTE
]);

// Remove comments and collapse string literals so regex rules don't match text
// inside a quoted value or a comment.
function stripCommentsAndStrings(sql) {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''");
}

// Names introduced by WITH ... AS ( and ", name AS (".
function cteNames(sql) {
  const names = new Set();
  const re = /(?:\bWITH\b|,)\s*([a-zA-Z_]\w*)\s+AS\s*\(/gi;
  let m;
  while ((m = re.exec(sql))) names.add(m[1].toLowerCase());
  return names;
}

export function staticValidate(sql, { mode = 'natural' } = {}) {
  const issues = [];
  const add = (severity, code, message) => issues.push({ severity, code, message });

  if (!sql || !sql.trim()) {
    add('error', 'empty', 'No SQL was produced.');
    return { ok: false, issues };
  }

  const clean = stripCommentsAndStrings(sql);

  // 1. Balanced parentheses (structural)
  let depth = 0, broke = false;
  for (const ch of clean) {
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth < 0) { broke = true; break; } }
  }
  if (broke || depth !== 0) add('error', 'unbalanced_parens', 'Unbalanced parentheses.');

  // 2. Weighted interest rate must not use AVG(monthly_interest_rate)
  if (/AVG\s*\(\s*monthly_interest_rate\s*\)/i.test(clean))
    add('error', 'avg_rate', 'Use the weighted rate SUM(monthly_interest_rate*order_amount)/NULLIF(SUM(order_amount),0) — never AVG(monthly_interest_rate).');

  // 3. has_protection is a STRING, not a boolean
  if (/has_protection\s*=\s*(?:true|false)\b/i.test(clean))
    add('error', 'bool_protection', "has_protection is a STRING — compare with 'true'/'false', not the boolean true/false.");

  // 4. Monetary columns need CAST AS DECIMAL
  for (const col of ['protection_premium', 'outstanding_at_cancellation']) {
    const used = new RegExp('\\b' + col + '\\b', 'i').test(clean);
    const cast = new RegExp('CAST\\s*\\(\\s*' + col + '\\b[\\s\\S]*?AS\\s+DECIMAL', 'i').test(clean);
    if (used && !cast) add('warning', 'money_cast', `${col} should be wrapped in CAST(... AS DECIMAL(18,2)).`);
  }

  // 5. Division should be guarded with NULLIF
  if (/[^\/*]\/[^\/*]/.test(clean) && !/NULLIF/i.test(clean))
    add('warning', 'nullif', 'Division without NULLIF — guard the denominator with NULLIF(denominator, 0).');

  // 6. Referenced base tables must be known (skip D0 — it builds temp/event tables)
  if (mode !== 'd0') {
    const ctes = cteNames(clean);
    const referencesFunnel = /\borders_funnel\w*/i.test(clean);
    const re = /\b(?:FROM|JOIN)\s+([a-zA-Z_][\w.]*)/gi;
    let m;
    while ((m = re.exec(clean))) {
      const t = m[1].toLowerCase();
      if (t.startsWith('information_schema') || t.startsWith('pg_')) continue;
      if (ctes.has(t) || KNOWN_TABLES.has(t)) continue;
      add('error', 'unknown_table', `Unknown base table "${m[1]}". Use orders_funnel (or a channel/period variant).`);
    }
    if (!referencesFunnel)
      add('warning', 'no_funnel_table', 'Query does not reference the orders_funnel table.');
  }

  const ok = !issues.some(i => i.severity === 'error');
  return { ok, issues };
}

// Optional live validation via `EXPLAIN`. Returns null when not configured /
// not applicable, so the caller can fall back to the static result.
export async function liveValidate(sql, databaseUrl) {
  if (!databaseUrl) return null;
  let pg;
  try {
    pg = await import('pg'); // optional dependency
  } catch {
    return null;
  }
  const Client = pg.default?.Client || pg.Client;
  const client = new Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    // EXPLAIN is a dry run: it parses, binds columns and plans the query
    // WITHOUT executing it — perfect for catching syntax / unknown-column errors.
    await client.query('EXPLAIN ' + sql.replace(/;\s*$/, ''));
    return { ok: true, issues: [] };
  } catch (err) {
    return { ok: false, issues: [{ severity: 'error', code: 'db_explain', message: err.message }] };
  } finally {
    try { await client.end(); } catch { /* ignore */ }
  }
}

// Unified entry point used by the proxy.
export async function validate(sql, { mode = 'natural', databaseUrl = '' } = {}) {
  const stat = staticValidate(sql, { mode });

  // Live EXPLAIN only makes sense for a single SELECT statement — the D0 script
  // is a multi-statement batch with temp tables, so we keep it on static checks.
  if (mode !== 'd0' && databaseUrl) {
    const live = await liveValidate(sql, databaseUrl);
    if (live) {
      return { ok: stat.ok && live.ok, issues: [...stat.issues, ...live.issues], validatedBy: 'live' };
    }
  }
  return { ok: stat.ok, issues: stat.issues, validatedBy: 'static' };
}

// Builds the corrective user message for the next LLM turn.
export function buildFixMessage(originalRequest, sql, issues) {
  const list = issues.map(i => `- [${i.code}] ${i.message}`).join('\n');
  return [
    'The SQL you generated has issues. Fix ALL of them and return ONLY the corrected SQL — no explanations, no code fences.',
    '',
    'Original request:',
    originalRequest,
    '',
    'SQL to fix:',
    sql,
    '',
    'Issues to fix:',
    list,
  ].join('\n');
}
