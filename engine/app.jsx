// ─────────────────────────────────────────────────────────────────────────────
// Order Funnel — SQL Query Generator (engine)
//
// A natural-language → SQL generator for a marketplace order-conversion funnel.
// The browser builds a request from the UI and sends it to the backend proxy
// (see /server). The proxy attaches the system prompt, injects validated
// few-shot examples and forwards the call to the configured LLM provider —
// the API key NEVER lives in the browser.
//
// Docs: ../docs/architecture.md   ·   Prompt: ../prompts/system-prompt.md
// ─────────────────────────────────────────────────────────────────────────────

const { useState, useMemo, useEffect } = React;

// ─── CONFIG ────────────────────────────────────────────────────────────────
// Where the backend proxy lives. Override at runtime with:
//   window.PROXY_URL = 'https://my-proxy.example.com'
const PROXY_URL = (typeof window !== 'undefined' && window.PROXY_URL) || 'http://localhost:8787';

// ─── THEMES ──────────────────────────────────────────────────────────────────

const DARK = {
  bg:'#0a0c11', bgCard:'#141720', bgDeep:'#111318', bgMid:'#1a1d27', bgHover:'#252836',
  border:'#2e3247', borderFaint:'#1e2230',
  text1:'#e2e5ec', text2:'#c9cdd8', text3:'#7c8099', text4:'#4a5068',
  accent:'#3b82f6', codeText:'#abb2bf',
  sqKw:'#c678dd', sqFn:'#61afef', sqSt:'#98c379', sqNm:'#d19a66', sqCm:'#5c6370',
  errBg:'rgba(239,68,68,0.08)', errBorder:'rgba(239,68,68,0.3)', errText:'#fca5a5', errSub:'rgba(252,165,165,0.6)',
  prodBadgeBg:'rgba(59,130,246,0.15)', prodBadgeTx:'#60a5fa',
  cohortBadgeBg:'rgba(34,197,94,0.12)', cohortBadgeTx:'#4ade80',
};

const LIGHT = {
  bg:'#f0f2f5', bgCard:'#ffffff', bgDeep:'#f6f8fa', bgMid:'#edf0f4', bgHover:'#e2e6ec',
  border:'#d0d5de', borderFaint:'#e5e8ef',
  text1:'#1e2035', text2:'#3d4166', text3:'#555577', text4:'#8891ab',
  accent:'#2563eb', codeText:'#24292e',
  sqKw:'#6f42c1', sqFn:'#005cc5', sqSt:'#22863a', sqNm:'#c2510a', sqCm:'#6a737d',
  errBg:'rgba(239,68,68,0.06)', errBorder:'rgba(239,68,68,0.25)', errText:'#b91c1c', errSub:'rgba(185,28,28,0.6)',
  prodBadgeBg:'rgba(59,130,246,0.1)', prodBadgeTx:'#1d4ed8',
  cohortBadgeBg:'rgba(22,163,74,0.1)', cohortBadgeTx:'#15803d',
};

// ─── CONSTANTS ─────────────────────────────────────────────────────────────

const TABLES = [
  { value: 'orders_funnel',                label: 'orders_funnel — web + app unified (default)' },
  { value: 'orders_funnel_web_recent',     label: 'orders_funnel_web_recent — web, recent (≥ 2024-01-01)' },
  { value: 'orders_funnel_web_historical', label: 'orders_funnel_web_historical — web, historical' },
  { value: 'orders_funnel_app_recent',     label: 'orders_funnel_app_recent — app, recent (≥ 2024-01-01)' },
  { value: 'orders_funnel_app_historical', label: 'orders_funnel_app_historical — app, historical' },
];

const ANALYSIS_TYPES = [
  { value: 'volume',        label: 'Volume / Count' },
  { value: 'conversion',    label: 'Conversion' },
  { value: 'cohort',        label: 'Cohort' },
  { value: 'lead_time',     label: 'Lead Time' },
  { value: 'profile',       label: 'Customer Profile' },
  { value: 'financial',     label: 'Financial' },
  { value: 'full_funnel',   label: 'Full Funnel' },
  { value: 'segmentation',  label: 'Segmentation by Clusters' },
  { value: 'web_vs_app',    label: 'Web vs App' },
  { value: 'expiration',    label: 'Offer Expirations' },
  { value: 'policies',      label: 'Policy Results' },
];

const FUNNEL_STEPS = [
  { id: 'order_created',  label: 'Order Created',     date: 'order_date' },
  { id: 'data_enriched',  label: 'Data Enriched',     date: 'order_date' },
  { id: 'fraud_screening',label: 'Fraud Screening',   date: 'screening_date' },
  { id: 'risk_assessment',label: 'Risk Assessment',   date: 'risk_assessment_date' },
  { id: 'risk_approved',  label: 'Risk Approved',     date: 'risk_approved_date' },
  { id: 'offer_sent',     label: 'Offer Sent',        date: 'offer_date' },
  { id: 'offer_accepted', label: 'Offer Accepted',    date: 'offer_accepted_date' },
  { id: 'email_verif',    label: 'Email Verify',      date: 'email_verification_date' },
  { id: 'phone_verif',    label: 'Phone Verify',      date: 'phone_verification_date' },
  { id: 'id_upload',      label: 'ID Upload',         date: 'id_upload_date' },
  { id: 'id_document',    label: 'ID Document',        date: 'id_document_date' },
  { id: 'identity_check', label: 'Identity Check',    date: 'identity_check_date' },
  { id: 'personal_data',  label: 'Personal Data',     date: 'personal_data_date' },
  { id: 'address',        label: 'Address',           date: 'address_date' },
  { id: 'final_approval', label: 'Final Approval',    date: 'final_approval_date' },
  { id: 'payment_method', label: 'Payment Method',    date: 'payment_method_date' },
  { id: 'order_issued',   label: 'Order Issued',      date: 'order_issued_date' },
  { id: 'order_confirmed',label: 'Order Confirmed',   date: 'order_confirmed_date' },
  { id: 'fulfillment',    label: 'Fulfillment',       date: 'fulfillment_date' },
  { id: 'completed',      label: 'Completed',         date: 'completed_date' },
];

const COLUMN_GROUPS = [
  {
    label: 'Identification',
    cols: [
      { value: 'order_id',             label: 'order_id — unique order id' },
      { value: 'customer_id',          label: 'customer_id — customer identifier' },
      { value: 'platform_id',          label: 'platform_id — platform id' },
      { value: 'order_number',         label: 'order_number — order/invoice number' },
      { value: 'order_application_id', label: 'order_application_id — application id' },
      { value: 'channel',              label: 'channel — web | app' },
      { value: 'order_type',           label: 'order_type — raw order type' },
      { value: 'order_type_detail',    label: 'order_type_detail — detailed type' },
      { value: 'order_type_detail_2',  label: 'order_type_detail_2 — simplified type' },
      { value: 'customer_order_seq',   label: 'customer_order_seq — Nth order of the customer' },
      { value: 'completed_order_seq',  label: 'completed_order_seq — Nth completed order' },
      { value: 'total_completed_orders', label: 'total_completed_orders — customer total' },
    ],
  },
  {
    label: 'Financial',
    cols: [
      { value: 'order_amount',           label: 'order_amount — net value' },
      { value: 'order_amount_gross',     label: 'order_amount_gross — gross value' },
      { value: 'requested_amount',       label: 'requested_amount — requested at checkout' },
      { value: 'offered_amount',         label: 'offered_amount — offered value' },
      { value: 'installment_amount',     label: 'installment_amount — installment value' },
      { value: 'requested_installments', label: 'requested_installments — requested term' },
      { value: 'offered_installments',   label: 'offered_installments — offered term' },
      { value: 'monthly_interest_rate',  label: 'monthly_interest_rate — monthly rate (%)' },
      { value: 'annual_interest_rate',   label: 'annual_interest_rate — annual rate (%)' },
      { value: 'credit_limit',           label: 'credit_limit — available spending limit' },
      { value: 'estimated_income',       label: 'estimated_income — estimated income (limit/0.30)' },
      { value: 'tax_value',              label: 'tax_value — transaction tax' },
      { value: 'max_credit_limit',       label: 'max_credit_limit — max historical limit' },
      { value: 'active_installments_sum',label: 'active_installments_sum — sum of active plans' },
    ],
  },
  {
    label: 'Protection plan',
    cols: [
      { value: 'protection_type',    label: "protection_type — always 'EXTENDED_WARRANTY'" },
      { value: 'protection_rate',    label: 'protection_rate — monthly protection rate (decimal)' },
      { value: 'has_protection',     label: "has_protection — 'true'/'false' (STRING)" },
      { value: 'protection_premium', label: 'protection_premium — total premium (DECIMAL 18,2)' },
    ],
  },
  {
    label: 'Approval / Policies',
    cols: [
      { value: 'passed_fraud_screening',  label: 'passed_fraud_screening — passed screening (boolean)' },
      { value: 'screening_reason',        label: 'screening_reason — screening reason' },
      { value: 'screening_reason_detail', label: 'screening_reason_detail — screening detail' },
      { value: 'risk_result',             label: "risk_result — 'APPROVED' | 'REJECTED'" },
      { value: 'risk_rejection_reason',   label: 'risk_rejection_reason — risk rejection reason' },
      { value: 'final_policy_full_data',  label: 'final_policy_full_data — full-data policy' },
      { value: 'final_policy_min_data',   label: 'final_policy_min_data — min-data policy' },
      { value: 'approval_rejection_reason', label: 'approval_rejection_reason — final approval reason' },
      { value: 'customer_tier',           label: "customer_tier — '1-A' | '2-B' | '3-C' | '4-D' | '5-E'" },
      { value: 'approval_flow',           label: 'approval_flow — Auto / Manual Review' },
      { value: 'ab_test_id',              label: 'ab_test_id — A/B test id' },
      { value: 'ab_test_group',           label: 'ab_test_group — A/B test group' },
    ],
  },
  {
    label: 'Customer',
    cols: [
      { value: 'customer_name',         label: 'customer_name — full name' },
      { value: 'age',                   label: 'age — age at order date' },
      { value: 'gender',                label: 'gender' },
      { value: 'account_age_months',    label: 'account_age_months — tenure (months)' },
      { value: 'city',                  label: 'city' },
      { value: 'state',                 label: 'state' },
      { value: 'credit_score',          label: 'credit_score — credit score' },
      { value: 'negative_records_count',label: 'negative_records_count — negative records' },
      { value: 'occupation_code',       label: 'occupation_code — occupation code' },
      { value: 'base_credit_limit',     label: 'base_credit_limit — base limit' },
      { value: 'nationality',           label: 'nationality' },
    ],
  },
  {
    label: 'Merchant / Category',
    cols: [
      { value: 'merchant_name',         label: 'merchant_name — merchant name' },
      { value: 'merchant_id',           label: 'merchant_id — merchant registration' },
      { value: 'category_description',  label: 'category_description — category description' },
      { value: 'primary_category_code', label: 'primary_category_code — primary category code' },
      { value: 'merchant_legal_name',   label: 'merchant_legal_name — legal name' },
      { value: 'merchant_trade_name',   label: 'merchant_trade_name — trade name' },
      { value: 'merchant_size',         label: 'merchant_size — MICRO/SMALL/MEDIUM/LARGE' },
      { value: 'category_section',      label: 'category_section — section (high level)' },
      { value: 'category_division',     label: 'category_division — division' },
      { value: 'category_group',        label: 'category_group — group' },
      { value: 'category_class',        label: 'category_class — class (detail)' },
    ],
  },
  {
    label: 'Seller program',
    cols: [
      { value: 'seller_group_id',       label: 'seller_group_id — seller group id' },
      { value: 'seller_group_name',     label: 'seller_group_name — seller group name' },
      { value: 'seller_size_segment',   label: 'seller_size_segment — catalog/GMV tier' },
      { value: 'enabled_features',      label: 'enabled_features — enabled features' },
      { value: 'onboarding_flow',       label: 'onboarding_flow — onboarding flow' },
      { value: 'account_manager',       label: 'account_manager — account manager' },
      { value: 'team_lead',             label: 'team_lead — relationship lead' },
      { value: 'segment_tier',          label: "segment_tier — 'Premium Segment' | 'Open Market'" },
      { value: 'vip_list',              label: 'vip_list — VIP list flag' },
    ],
  },
  {
    label: 'Traffic / Channel',
    cols: [
      { value: 'channel_classification',           label: 'channel_classification — WEB/APP ONLY | MIGRATED' },
      { value: 'channel_classification_completed', label: 'channel_classification_completed — same, completed' },
      { value: 'flow',                             label: "flow — 'Funnel' | 'Migration' | 'Transfer'" },
      { value: 'traffic_source',                   label: 'traffic_source — traffic source' },
      { value: 'contact_medium',                   label: 'contact_medium — contact medium' },
      { value: 'campaign',                         label: 'campaign — campaign' },
      { value: 'crm_track',                        label: 'crm_track — CRM track' },
      { value: 'utm_source',                       label: 'utm_source — UTM source' },
      { value: 'utm_medium',                       label: 'utm_medium — UTM medium' },
      { value: 'utm_campaign',                     label: 'utm_campaign — UTM campaign' },
      { value: 'lead_form_type',                   label: 'lead_form_type — lead form type' },
    ],
  },
  {
    label: 'Clusters (computed)',
    cols: [
      { value: 'cluster_age',           label: 'cluster_age — age band' },
      { value: 'cluster_income',        label: 'cluster_income — income band' },
      { value: 'cluster_credit_limit',  label: 'cluster_credit_limit — limit band' },
      { value: 'cluster_installments',  label: 'cluster_installments — term band' },
      { value: 'cluster_ticket',        label: 'cluster_ticket — ticket band' },
      { value: 'cluster_interest_rate', label: 'cluster_interest_rate — rate band' },
      { value: 'cluster_tenure',        label: 'cluster_tenure — tenure band' },
    ],
  },
  {
    label: 'Portfolio / Post-order',
    cols: [
      { value: 'registered_not_completed', label: 'registered_not_completed — 1: confirmed not completed' },
      { value: 'cancelled',                label: 'cancelled — 1: order cancelled' },
      { value: 'outstanding_at_cancellation', label: 'outstanding_at_cancellation — open balance' },
      { value: 'delinquency_bucket',       label: "delinquency_bucket — 'Current' | '1-30' | '31-60' | '90+' | 'WO'" },
      { value: 'fulfillment_status',       label: 'fulfillment_status — fulfillment success' },
      { value: 'fulfillment_error',        label: 'fulfillment_error — fulfillment error desc' },
      { value: 'has_active_plan',          label: 'has_active_plan — active plan (1/0)' },
      { value: 'churn',                    label: 'churn — churn / attrition' },
    ],
  },
  {
    label: 'Expiration / Progress',
    cols: [
      { value: 'offer_expiration_status',    label: "offer_expiration_status — 'Expires in X days' | 'Offer Expired'" },
      { value: 'last_step_before_expiration',label: 'last_step_before_expiration — last step before expiry' },
      { value: 'steps_completed',            label: 'steps_completed — steps completed count' },
      { value: 'last_step_completed',        label: 'last_step_completed — last completed step' },
      { value: 'offer_validity',             label: 'offer_validity — offer validity date' },
    ],
  },
  {
    label: 'Dates',
    cols: [
      { value: 'order_date',              label: 'order_date — order created' },
      { value: 'screening_date',          label: 'screening_date — fraud screening' },
      { value: 'risk_assessment_date',    label: 'risk_assessment_date — risk assessment' },
      { value: 'risk_approved_date',      label: 'risk_approved_date — risk approval' },
      { value: 'offer_date',              label: 'offer_date — offer sent' },
      { value: 'offer_accepted_date',     label: 'offer_accepted_date — offer accepted' },
      { value: 'email_verification_date', label: 'email_verification_date (≥ 2024-09-01)' },
      { value: 'phone_verification_date', label: 'phone_verification_date' },
      { value: 'final_approval_date',     label: 'final_approval_date — final approval' },
      { value: 'fulfillment_date',        label: 'fulfillment_date — fulfillment' },
      { value: 'completed_date',          label: 'completed_date — order completed' },
      { value: 'order_confirmed_date',    label: 'order_confirmed_date — order confirmed' },
      { value: 'signup_date',             label: 'signup_date — account creation' },
    ],
  },
];

const TEMPLATES = [
  { id:'daily_funnel', icon:'📊', label:'Daily funnel', desc:'All steps by day and channel',
    prompt:'Build a full daily funnel with every step (order created through completed), grouped by order date and channel (web/app), for the last 30 days. Include GMV, E2E conversion and average ticket.', visao:'cohort' },
  { id:'cohort_conversion', icon:'📈', label:'Cohort conversion', desc:'Conversion rates by cohort',
    prompt:'Build a conversion analysis by order cohort, showing % conversion for the main steps (screening, risk, offer, acceptance, completion) grouped by order day. Last 30 days.', visao:'cohort' },
  { id:'lead_time', icon:'⏱', label:'Lead time', desc:'Average time between steps',
    prompt:'Build a report of average lead time between each funnel step (in sec/min/hours as appropriate), grouped by channel. Include: screening, risk, offer, acceptance, phone verification, fulfillment and completion. Last 30 days.', visao:'cohort' },
  { id:'top_merchants', icon:'🏪', label:'Top merchants', desc:'Ranking by GMV',
    prompt:'Build the ranking of the top 20 merchants by GMV (order_amount), with number of completed orders, average ticket, weighted interest rate and average term. Last 30 days.', visao:'cohort' },
  { id:'web_vs_app', icon:'↔️', label:'Web vs App', desc:'Full comparison by channel',
    prompt:'Build a full comparison between the web and app channels: order volume, step conversions, GMV, weighted interest rate, average ticket, average term and protection attach rate. Last 30 days grouped by day.', visao:'cohort' },
  { id:'profile_tier', icon:'⭐', label:'Profile by tier', desc:'Profile segmented by tier',
    prompt:'Build a profile segmented by customer_tier (1-A, 2-B, 3-C, 4-D, 5-E), showing: order volume, % passed screening, % risk approved, E2E conversion, predominant income cluster and GMV. Last 30 days.', visao:'cohort' },
  { id:'financial', icon:'💰', label:'Financial', desc:'GMV, rate, protection, cancellations',
    prompt:'Build a daily financial report with: GMV, gross GMV, fulfilled value, weighted interest rate, average ticket, average term, protection revenue, protection attach rate and outstanding at cancellation. Grouped by day and order type. Last 30 days.', visao:'cohort' },
  { id:'expiration', icon:'⏰', label:'Expirations', desc:'Expired offers and value at risk',
    prompt:'Build an offer-expiration report with: expired offers volume, expired value, % of total offers, offers about to expire and value at risk, by last step reached. Last 30 days.', visao:'cohort' },
];

// ─── D0 CONSTANTS ────────────────────────────────────────────────────────────

const D0_STEPS = [
  { id: 'offer_accepted',        label: 'Offer Accepted' },
  { id: 'email_verification_date', label: 'Email Verification' },
  { id: 'phone_verification_date', label: 'Phone Verification' },
  { id: 'id_upload',             label: 'ID Upload Started' },
  { id: 'id_document',           label: 'ID Document Check' },
  { id: 'identity_check',        label: 'Identity Verification' },
  { id: 'personal_data',         label: 'Personal Data' },
  { id: 'address',               label: 'Address' },
  { id: 'final_policy_step_1',   label: 'Final Policy Step 1' },
  { id: 'extra_data',            label: 'Extra Data' },
  { id: 'final_policy_step_2',   label: 'Final Policy Step 2' },
  { id: 'payment_method',        label: 'Payment Method' },
  { id: 'order_issued',          label: 'Order Issued' },
  { id: 'order_confirmed',       label: 'Order Confirmed' },
  { id: 'fulfilled',             label: 'Fulfilled' },
];

const D0_FIELD_GROUPS = [
  { label: 'CRM / Communication', tip: 'Fields used to identify and trigger CRM campaigns',
    cols: [
      { value: 'customer_id', label: 'customer_id — customer identifier' },
      { value: 'external_id', label: 'external_id — id in the CRM platform' },
    ] },
  { label: 'Tech / Product', tip: 'Fields for technical investigation and order tracking',
    cols: [
      { value: 'order_application_id', label: 'order_application_id — application id' },
      { value: 'platform_id',          label: 'platform_id — platform id' },
      { value: 'order_number',         label: 'order_number — order number' },
      { value: 'version',              label: 'version — application version' },
      { value: 'channel',              label: 'channel — web | app' },
    ] },
  { label: 'Step Timestamps', tip: 'Completion dates of each journey step',
    cols: [
      { value: 'event_date',              label: 'event_date — application creation' },
      { value: 'event_update',            label: 'event_update — last update' },
      { value: 'offer_accepted',          label: 'offer_accepted' },
      { value: 'email_verification_date', label: 'email_verification_date' },
      { value: 'phone_verification_date', label: 'phone_verification_date' },
      { value: 'id_upload',               label: 'id_upload' },
      { value: 'id_document',             label: 'id_document' },
      { value: 'identity_check',          label: 'identity_check' },
      { value: 'personal_data',           label: 'personal_data' },
      { value: 'address',                 label: 'address' },
      { value: 'final_policy_step_1',     label: 'final_policy_step_1' },
      { value: 'extra_data',              label: 'extra_data' },
      { value: 'final_policy_step_2',     label: 'final_policy_step_2' },
      { value: 'payment_method',          label: 'payment_method' },
      { value: 'order_issued',            label: 'order_issued' },
      { value: 'order_confirmed',         label: 'order_confirmed' },
      { value: 'fulfilled',               label: 'fulfilled' },
    ] },
];

// ─── PROMPT BUILDERS (assemble the user message; system prompt lives server-side) ──

function buildNaturalPrompt(text, visao, tabela, dialeto) {
  const v = visao === 'production'
    ? 'Use the PRODUCTION VIEW — each step uses its real completion date (CTE + UNION ALL template required).'
    : 'Use the COHORT VIEW (default) — all steps referenced by order_date.';
  const t = tabela !== 'orders_funnel' ? `Base table: ${tabela}.` : '';
  const d = dialeto === 'postgresql'
    ? 'Dialect: PostgreSQL (use NOW(), EXTRACT, no DATEDIFF).'
    : 'Dialect: Amazon Redshift.';
  return `${v} ${t} ${d}\n\nAnalyst request: ${text}`;
}

function buildPresetPrompt(f) {
  const parts = [
    `Table: ${f.tabela}`,
    `View: ${f.visao === 'production' ? 'PRODUCTION (use CTE + UNION ALL template)' : 'COHORT'}`,
    `Analysis type: ${f.tipoAnalise}`,
  ];
  if (f.etapas.length) parts.push(`Funnel steps: ${f.etapas.join(', ')}`);
  if (f.colunas.length) parts.push(`Columns: ${f.colunas.join(', ')}`);
  if (f.filtros)  parts.push(`WHERE filters: ${f.filtros}`);
  if (f.groupBy)  parts.push(`GROUP BY: ${f.groupBy}`);
  if (f.orderBy)  parts.push(`ORDER BY: ${f.orderBy}`);
  if (f.limite)   parts.push(`LIMIT: ${f.limite}`);
  if (f.dialeto === 'postgresql') parts.push('Dialect: pure PostgreSQL');
  if (f.extras)   parts.push(`Extra instructions: ${f.extras}`);
  return parts.join('\n');
}

function buildD0Prompt(config) {
  const { etapas, campos, filtrosExtras } = config;
  const etapasStr = etapas.length ? etapas.join(', ') : 'all customers still open today (not fulfilled)';
  const camposStr = campos.length ? campos.join(', ') : 'customer_id, external_id, order_application_id, platform_id, channel, event_update';
  const parts = [
    `Source: order funnel event stream (D0 — today's data)`,
    `Step(s) where the customer stopped: ${etapasStr}`,
    `Output fields: ${camposStr}`,
  ];
  if (filtrosExtras) parts.push(`Additional filters: ${filtrosExtras}`);
  parts.push('Generate the complete SQL script, including every CREATE TEMP TABLE, ready to run on Redshift.');
  return parts.join('\n');
}

// ─── SQL SYNTAX HIGHLIGHT ──────────────────────────────────────────────────

function sqlHighlight(raw) {
  if (!raw) return '';
  let s = raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tokens = [];
  let idx = 0;
  const wrap = (text, cls) => { const key = `\x00${idx++}\x00`; tokens.push([key, `<span class="${cls}">${text}</span>`]); return key; };
  s = s.replace(/(--[^\n]*)/g, m => wrap(m, 'sq-cm'));
  s = s.replace(/('(?:[^'\\]|\\.)*')/g, m => wrap(m, 'sq-st'));
  s = s.replace(/\b(\d+\.?\d*)\b/g, m => wrap(m, 'sq-nm'));
  s = s.replace(/\b(SELECT|FROM|WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|WITH|AS|UNION\s+ALL|UNION|CASE|WHEN|THEN|ELSE|END|JOIN|LEFT|RIGHT|INNER|ON|AND|OR|NOT|IN|IS|NULL|DISTINCT|LIMIT|OVER|PARTITION\s+BY|BY|ASC|DESC|BETWEEN|LIKE|EXISTS|QUALIFY)\b/gi, m => wrap(m, 'sq-kw'));
  s = s.replace(/\b(COUNT|SUM|AVG|MIN|MAX|ROUND|FLOOR|CEIL|DATEDIFF|DATEADD|DATE_TRUNC|TO_CHAR|EXTRACT|CURRENT_DATE|NOW|GETDATE|COALESCE|NULLIF|CAST|TRIM|LOWER|UPPER|CONCAT|SUBSTRING|ISNULL|NVL|CONVERT_TIMEZONE)\b/gi, m => wrap(m, 'sq-fn'));
  for (const [key, html] of tokens) s = s.split(key).join(html);
  return s;
}

// ─── BACKEND CALLS (key stays server-side) ─────────────────────────────────

async function callProxy(path, body) {
  const res = await fetch(`${PROXY_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ─── COMPONENTS ────────────────────────────────────────────────────────────

function Spinner() {
  return (
    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeOpacity="0.25"/>
      <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>
    </svg>
  );
}

function Tooltip({ text, children, th }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {children}
      {open && (
        <div className="absolute z-50 bottom-full left-1/2 -translate-x-1/2 mb-2 w-80 p-3 rounded-xl border text-xs leading-relaxed shadow-2xl"
          style={{ background: th.bgMid, borderColor: th.border, color: th.text2, whiteSpace:'pre-line' }}>
          {text}
          <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent" style={{ borderTopColor: th.border }}/>
        </div>
      )}
    </span>
  );
}

function VisaoToggle({ visao, onChange, th }) {
  const tip = `COHORT — Every step referenced by the order date.\n"Of the orders created on day X, how many converted?"\n\nPRODUCTION — Each step uses its real completion date.\n"On day X, how many passed through step Y?"\n\nDefault: Cohort`;
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs" style={{color: th.text3}}>View:</span>
      <div className="flex rounded-lg overflow-hidden border" style={{borderColor: th.border}}>
        {['cohort','production'].map(v => (
          <button key={v} onClick={() => onChange(v)}
            className="px-3 py-1.5 text-xs font-medium transition-colors"
            style={{ background: visao === v ? th.accent : th.bgMid, color: visao === v ? '#fff' : th.text3 }}>
            {v === 'cohort' ? 'Cohort' : 'Production'}
          </button>
        ))}
      </div>
      <Tooltip text={tip} th={th}>
        <span className="cursor-help text-sm select-none" style={{color: th.text4}}>ⓘ</span>
      </Tooltip>
    </div>
  );
}

function TemplateCards({ onSelect, th }) {
  return (
    <div>
      <p className="text-xs mb-2" style={{color: th.text4}}>Ready-made templates</p>
      <div className="grid grid-cols-4 gap-2">
        {TEMPLATES.map(t => (
          <button key={t.id} onClick={() => onSelect(t)}
            className="p-2.5 rounded-xl border text-left transition-all hover:scale-105"
            style={{ background: th.bgCard, borderColor: th.border }}
            onMouseEnter={e => e.currentTarget.style.borderColor = th.accent}
            onMouseLeave={e => e.currentTarget.style.borderColor = th.border}>
            <div className="text-lg mb-1">{t.icon}</div>
            <div className="text-xs font-semibold mb-0.5" style={{color: th.text1}}>{t.label}</div>
            <div className="text-xs leading-tight" style={{color: th.text4}}>{t.desc}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function StepChips({ selected, onChange, th }) {
  const toggle = id => onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs" style={{color: th.text3}}>Funnel steps</span>
        <div className="flex gap-3">
          <button onClick={() => onChange(FUNNEL_STEPS.map(s => s.id))} className="text-xs" style={{color: th.accent}}>All</button>
          <button onClick={() => onChange([])} className="text-xs" style={{color: th.text4}}>Clear</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {FUNNEL_STEPS.map(step => (
          <button key={step.id} onClick={() => toggle(step.id)}
            className="px-2 py-1 text-xs rounded-full border transition-colors"
            style={{
              borderColor: selected.includes(step.id) ? th.accent : th.border,
              background:  selected.includes(step.id) ? `${th.accent}1f` : th.bgDeep,
              color:       selected.includes(step.id) ? th.accent : th.text3,
            }}>
            {step.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ColumnSelector({ selected, onChange, th }) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState({});
  const toggle = col => onChange(selected.includes(col) ? selected.filter(c => c !== col) : [...selected, col]);
  const filtered = useMemo(() =>
    search
      ? COLUMN_GROUPS.map(g => ({ ...g, cols: g.cols.filter(c => c.value.includes(search.toLowerCase()) || c.label.toLowerCase().includes(search.toLowerCase())) })).filter(g => g.cols.length)
      : COLUMN_GROUPS,
    [search]);
  const inputStyle = { background: th.bgDeep, border: `1px solid ${th.border}`, color: th.text2 };
  return (
    <div>
      <p className="text-xs mb-1.5" style={{color: th.text3}}>
        Columns {selected.length > 0 && <span style={{color: th.accent}}>({selected.length} sel.)</span>}
      </p>
      <input type="text" placeholder="Search column..." value={search} onChange={e => setSearch(e.target.value)}
        className="w-full px-3 py-1.5 rounded-lg text-xs mb-2 focus:outline-none" style={inputStyle}
        onFocus={e => e.target.style.borderColor = th.accent} onBlur={e => e.target.style.borderColor = th.border}/>
      <div className="max-h-44 overflow-y-auto space-y-0.5 rounded-lg" style={{border: `1px solid ${th.borderFaint}`}}>
        {filtered.map(g => (
          <div key={g.label}>
            <button onClick={() => setOpen(p => ({...p, [g.label]: !p[g.label]}))}
              className="w-full flex justify-between items-center px-3 py-1.5 text-xs transition-colors"
              style={{background: th.bgMid, color: th.text3}}>
              <span>{g.label}</span>
              <span style={{color: th.border}}>{open[g.label] ? '▼' : '▶'}</span>
            </button>
            {open[g.label] && (
              <div className="px-2 py-1 space-y-0.5" style={{background: th.bgDeep}}>
                {g.cols.map(col => (
                  <label key={col.value} className="flex items-center gap-2 px-2 py-0.5 rounded cursor-pointer" style={{color: th.text3}}
                    onMouseEnter={e => e.currentTarget.style.color = th.text1} onMouseLeave={e => e.currentTarget.style.color = th.text3}>
                    <input type="checkbox" checked={selected.includes(col.value)} onChange={() => toggle(col.value)} className="accent-blue-500"/>
                    <span className="text-xs">{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function NaturalMode({ text, setText, visao, setVisao, tabela, setTabela, dialeto, setDialeto, onGenerate, loading, onTemplate, th }) {
  const inputStyle = { background: th.bgDeep, border: `1px solid ${th.border}`, color: th.text1 };
  return (
    <div className="space-y-4">
      <textarea value={text} onChange={e => setText(e.target.value)} rows={4}
        placeholder={'e.g. "volume and conversion per step for the last 30 days, split by customer tier and installment cluster"'}
        className="w-full px-4 py-3 rounded-xl text-sm leading-relaxed resize-none focus:outline-none transition-colors"
        style={inputStyle} onFocus={e => e.target.style.borderColor = th.accent} onBlur={e => e.target.style.borderColor = th.border}/>
      <div className="flex flex-wrap items-center gap-4">
        <VisaoToggle visao={visao} onChange={setVisao} th={th}/>
        <div className="flex items-center gap-2">
          <span className="text-xs" style={{color: th.text3}}>Table:</span>
          <select value={tabela} onChange={e => setTabela(e.target.value)} className="px-2 py-1.5 rounded-lg text-xs focus:outline-none"
            style={{ background: th.bgDeep, border: `1px solid ${th.border}`, color: th.text2 }}>
            {TABLES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs" style={{color: th.text3}}>Dialect:</span>
          <select value={dialeto} onChange={e => setDialeto(e.target.value)} className="px-2 py-1.5 rounded-lg text-xs focus:outline-none"
            style={{ background: th.bgDeep, border: `1px solid ${th.border}`, color: th.text2 }}>
            <option value="redshift">Amazon Redshift</option>
            <option value="postgresql">PostgreSQL</option>
          </select>
        </div>
      </div>
      <button onClick={onGenerate} disabled={!text.trim() || loading}
        className="w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all"
        style={{ background: (!text.trim() || loading) ? th.bgHover : th.accent, color: (!text.trim() || loading) ? th.text4 : '#fff', cursor: (!text.trim() || loading) ? 'not-allowed' : 'pointer' }}>
        {loading ? <><Spinner/> Generating SQL...</> : 'Generate SQL →'}
      </button>
      <TemplateCards onSelect={onTemplate} th={th}/>
    </div>
  );
}

function PresetMode({ form, setForm, onGenerate, loading, th }) {
  const upd = (k, v) => setForm(p => ({...p, [k]: v}));
  const inputStyle = { background: th.bgDeep, border: `1px solid ${th.border}`, color: th.text2 };
  const focus = e => e.target.style.borderColor = th.accent;
  const blur  = e => e.target.style.borderColor = th.border;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="text-xs block mb-1" style={{color: th.text3}}>Main table</label>
          <select value={form.tabela} onChange={e => upd('tabela', e.target.value)} className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none" style={inputStyle}>
            {TABLES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs block mb-1" style={{color: th.text3}}>Analysis type</label>
          <select value={form.tipoAnalise} onChange={e => upd('tipoAnalise', e.target.value)} className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none" style={inputStyle}>
            {ANALYSIS_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
      </div>
      <VisaoToggle visao={form.visao} onChange={v => upd('visao', v)} th={th}/>
      <StepChips selected={form.etapas} onChange={v => upd('etapas', v)} th={th}/>
      <ColumnSelector selected={form.colunas} onChange={v => upd('colunas', v)} th={th}/>
      <div className="grid grid-cols-2 gap-4">
        {[
          { key:'filtros', label:'Filters (WHERE ...)', ph:"channel = 'web'" },
          { key:'groupBy', label:'GROUP BY',            ph:'order_date::date, channel' },
          { key:'orderBy', label:'ORDER BY',            ph:'1 DESC' },
          { key:'limite',  label:'LIMIT',               ph:'100', type:'number' },
        ].map(({ key, label, ph, type }) => (
          <div key={key}>
            <label className="text-xs block mb-1" style={{color: th.text3}}>{label}</label>
            <input type={type||'text'} value={form[key]} onChange={e => upd(key, e.target.value)} placeholder={ph}
              className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none" style={inputStyle} onFocus={focus} onBlur={blur}/>
          </div>
        ))}
      </div>
      <div>
        <label className="text-xs block mb-1" style={{color: th.text3}}>Extra instructions</label>
        <textarea value={form.extras} onChange={e => upd('extras', e.target.value)} rows={2} placeholder="Any additional detail..."
          className="w-full px-3 py-2 rounded-lg text-sm resize-none focus:outline-none" style={inputStyle} onFocus={focus} onBlur={blur}/>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs" style={{color: th.text3}}>Dialect:</span>
        <select value={form.dialeto} onChange={e => upd('dialeto', e.target.value)} className="px-2 py-1.5 rounded-lg text-xs focus:outline-none" style={inputStyle}>
          <option value="redshift">Amazon Redshift</option>
          <option value="postgresql">PostgreSQL</option>
        </select>
      </div>
      <button onClick={onGenerate} disabled={loading}
        className="w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all"
        style={{ background: loading ? th.bgHover : th.accent, color: loading ? th.text4 : '#fff', cursor: loading ? 'not-allowed' : 'pointer' }}>
        {loading ? <><Spinner/> Generating SQL...</> : 'Generate SQL →'}
      </button>
    </div>
  );
}

// Shows the result of the agentic generate→validate→fix loop.
function ValidationBar({ attempts, valid, validatedBy, issues, th }) {
  const [open, setOpen] = useState(false);
  if (attempts == null) return null; // older response shape (e.g. from history)

  const corrected = attempts > 1;
  const tone = valid ? (corrected ? '#f59e0b' : '#4ade80') : '#f87171';
  const label = valid
    ? (corrected ? `🔧 Auto-corrected in ${attempts} attempts` : '✓ Validated on first attempt')
    : `⚠ ${issues.length} issue(s) remain after ${attempts} attempts`;
  const by = validatedBy === 'live' ? 'live EXPLAIN' : 'static rules';

  return (
    <div style={{ borderBottom: `1px solid ${th.borderFaint}`, background: th.bgCard, padding: '8px 16px' }}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium" style={{ color: tone }}>
          {label} <span style={{ color: th.text4, fontWeight: 400 }}>· {by}</span>
        </span>
        {issues.length > 0 && (
          <button onClick={() => setOpen(o => !o)} className="text-xs" style={{ color: th.text3 }}>
            {open ? 'hide details' : 'details'}
          </button>
        )}
      </div>
      {open && issues.length > 0 && (
        <ul className="mt-2 space-y-1">
          {issues.map((i, k) => (
            <li key={k} className="text-xs" style={{ color: i.severity === 'error' ? '#f87171' : th.text3 }}>
              <span style={{ opacity: 0.7 }}>[{i.severity}/{i.code}]</span> {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SQLOutput({ result, onReset, onFeedback, th }) {
  const [copied, setCopied] = useState(false);
  const [etapa, setEtapa] = useState('idle'); // idle | rejected | sent
  const [motivo, setMotivo] = useState('');
  const { sql, visao, dialeto, duration, attempts, valid, validatedBy, issues = [] } = result;
  const submitFeedback = (qual) => { if (onFeedback) onFeedback({ sql, prompt: result.prompt || '', quality: qual, reason: motivo }); setEtapa('sent'); };
  const highlighted = useMemo(() => sqlHighlight(sql), [sql]);

  const copy = async () => {
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(sql); ok = true; } } catch {}
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = sql; ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
        document.body.appendChild(ta); ta.focus(); ta.select(); ok = document.execCommand('copy'); document.body.removeChild(ta);
      } catch {}
    }
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };

  const download = () => {
    const stamp = new Date().toISOString().slice(0,10);
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([sql], { type: 'text/plain' })),
      download: `query_${stamp}.sql`,
    });
    a.click();
  };

  return (
    <div className="mt-5 rounded-2xl overflow-hidden" style={{border: `1px solid ${th.border}`}}>
      <div className="flex items-center justify-between px-4 py-2.5" style={{background: th.bgMid, borderBottom: `1px solid ${th.border}`}}>
        <div className="flex items-center gap-3">
          <span className="text-xs font-bold" style={{color: th.text1}}>Generated SQL</span>
          <span className="text-xs" style={{color: th.text4}}>
            {visao === 'd0' ? 'D0 Operational' : visao === 'production' ? 'Production View' : 'Cohort View'} · {dialeto === 'redshift' ? 'Redshift' : 'PostgreSQL'} · {duration}s
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {[
            { label: copied ? '✓ Copied' : '📋 Copy', action: copy },
            { label: '⬇ .sql', action: download },
            { label: '🔄 New', action: onReset },
          ].map(({ label, action }) => (
            <button key={label} onClick={action} className="px-2.5 py-1 rounded-lg text-xs transition-colors" style={{background: th.bgHover, color: th.text3}}
              onMouseEnter={e => { e.currentTarget.style.background = th.border; e.currentTarget.style.color = th.text1; }}
              onMouseLeave={e => { e.currentTarget.style.background = th.bgHover; e.currentTarget.style.color = th.text3; }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <ValidationBar attempts={attempts} valid={valid} validatedBy={validatedBy} issues={issues} th={th}/>
      <div className="overflow-auto" style={{maxHeight:'480px', background: th.bgDeep}}>
        <pre className="p-5 text-xs leading-relaxed whitespace-pre"
          style={{fontFamily:'JetBrains Mono, Consolas, Monaco, monospace', minWidth:'max-content', color: th.codeText}}
          dangerouslySetInnerHTML={{__html: highlighted}}/>
      </div>
      <div style={{borderTop: `1px solid ${th.borderFaint}`, background: th.bgCard, padding:'12px 16px'}}>
        {etapa === 'sent' ? (
          <p className="text-xs" style={{color: th.text3}}>Feedback recorded. Thank you!</p>
        ) : etapa === 'rejected' ? (
          <div className="space-y-2">
            <p className="text-xs font-semibold" style={{color:'#f87171'}}>What was wrong?</p>
            <textarea rows={3} placeholder="Describe the issue: wrong column, incorrect logic, missing filter..." value={motivo} onChange={e => setMotivo(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs resize-none focus:outline-none" style={{background: th.bgDeep, border:'1px solid #f87171', color: th.text2}}/>
            <div className="flex gap-2">
              <button onClick={() => submitFeedback('rejected')} disabled={!motivo.trim()} className="px-4 py-1.5 rounded-lg text-xs font-semibold"
                style={{ background: motivo.trim() ? '#f87171' : th.bgHover, color: motivo.trim() ? '#fff' : th.text4, cursor: motivo.trim() ? 'pointer' : 'not-allowed' }}>
                Submit rejection
              </button>
              <button onClick={() => setEtapa('idle')} className="px-4 py-1.5 rounded-lg text-xs" style={{color: th.text4, background: th.bgMid}}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs" style={{color: th.text4}}>Did this query meet your need?</span>
            <button onClick={() => submitFeedback('approved')} className="px-4 py-1.5 rounded-lg text-xs font-semibold"
              style={{background:'rgba(74,222,128,0.15)', color:'#4ade80', border:'1px solid rgba(74,222,128,0.35)'}}>✓ Approved</button>
            <button onClick={() => setEtapa('rejected')} className="px-4 py-1.5 rounded-lg text-xs font-semibold"
              style={{background:'rgba(248,113,113,0.12)', color:'#f87171', border:'1px solid rgba(248,113,113,0.3)'}}>✗ Rejected</button>
          </div>
        )}
      </div>
    </div>
  );
}

function HistoryPanel({ history, onSelect, onClose, onClear, th }) {
  return (
    <>
      <div className="fixed inset-0 z-40" style={{background:'rgba(0,0,0,0.5)'}} onClick={onClose}/>
      <div className="fixed right-0 inset-y-0 z-50 w-80 flex flex-col shadow-2xl" style={{background: th.bgDeep, borderLeft: `1px solid ${th.border}`}}>
        <div className="flex items-center justify-between px-4 py-3" style={{borderBottom: `1px solid ${th.border}`}}>
          <span className="text-sm font-bold" style={{color: th.text1}}>History ({history.length}/20)</span>
          <div className="flex items-center gap-3">
            {history.length > 0 && (
              <button onClick={onClear} className="text-xs transition-colors" style={{color: th.text4}}
                onMouseEnter={e => e.currentTarget.style.color='#ef4444'} onMouseLeave={e => e.currentTarget.style.color = th.text4}>Clear</button>
            )}
            <button onClick={onClose} className="text-xl leading-none" style={{color: th.text4}}
              onMouseEnter={e => e.currentTarget.style.color = th.text1} onMouseLeave={e => e.currentTarget.style.color = th.text4}>×</button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {history.length === 0
            ? <p className="text-xs text-center mt-10 px-6" style={{color: th.border}}>No queries generated yet.</p>
            : history.map((item, i) => (
                <button key={i} onClick={() => { onSelect(item); onClose(); }} className="w-full text-left px-4 py-3 transition-colors" style={{borderBottom: `1px solid ${th.bgCard}`}}
                  onMouseEnter={e => e.currentTarget.style.background = th.bgMid} onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                  <div className="text-xs truncate mb-1.5" style={{color: th.text3}}>{item.input}</div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs px-1.5 py-0.5 rounded" style={item.visao === 'production' ? {background: th.prodBadgeBg, color: th.prodBadgeTx} : {background: th.cohortBadgeBg, color: th.cohortBadgeTx}}>
                      {item.visao === 'production' ? 'Production' : 'Cohort'}
                    </span>
                  </div>
                </button>
              ))
          }
        </div>
      </div>
    </>
  );
}

function D0StepChips({ selected, onChange, th }) {
  const toggle = id => onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold" style={{color: th.text2}}>Step where the customer stopped</span>
        <div className="flex gap-3">
          <button onClick={() => onChange(D0_STEPS.map(s => s.id))} className="text-xs" style={{color: th.accent}}>All</button>
          <button onClick={() => onChange([])} className="text-xs" style={{color: th.text4}}>Clear</button>
        </div>
      </div>
      <p className="text-xs mb-2" style={{color: th.text4}}>Select one or more steps. Returns customers who reached that step but did not advance.</p>
      <div className="flex flex-wrap gap-1.5">
        {D0_STEPS.map((step, i) => (
          <button key={step.id} onClick={() => toggle(step.id)} className="px-2 py-1 text-xs rounded-full border transition-colors flex items-center gap-1"
            style={{ borderColor: selected.includes(step.id) ? th.accent : th.border, background: selected.includes(step.id) ? `${th.accent}1f` : th.bgDeep, color: selected.includes(step.id) ? th.accent : th.text3 }}>
            <span style={{color: th.text4, fontSize:10}}>{i+1}.</span>{step.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function D0FieldSelector({ selected, onChange, th }) {
  const toggle = col => onChange(selected.includes(col) ? selected.filter(c => c !== col) : [...selected, col]);
  const [open, setOpen] = useState({'CRM / Communication': true, 'Tech / Product': true});
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold" style={{color: th.text2}}>
          Output fields {selected.length > 0 && <span style={{color: th.accent}}>({selected.length} sel.)</span>}
        </span>
        <div className="flex gap-3">
          <button onClick={() => onChange(D0_FIELD_GROUPS.flatMap(g => g.cols.map(c => c.value)))} className="text-xs" style={{color: th.accent}}>All</button>
          <button onClick={() => onChange([])} className="text-xs" style={{color: th.text4}}>Clear</button>
        </div>
      </div>
      <div className="rounded-lg overflow-hidden" style={{border: `1px solid ${th.borderFaint}`}}>
        {D0_FIELD_GROUPS.map(g => (
          <div key={g.label}>
            <button onClick={() => setOpen(p => ({...p, [g.label]: !p[g.label]}))} className="w-full flex justify-between items-center px-3 py-2 text-xs" style={{background: th.bgMid, color: th.text3}}>
              <div className="flex items-center gap-2"><span style={{fontWeight:600}}>{g.label}</span><span style={{color: th.text4, fontSize:10}}>{g.tip}</span></div>
              <span style={{color: th.border}}>{open[g.label] ? '▼' : '▶'}</span>
            </button>
            {open[g.label] && (
              <div className="px-2 py-1.5 flex flex-wrap gap-x-4 gap-y-0.5" style={{background: th.bgDeep}}>
                {g.cols.map(col => (
                  <label key={col.value} className="flex items-center gap-1.5 px-1 py-0.5 cursor-pointer" style={{color: th.text3}}
                    onMouseEnter={e => e.currentTarget.style.color = th.text1} onMouseLeave={e => e.currentTarget.style.color = th.text3}>
                    <input type="checkbox" checked={selected.includes(col.value)} onChange={() => toggle(col.value)} className="accent-blue-500"/>
                    <span className="text-xs">{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function D0Mode({ config, setConfig, onGenerate, loading, th }) {
  const upd = (k, v) => setConfig(p => ({...p, [k]: v}));
  const inputStyle = { background: th.bgDeep, border: `1px solid ${th.border}`, color: th.text2 };
  return (
    <div className="space-y-5">
      <div className="rounded-xl px-4 py-3 flex gap-3" style={{background: `${th.accent}12`, border: `1px solid ${th.accent}30`}}>
        <span style={{color: th.accent, fontSize:18}}>📡</span>
        <div>
          <div className="text-xs font-semibold mb-0.5" style={{color: th.accent}}>D0 Operational View — Order Event Stream</div>
          <div className="text-xs leading-relaxed" style={{color: th.text3}}>
            Identifies customers active <strong style={{color:th.text2}}>today</strong> who stopped at a given step.
            Generates a complete script with temp tables ready to export <strong style={{color:th.text2}}>external_id</strong> (CRM)
            and <strong style={{color:th.text2}}>order_application_id / platform_id</strong> (Tech).
          </div>
        </div>
      </div>
      <div className="p-4 rounded-xl" style={{background: th.bgDeep, border: `1px solid ${th.borderFaint}`}}>
        <D0StepChips selected={config.etapas} onChange={v => upd('etapas', v)} th={th}/>
      </div>
      <div><D0FieldSelector selected={config.campos} onChange={v => upd('campos', v)} th={th}/></div>
      <div>
        <label className="text-xs block mb-1" style={{color: th.text3}}>Additional filters (optional)</label>
        <input type="text" value={config.filtrosExtras} onChange={e => upd('filtrosExtras', e.target.value)}
          placeholder="e.g. channel = 'web'  |  event_date::date = current_date"
          className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none" style={inputStyle}
          onFocus={e => e.target.style.borderColor = th.accent} onBlur={e => e.target.style.borderColor = th.border}/>
      </div>
      <button onClick={onGenerate} disabled={loading} className="w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all"
        style={{ background: loading ? th.bgHover : th.accent, color: loading ? th.text4 : '#fff', cursor: loading ? 'not-allowed' : 'pointer' }}>
        {loading ? <><Spinner/> Generating D0 script...</> : 'Generate D0 Script →'}
      </button>
    </div>
  );
}

// ─── MAIN APP ──────────────────────────────────────────────────────────────

function App() {
  const [isDark, setIsDark] = useState(true);
  const th = isDark ? DARK : LIGHT;

  const [mode, setMode] = useState('natural');
  const [visao, setVisao] = useState('cohort');
  const [tabela, setTabela] = useState('orders_funnel');
  const [dialeto, setDialeto] = useState('redshift');
  const [text, setText] = useState('');
  const [form, setForm] = useState({ tabela:'orders_funnel', visao:'cohort', tipoAnalise:'volume', etapas:[], colunas:[], filtros:'', groupBy:'', orderBy:'', limite:'', dialeto:'redshift', extras:'' });
  const [d0Config, setD0Config] = useState({ etapas: [], campos: [], filtrosExtras: '' });
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [showHist, setShowHist] = useState(false);

  const addHistory = (input, sql, v) => setHistory(p => [{ input: input.slice(0, 90), sql, visao: v, ts: new Date() }, ...p.slice(0, 19)]);

  // Calls the backend proxy: the proxy attaches the system prompt, injects
  // few-shots and forwards to the configured LLM provider. No key in the browser.
  const generate = async (rawPrompt, v, d, mode) => {
    setLoading(true); setError(null); setResult(null);
    const t0 = Date.now();
    try {
      const data = await callProxy('/api/generate', { mode, message: rawPrompt, view: v, dialect: d });
      const dur = ((Date.now() - t0) / 1000).toFixed(1);
      setResult({
        sql: data.sql, visao: v, dialeto: d, duration: dur, prompt: rawPrompt, mode,
        attempts: data.attempts, valid: data.valid, validatedBy: data.validatedBy, issues: data.issues || [],
      });
      addHistory(rawPrompt, data.sql, v);
    } catch (err) {
      setError(err.message || 'Unknown error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleNatural = () => { if (!text.trim()) return; generate(buildNaturalPrompt(text, visao, tabela, dialeto), visao, dialeto, 'natural'); };
  const handlePreset  = () => generate(buildPresetPrompt(form), form.visao, form.dialeto, 'preset');
  const handleD0      = () => generate(buildD0Prompt(d0Config), 'd0', 'redshift', 'd0');
  const handleFeedback = (payload) => { callProxy('/api/feedback', payload).catch(() => {}); };
  const handleTemplate = tpl => { setMode('natural'); setText(tpl.prompt); setVisao(tpl.visao); };

  const css = `
    .sq-kw{color:${th.sqKw};font-weight:600}
    .sq-fn{color:${th.sqFn}}
    .sq-st{color:${th.sqSt}}
    .sq-nm{color:${th.sqNm}}
    .sq-cm{color:${th.sqCm};font-style:italic}
    *::-webkit-scrollbar{width:5px;height:5px}
    *::-webkit-scrollbar-track{background:${th.bgDeep}}
    *::-webkit-scrollbar-thumb{background:${th.border};border-radius:99px}
  `;

  return (
    <div style={{ minHeight:'100vh', background: th.bg, fontFamily:'Inter,system-ui,sans-serif' }}>
      <style>{css}</style>
      <header style={{ borderBottom: `1px solid ${th.bgMid}`, padding:'12px 24px' }}>
        <div style={{ maxWidth:960, margin:'0 auto', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <div style={{ width:32, height:32, background: th.accent, borderRadius:8, display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'bold', color:'#fff', fontSize:14 }}>≡</div>
            <div>
              <div style={{ fontWeight:700, fontSize:14, color: th.text1, lineHeight:1.2 }}>SQL Query Generator</div>
              <div style={{ fontSize:11, color: th.text4 }}>Order Funnel · Natural Language → SQL</div>
            </div>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <button onClick={() => setIsDark(d => !d)} style={{ display:'flex', alignItems:'center', gap:6, padding:'6px 12px', background: th.bgMid, border: `1px solid ${th.border}`, borderRadius:8, color: th.text3, fontSize:12, cursor:'pointer' }}
              title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}>
              {isDark ? '☀ Light' : '🌙 Dark'}
            </button>
            <button onClick={() => setShowHist(true)} style={{ display:'flex', alignItems:'center', gap:8, padding:'6px 12px', background: th.bgMid, border: `1px solid ${th.border}`, borderRadius:8, color: th.text3, fontSize:12, cursor:'pointer' }}>
              <span>History</span>
              {history.length > 0 && (
                <span style={{ background: th.accent, color:'#fff', borderRadius:'99px', minWidth:18, height:18, display:'flex', alignItems:'center', justifyContent:'center', fontSize:10, fontWeight:700 }}>{Math.min(history.length, 20)}</span>
              )}
            </button>
          </div>
        </div>
      </header>
      <main style={{ maxWidth:960, margin:'0 auto', padding:'24px 24px 48px' }}>
        <div style={{ display:'inline-flex', gap:4, padding:4, background: th.bgMid, borderRadius:12, border: `1px solid ${th.border}`, marginBottom:20 }}>
          {[
            { id:'natural', label:'✏️ Natural Language' },
            { id:'preset',  label:'⚙️ Preset' },
            { id:'d0',      label:'📡 D0 Operational' },
          ].map(m => (
            <button key={m.id} onClick={() => { setMode(m.id); setResult(null); setError(null); }} style={{
                padding:'7px 16px', borderRadius:9, fontSize:13, fontWeight:500, border:'none', cursor:'pointer', transition:'all .15s',
                background: mode === m.id ? (m.id === 'd0' ? `${th.accent}22` : th.bgHover) : 'transparent',
                color:      mode === m.id ? (m.id === 'd0' ? th.accent : th.text1) : th.text4,
                outline:    mode === m.id && m.id === 'd0' ? `1px solid ${th.accent}44` : 'none',
              }}>{m.label}</button>
          ))}
        </div>
        <div style={{ background: th.bgCard, border: `1px solid ${th.border}`, borderRadius:20, padding:20 }}>
          {mode === 'natural' && (
            <NaturalMode text={text} setText={setText} visao={visao} setVisao={setVisao} tabela={tabela} setTabela={setTabela}
              dialeto={dialeto} setDialeto={setDialeto} onGenerate={handleNatural} loading={loading} onTemplate={handleTemplate} th={th}/>
          )}
          {mode === 'preset' && (<PresetMode form={form} setForm={setForm} onGenerate={handlePreset} loading={loading} th={th}/>)}
          {mode === 'd0' && (<D0Mode config={d0Config} setConfig={setD0Config} onGenerate={handleD0} loading={loading} th={th}/>)}
          {error && (
            <div style={{ marginTop:16, padding:'12px 16px', background: th.errBg, border: `1px solid ${th.errBorder}`, borderRadius:12, display:'flex', gap:10 }}>
              <span style={{color: th.errText}}>⚠</span>
              <div>
                <div style={{fontSize:12, fontWeight:600, color: th.errText}}>Could not generate SQL</div>
                <div style={{fontSize:11, color: th.errSub, marginTop:2}}>{error}</div>
              </div>
            </div>
          )}
          {result && <SQLOutput result={result} onReset={() => { setResult(null); setError(null); }} onFeedback={handleFeedback} th={th}/>}
        </div>
        <p style={{ fontSize:11, color: th.text4, textAlign:'center', marginTop:16 }}>
          Docs: <a href="../docs/architecture.md" style={{color: th.text3, textDecoration:'underline'}}>architecture</a>
          {' · '}
          <a href="../docs/data-dictionary.md" style={{color: th.text3, textDecoration:'underline'}}>data dictionary</a>
        </p>
      </main>
      {showHist && (
        <HistoryPanel history={history}
          onSelect={item => setResult({ sql: item.sql, visao: item.visao, dialeto: 'redshift', duration: '—' })}
          onClose={() => setShowHist(false)} onClear={() => setHistory([])} th={th}/>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
