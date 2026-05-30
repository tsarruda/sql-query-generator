# Data Dictionary — `orders_funnel`

> Canonical schema for the example domain: a **fictional marketplace** that
> offers an installment ("Buy Now, Pay Later") checkout. Every name here is a
> generic example. This dictionary is the human-readable companion to the
> machine-readable schema in [`../prompts/system-prompt.md`](../prompts/system-prompt.md).

---

## 1. Overview

`orders_funnel` is the final, unified layer of the order-conversion funnel. It is
built with a `UNION ALL` of `orders_funnel_web` (web channel) and
`orders_funnel_app` (app channel), enriched with analytical columns computed via
CTEs.

| Attribute | Value |
|---|---|
| **Grain** | 1 row per `order_id` (a checkout simulation/request) |
| **Refresh** | Daily, scheduled in the BI tool |
| **Engine** | Amazon Redshift |
| **Channels** | `web`, `app` |

### Table architecture

```
orders_funnel = UNION ALL ( orders_funnel_web , orders_funnel_app )

orders_funnel_web = UNION ALL ( orders_funnel_web_historical , orders_funnel_web_recent )
orders_funnel_app = UNION ALL ( orders_funnel_app_historical , orders_funnel_app_recent )
```

`_recent` holds orders created on/after `2024-01-01`; `_historical` holds the
rest. The split keeps the hot partition small while preserving full history.

---

## 2. Columns

> Each column lists a description and **natural-language keywords** — the terms
> an analyst might type that should map to this column. The generator uses the
> same mapping (see the system prompt).

### 2.1 Identification

| Column | Description | Keywords |
|--------|-------------|----------|
| `order_id` | Unique id of the checkout request. | order, request, checkout, purchase, primary key, unique id |
| `session_id` | Session/platform id tied to the order request. | session, platform id, request session |
| `request_validity` | Expiry date of the checkout request. | validity, expiry, deadline, request expiration |
| `platform_id` | Platform id of the order application. | platform id, application id |
| `order_number` | Order / invoice number. | order number, invoice, reference number |
| `order_application_id` | Order application id (operational/event-stream id). | application id, order application |
| `channel` | `'web'` or `'app'`. | channel, web, app, mobile, desktop, website |
| `order_type` | Raw order type: `FIRST_ORDER`, `REPEAT`, `REPEAT_MIGRATION`, `UPGRADE`, `RETURN`. | order type, first order, repeat, upgrade, return |
| `order_type_detail` | `FIRST ORDER` / `REPEAT` / `REPEAT MIGRATION` / `UPGRADE` / `RETURNED`. | order type detail, refined type |
| `order_type_detail_2` | Same as above plus `TOTAL REPEAT`. | repeat, total repeat, returning |
| `customer_order_seq` | Sequence number of this order for the customer. | nth order, order sequence, customer order number |
| `completed_order_seq` | Sequence number among the customer's completed orders. | nth completed, completed sequence |
| `total_completed_orders` | Total completed orders for the customer. | total orders, lifetime orders |

### 2.2 Funnel Result (screening, risk, final approval)

| Column | Description | Keywords |
|--------|-------------|----------|
| `passed_fraud_screening` | Boolean — passed the rules-based pre-check. | screening, pre-check, eligibility, passed filter |
| `screening_reason` | Reason for the screening result (e.g. `Rejected - customer or merchant not eligible`). | screening reason, why rejected, screening result |
| `screening_reason_detail` | Detail of the screening reason. | screening detail, sub-reason |
| `risk_result` | Risk/credit decision: `APPROVED` / `REJECTED`. | risk result, approved, rejected, credit decision |
| `risk_rejection_reason` | Reason for risk rejection. | risk rejection reason, why declined |
| `final_policy_full_data` | Final approval policy on full data: `APPROVED` / `REJECTED`. | final policy, full data policy |
| `final_policy_min_data` | Final approval policy on minimum data. | min data policy |
| `final_approval_result` | Combined final approval result. | final approval, final decision |
| `approval_rejection_reason` | Reason for final approval rejection. | approval rejection, final decline reason |
| `customer_tier` | Risk grade: `1-A`, `2-B`, `3-C`, `4-D`, `5-E`. | tier, grade, risk level, rating |
| `approval_flow` | `Auto - Business Hours` / `Auto - Off Hours` / `Manual Review - Not eligible for auto approval`. | auto approval, manual review, business hours |
| `ab_test_id` | A/B test id applied to the policy. | ab test, experiment id |
| `ab_test_group` | A/B test group/variant. | variant, test group |
| `strategy_type` | Decision-strategy label. | strategy, decision strategy |
| `blocklist_flag` | Whether the customer is on a blocklist. | blocklist, blacklist, legacy block |

### 2.3 Offer & Order

| Column | Description | Keywords |
|--------|-------------|----------|
| `offer_validity` | Offer expiry date. | offer validity, offer expiry |
| `requested_installments` | Installments requested at checkout. | requested term, installments asked |
| `offered_installments` | Installments in the offer. | offered term, approved installments |
| `installment_amount` | Installment value. | installment, monthly payment, PMT |
| `requested_amount` | Net amount requested at checkout. | requested value, how much asked |
| `offered_amount` | Net amount in the offer. | offered value, released amount |
| `order_amount` | Net order value. For `UPGRADE` it subtracts the open balance. | net value, ticket, order value, GMV |
| `order_amount_gross` | Gross order value (no balance subtraction). | gross value, full value |
| `tax_value` | Transaction tax. | tax, transaction tax |
| `monthly_interest_rate` | Monthly interest rate (%). | monthly rate, interest, spread |
| `annual_interest_rate` | Annual interest rate (%). | annual rate, yearly interest |
| `monthly_cet` / `annual_cet` | Total effective cost (monthly/annual). May be NULL when not mapped. | CET, total effective cost |

### 2.4 Protection plan (extended-warranty add-on)

| Column | Description | Keywords |
|--------|-------------|----------|
| `protection_type` | Always `EXTENDED_WARRANTY`. | protection, warranty, add-on |
| `protection_rate` | Monthly protection rate (decimal). | protection rate |
| `has_protection` | `'true'` / `'false'` — **STRING, not boolean**. | bought protection, has warranty, attach |
| `protection_premium` | Total premium. Always `CAST AS DECIMAL(18,2)`. | premium, protection value |

### 2.5 Customer

| Column | Description | Keywords |
|--------|-------------|----------|
| `customer_id` | Customer identifier (a generic id — **no PII**). | customer, customer id, who |
| `customer_name` | Customer display name (example/synthetic only). | name |
| `age` | Age at order date. | age, age band, years old |
| `gender` | Gender. | gender, sex |
| `account_age_months` | Account tenure in months. | tenure, account age, seniority |
| `city` / `state` | Location. | city, state, region, UF |
| `credit_score` | Generic credit score. | score, credit score |
| `negative_records_count` | Count of negative/restriction records. | negative records, restrictions, delinquency marks |
| `occupation_code` | Occupation code. | occupation, job, role |
| `base_credit_limit` | Base credit limit from the data provider. | base limit |
| `nationality` | Nationality. | nationality |
| `birthdate` | Birth date. | birthday, date of birth |
| `signup_date` | Account creation date. | signup, account creation |

### 2.6 Financial — derived limits

| Column | Description | Keywords |
|--------|-------------|----------|
| `credit_limit` | Available spending limit. Example rule: `estimated_income * 0.30`. | spending limit, credit limit, available budget |
| `estimated_income` | Estimated income: `credit_limit / 0.30`. | income, salary, earnings |
| `max_credit_limit` | Max credit limit accumulated up to the date. | max limit, highest limit |
| `active_installments_sum` | Sum of installment amounts of active plans up to the date. | commitment, accumulated installments |

### 2.7 Merchant / Category

| Column | Description | Keywords |
|--------|-------------|----------|
| `merchant_id` | Merchant registration id. | merchant id, store registration |
| `merchant_name` | Merchant name. | merchant, store, seller name |
| `merchant_legal_name` / `merchant_trade_name` | Legal / trade name. | legal name, trade name |
| `merchant_size` | `MICRO` / `SMALL` / `MEDIUM` / `LARGE`. | merchant size, micro, small, medium, large |
| `merchant_risk` | Merchant risk/quality label. | merchant risk, seller quality |
| `category_description` | Category description. | category, industry, vertical, sector |
| `primary_category_code` | Primary category code. | category code |
| `category_section` | Section (high level). | section, macro-sector |
| `category_division` | Division. | division |
| `category_group` | Group. | category group |
| `category_class` | Class (detail level). | category class |

### 2.8 Seller program (B2B / partner)

| Column | Description | Keywords |
|--------|-------------|----------|
| `seller_group_id` / `seller_group_name` | Seller group / holding. | seller group, holding, conglomerate |
| `seller_size_segment` | Catalog/GMV tier (clustered). | catalog size, store size, segment |
| `enabled_features` | Features enabled for the seller. | enabled features |
| `onboarding_flow` | Seller onboarding flow. | onboarding flow |
| `account_manager` | Account manager. | account manager, AM |
| `team_lead` | Relationship lead. | team lead, lead |
| `segment_tier` | `Premium Segment` / `Open Market`. | premium, open market, segment tier |
| `vip_list` | VIP-list flag. | VIP, VIP list |
| `"Lead Source"` | CRM lead source (note: column has a space → double quotes). | lead source |
| `"Returning Base"` | Returning-customer base flag (column has a space). | returning base |

### 2.9 Traffic / Marketing

| Column | Description | Keywords |
|--------|-------------|----------|
| `traffic_source` | `web`: `WEB`; `app`: `CRM` / `SALES` / `PARTNERS` / `APP` / `MARKETING` / `AUTO CAMPAIGNS` / `OTHERS`. | traffic source, CRM, partners, marketing |
| `contact_medium` | whatsapp / email / push / SMS. | contact medium, channel of contact |
| `campaign` | Campaign name. | campaign |
| `crm_track` | CRM track: `REPEAT` / `SELLERS` / `RETURNING` / `TRANSACTIONAL`. | crm track, communication front |
| `utm_source` / `utm_medium` / `utm_campaign` | UTM parameters. | UTM source/medium/campaign |
| `lead_form_type` | Lead form type. | form type, how signed up |

### 2.10 Channel classification

| Column | Description | Keywords |
|--------|-------------|----------|
| `channel_classification` | `WEB ONLY` / `APP ONLY` / `MIGRATED WEB TO APP` / `MIGRATED APP TO WEB`. | web only, app only, migrated |
| `channel_classification_completed` | Same plus `NOT COMPLETED`. | classification at completion |
| `flow` | `Funnel` / `Migration` / `Transfer with consent`. | flow, migration, transfer |
| `first_order` | First-order flag for the customer. | first order flag |
| `order_seq` | Order sequence (generic). | order sequence |
| `last_web_order_date` | Last web-channel order date. | last web order |
| `first_app_order_date` | First app-channel order date. | first app order |
| `partner_lead_time` | `DATEDIFF(day, last_web_order_date, first_app_order_date)`. | partner lead time, web to app time |

### 2.11 Portfolio / Post-order

| Column | Description | Keywords |
|--------|-------------|----------|
| `registered_not_completed` | `1`: order confirmed/registered but never completed. | registered not completed |
| `cancelled` | `1`: order cancelled. | cancellation, cancelled |
| `outstanding_at_cancellation` | Open balance at cancellation. Always `CAST AS DECIMAL(18,2)`. | outstanding, balance owed |
| `delinquency_bucket` | `Current` / `1-30` / `31-60` / `90+` / `WO`. | delinquency, aging, late payment |
| `fulfillment_status` | Fulfillment success status. | fulfillment status |
| `fulfillment_error` / `fulfillment_error_date` | Fulfillment error description / date. | fulfillment error |
| `has_active_plan` | `1`/`0`: customer has an active installment plan. | active plan |
| `churn` | Churn / attrition flag. | churn, attrition |

### 2.12 Expiration / Progress

| Column | Description | Keywords |
|--------|-------------|----------|
| `offer_expiration_status` | `Expires in X days` / `Offer Expired`. | expired offer, about to expire |
| `last_step_before_expiration` | Last step reached before expiry. | last step before expiration |
| `steps_completed` | Count of steps completed. | steps completed |
| `last_step_completed` | Last step actually completed. | last step completed |

### 2.13 Funnel dates (sequence)

```
order_date → screening_date → risk_assessment_date / risk_assessment_finished_date →
offer_date → offer_accepted_date → email_verification_date (only ≥ 2024-09-01) →
phone_verification_date → id_upload_date (only ≥ 2024-09-01) → id_document_date →
identity_check_date → personal_data_date → address_date →
final_approval_date / final_approval_analyses_date → payment_method_date →
order_issued_date → order_confirmed_date → fulfillment_date → completed_date
```

Other dates: `register_date`, `offer_validity`, `request_validity`,
`completed_date_adjusted`, `risk_approved_date`, `final_approval_date_approved`.

> **Not native columns:** `step` and `event_date` exist **only** in the
> production-view unpivot output (see
> [`../examples/generated-sql/orders_funnel_production_view.sql`](../examples/generated-sql/orders_funnel_production_view.sql)).

---

## 3. Clusters (exact bands)

Bucketing rules used across the dashboards and reused by the generator. See the
[system prompt](../prompts/system-prompt.md) for the full `CASE` expressions.

| Cluster | Source column | Bands |
|---------|---------------|-------|
| `cluster_age` | `age` | -18 / 18–25 / 26–35 / 36–45 / 46–60 / 60+ |
| `cluster_income` | `estimated_income` | 0–1.5k / 1.5k–3k / 3k–4.5k / 4.5k–6k / 6k–7.5k / 7.5k+ |
| `cluster_credit_limit` | `credit_limit` | 0–50 / 50–300 / 300–600 / 600–800 / 800–1000 / 1000–2000 / 2000+ |
| `cluster_installments` | `requested_installments` | 0–12 / 13–24 / 25–36 / 37–48 / 49–60 / 60+ |
| `cluster_ticket` | `requested_amount` | 0–1k / 1k–5k / 5k–10k / 10k–20k / 20k–30k / 30k+ |
| `cluster_interest_rate` | `monthly_interest_rate` | <2% / 2–3% / 3–4% / 4–5% / >5% |
| `cluster_tenure` | `account_age_months` | 0–3 / 3–6 / 7–12 / 13–36 / 37–60 / 60+ months |

---

## 4. Cohort vs Production view

| | **Cohort** (default) | **Production** |
|---|---|---|
| Reference date | `order_date` for every step | each step's real date |
| Grain | 1 row per `order_id` | 1 row per `order_id` × step |
| Question | "Of the orders created on day X, how many converted?" | "On day X, how many passed step Y?" |
| Build | direct query on the base table | `CTE + UNION ALL` unpivot |

See [`calculated-fields.md`](calculated-fields.md) for the metric catalog and
[`../examples`](../examples) for runnable SQL.
