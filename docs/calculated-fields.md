# Calculated Fields — Order Funnel Dashboard

> This catalog documents every BI calculated field / metric exposed by the order
> funnel dashboard. Definitions use SQL-style pseudo-code that maps 1-to-1 to the
> columns in `orders_funnel` (see [`data-dictionary.md`](data-dictionary.md) and
> [`../prompts/system-prompt.md`](../prompts/system-prompt.md)).
>
> Two view modes drive most metrics:
> - **Cohort view** — reference date is always `order_date`; 1 row per `order_id`.
> - **Production view** — each step uses its own real date (`event_date`);
>   produced by the `UNION ALL` unpivot template in the system prompt.

---

## 1. Volume metrics (#)

All volume metrics support two toggle dimensions:

- **Unit** — `Count` (raw count) vs `Order value` (SUM of `order_amount`)
- **Grain** — `Order` (COUNT `order_id`) vs `Customer` (COUNT DISTINCT `customer_id`)

Generic BI pseudo-code pattern used by every step metric:

```
# <Step Name> =
  ifelse(
    ${unit} = 'Count',
      ifelse(
        ${grain} = 'Order',
          countIf(order_id,  <step_condition>),
          countDistinctIf(customer_id, <step_condition>)
      ),
      sumIf(order_amount, <step_condition>)
  )
```

The `<step_condition>` for each step is defined below.

---

### # Orders Created

```sql
-- Cohort / base table
COUNT(order_id) WHERE order_date IS NOT NULL

-- Production view (step = 'Order Created')
COUNT(order_id) WHERE step = 'Order Created' AND event_date::date BETWEEN :start AND :end
```

Grain variants:
- **Order**: `COUNT(order_id)`
- **Customer**: `COUNT(DISTINCT customer_id)`
- **Order value**: `SUM(order_amount)` — note: `order_amount` may be NULL at this step.

---

### # Passed Screening

```sql
COUNT(order_id) WHERE screening_date IS NOT NULL AND passed_fraud_screening = true
```

Production step label: `'Fraud Screening'`

---

### # Risk Approved

```sql
COUNT(order_id) WHERE risk_assessment_date IS NOT NULL AND risk_result = 'APPROVED'
```

Production step label: `'Risk Assessment'`

---

### # Offers Sent

```sql
COUNT(order_id) WHERE offer_date IS NOT NULL
```

Production step label: `'Offer Sent'`

---

### # Offers Accepted

```sql
COUNT(order_id) WHERE offer_accepted_date IS NOT NULL
```

Production step label: `'Offer Accepted'`

---

### # Email Verified

```sql
-- Only valid for orders created >= 2024-09-01
COUNT(order_id) WHERE email_verification_date IS NOT NULL
```

Production step label: `'Email Verification'`

---

### # Phone Verified

```sql
COUNT(order_id) WHERE phone_verification_date IS NOT NULL
```

Production step label: `'Phone Verification'`

---

### # ID Document

```sql
-- id_upload_date only exists for orders created >= 2024-09-01
COUNT(order_id) WHERE id_document_date IS NOT NULL
```

Production step label: `'ID Document Check'`

---

### # Identity Verified

```sql
COUNT(order_id) WHERE identity_check_date IS NOT NULL
```

Production step label: `'Identity Verification'`

---

### # Personal Data

```sql
COUNT(order_id) WHERE personal_data_date IS NOT NULL
```

Production step label: `'Personal Data'`

---

### # Address

```sql
COUNT(order_id) WHERE address_date IS NOT NULL
```

Production step label: `'Address'`

---

### # Final Approved

```sql
COUNT(order_id) WHERE final_approval_date IS NOT NULL AND final_policy_full_data = 'APPROVED'
```

Production step label: `'Final Approval'`

---

### # Payment Method Verified

```sql
COUNT(order_id) WHERE payment_method_date IS NOT NULL
```

Production step label: `'Payment Method Verified'`

---

### # Orders Issued

```sql
COUNT(order_id) WHERE order_issued_date IS NOT NULL
```

Production step label: `'Order Issued'`

---

### # Orders Confirmed

```sql
COUNT(order_id) WHERE order_confirmed_date IS NOT NULL
```

Production step label: `'Order Confirmed'`

---

### # Fulfilled

```sql
COUNT(order_id) WHERE fulfillment_date IS NOT NULL
```

Production step label: `'Fulfillment Registered'`

---

### # Completed

```sql
COUNT(order_id) WHERE completed_date IS NOT NULL
```

Production step label: `'Order Completed'`

---

### # Completed with Protection

```sql
COUNT(order_id) WHERE completed_date IS NOT NULL AND has_protection = 'true'
```

Note: `has_protection` is a STRING — compare with `'true'`, not the boolean `true`.

---

### # Merchants with Completed Order

```sql
COUNT(DISTINCT merchant_id) WHERE completed_date IS NOT NULL
```

---

## 2. Conversion metrics (%)

All rates use safe division: `NULLIF(denominator, 0)`.

| Metric | Numerator | Denominator | Notes |
|--------|-----------|-------------|-------|
| % Passed Screening | # Passed Screening | # Orders Created | First gatekeeping step |
| % Risk Approved | # Risk Approved | # Passed Screening | Risk/credit policy result |
| % Offer Sent (of risk approved) | # Offers Sent | # Risk Approved | Offer generation rate |
| % Offer Accepted | # Offers Accepted | # Offers Sent | Customer acceptance rate |
| % Email Verified | # Email Verified | # Offers Accepted | Applies from 2024-09-01 |
| % Phone Verified | # Phone Verified | # Offers Accepted | Verification funnel start |
| % ID Document | # ID Document | # Phone Verified | Document upload completion |
| % Identity Verified | # Identity Verified | # ID Document | Liveness/selfie check |
| % Personal Data | # Personal Data | # Identity Verified | Profile data step |
| % Address | # Address | # Personal Data | Address confirmation |
| % Final Approved | # Final Approved | # Address | Final policy clearance |
| % Payment Method Verified | # Payment Method Verified | # Final Approved | Bank/card data confirmed |
| % Orders Issued | # Orders Issued | # Payment Method Verified | Order formally issued |
| % Orders Confirmed | # Orders Confirmed | # Orders Issued | Merchant confirmation |
| % Fulfilled | # Fulfilled | # Orders Confirmed | Fulfillment registered |
| % Completed | # Completed | # Fulfilled | Final completion step |
| % Completed E2E | # Completed | # Orders Created | End-to-end funnel conversion |
| % Completed with Protection | # Completed with Protection | # Completed | Protection attach rate at completion |
| % Protection Attach (offer) | COUNT CASE WHEN has_protection='true' AND offer_date IS NOT NULL | COUNT CASE WHEN offer_date IS NOT NULL | Attach rate among customers with an offer |
| % Screening-to-Completion | # Completed | # Passed Screening | Post-screening E2E rate |
| % Offer-to-Completion | # Completed | # Offers Sent | Post-offer E2E rate |
| % Acceptance-to-Completion | # Completed | # Offers Accepted | Completion rate after acceptance |

SQL template for any step-to-step rate:

```sql
SUM(CASE WHEN <numerator_condition> THEN 1 ELSE 0 END)::FLOAT
  / NULLIF(SUM(CASE WHEN <denominator_condition> THEN 1 ELSE 0 END), 0)
```

---

## 3. Financial metrics ($)

> Monetary columns must always be cast: `CAST(... AS DECIMAL(18,2))`.
> Never use `AVG` for interest rates — use the weighted formula.

### GMV (Net Completed Value)

```sql
SUM(order_amount) WHERE completed_date IS NOT NULL
```

### Gross GMV

```sql
SUM(order_amount_gross) WHERE completed_date IS NOT NULL
```

### Fulfilled Value

```sql
SUM(order_amount) WHERE fulfillment_date IS NOT NULL
```

### Average Completed Ticket

```sql
AVG(order_amount) WHERE completed_date IS NOT NULL
-- equivalent to:
SUM(order_amount) / NULLIF(COUNT(order_id), 0)
  WHERE completed_date IS NOT NULL
```

### Average Offer Ticket

```sql
AVG(offered_amount) WHERE offer_date IS NOT NULL
```

### Protection Revenue

```sql
SUM(CAST(protection_premium AS DECIMAL(18,2)))
  WHERE has_protection = 'true' AND completed_date IS NOT NULL
```

### Protection Revenue — Example Commission Share (70%)

```sql
SUM(CAST(protection_premium AS DECIMAL(18,2))) * 0.70
  WHERE has_protection = 'true' AND completed_date IS NOT NULL
```

> The 70% factor is an illustrative commission-share example only.
> Adjust the multiplier to match your actual contract terms.

### Weighted Monthly Interest Rate

```sql
SUM(monthly_interest_rate * order_amount)
  / NULLIF(SUM(order_amount), 0)
  WHERE completed_date IS NOT NULL
```

> Never use `AVG(monthly_interest_rate)` — the GMV-weighted average is
> the only correct definition per the system-prompt rules.

---

## 4. Dimensions, clusters & dates

### Cluster dimensions

Each cluster is a `CASE WHEN` expression applied at query time. Exact band
strings must match these values (used in GROUP BY and dashboard filters).

| Cluster field | Source column | Bands (label → range) |
|---------------|---------------|----------------------|
| `cluster_age` | `age` | `a. -18 yrs` / `b. 18-25 yrs` / `c. 26-35 yrs` / `d. 36-45 yrs` / `e. 46-60 yrs` / `f. 60+ yrs` |
| `cluster_income` | `estimated_income` | `a. 0-1.5k` / `b. 1.5k-3k` / `c. 3k-4.5k` / `d. 4.5k-6k` / `e. 6k-7.5k` / `f. 7.5k+` |
| `cluster_credit_limit` | `credit_limit` | `a. 0-50` / `b. 50-300` / `c. 300-600` / `d. 600-800` / `e. 800-1000` / `f. 1000-2000` / `g. 2000+` |
| `cluster_tenure` | `account_age_months` | `a. 0-3 months` / `b. 3-6 months` / `c. 7-12 months` / `d. 13-36 months` / `e. 37-60 months` / `f. 60+ months` |
| `cluster_ticket` | `requested_amount` | `a. 0-1k` / `b. 1k-5k` / `c. 5k-10k` / `d. 10k-20k` / `e. 20k-30k` / `f. 30k+` |
| `cluster_installments` | `requested_installments` | `a. 0-12 installments` / `b. 13-24 installments` / `c. 25-36 installments` / `d. 37-48 installments` / `e. 49-60 installments` / `f. 60+ installments` |
| `cluster_interest_rate` | `monthly_interest_rate` | `a. < 2%` / `b. > 2% and < 3%` / `c. > 3% and < 4%` / `d. > 4% and < 5%` / `e. > 5%` / `No offer` |

### Dynamic date granularity

The dashboard exposes a **granularity parameter** (`${granularity}`) that
controls time-series truncation. Implemented via:

```sql
DATE_TRUNC(${granularity}, event_date)   -- production view
DATE_TRUNC(${granularity}, order_date)   -- cohort view
```

Supported values: `'day'`, `'week'`, `'month'`, `'quarter'`, `'year'`.

### Step date selector

A parameter-driven field that returns the correct date column for the
currently selected funnel step (cohort view only):

```sql
-- pseudo-code: step_date = CASE ${selected_step}
CASE ${selected_step}
  WHEN 'Order Created'           THEN order_date
  WHEN 'Fraud Screening'         THEN screening_date
  WHEN 'Risk Assessment'         THEN risk_assessment_date
  WHEN 'Offer Sent'              THEN offer_date
  WHEN 'Offer Accepted'          THEN offer_accepted_date
  WHEN 'Email Verification'      THEN email_verification_date
  WHEN 'Phone Verification'      THEN phone_verification_date
  WHEN 'ID Document Check'       THEN id_document_date
  WHEN 'Identity Verification'   THEN identity_check_date
  WHEN 'Personal Data'           THEN personal_data_date
  WHEN 'Address'                 THEN address_date
  WHEN 'Final Approval'          THEN final_approval_date
  WHEN 'Payment Method Verified' THEN payment_method_date
  WHEN 'Order Issued'            THEN order_issued_date
  WHEN 'Order Confirmed'         THEN order_confirmed_date
  WHEN 'Fulfillment Registered'  THEN fulfillment_date
  WHEN 'Order Completed'         THEN completed_date
END
```

---

## 5. Lead-time metrics

All lead-time fields measure elapsed time between consecutive funnel dates.
Unit varies by step (seconds for automated steps, hours for manual steps).

### Point-to-point lead times

| Metric | Definition | Unit |
|--------|-----------|------|
| Lead time — Screening | `DATEDIFF(second, order_date, screening_date)` | seconds |
| Lead time — Risk | `DATEDIFF(second, screening_date, risk_assessment_date)` | seconds |
| Lead time — Offer | `DATEDIFF(second, risk_assessment_date, offer_date)` | seconds |
| Lead time — Acceptance | `DATEDIFF(minute, offer_date, offer_accepted_date) / 60.0` | hours |
| Lead time — Fulfillment | `DATEDIFF(minute, order_date, fulfillment_date) / 60.0` | hours |
| Lead time — Completion | `DATEDIFF(minute, order_date, completed_date) / 60.0` | hours |

### Lead-time band clusters

Banded fields group lead times into human-readable buckets for histogram
and distribution charts.

#### Screening lead-time bands (seconds)

```sql
CASE
  WHEN DATEDIFF(second, order_date, screening_date) <= 1               THEN '0. up to 1 sec'
  WHEN DATEDIFF(second, order_date, screening_date) BETWEEN 2 AND 5    THEN '1. 1-5 sec'
  WHEN DATEDIFF(second, order_date, screening_date) BETWEEN 6 AND 30   THEN '2. 5-30 sec'
  WHEN DATEDIFF(second, order_date, screening_date) BETWEEN 31 AND 300 THEN '3. 30 sec-5 min'
  WHEN DATEDIFF(second, order_date, screening_date) > 300              THEN '4. 5+ min'
  ELSE 'N/A'
END AS cluster_lt_screening
```

#### Risk lead-time bands (seconds)

```sql
CASE
  WHEN DATEDIFF(second, screening_date, risk_assessment_date) <= 1               THEN '0. up to 1 sec'
  WHEN DATEDIFF(second, screening_date, risk_assessment_date) BETWEEN 2 AND 5    THEN '1. 1-5 sec'
  WHEN DATEDIFF(second, screening_date, risk_assessment_date) BETWEEN 6 AND 30   THEN '2. 5-30 sec'
  WHEN DATEDIFF(second, screening_date, risk_assessment_date) BETWEEN 31 AND 300 THEN '3. 30 sec-5 min'
  WHEN DATEDIFF(second, screening_date, risk_assessment_date) > 300              THEN '4. 5+ min'
  ELSE 'N/A'
END AS cluster_lt_risk
```

#### Offer lead-time bands (seconds)

```sql
CASE
  WHEN DATEDIFF(second, risk_assessment_date, offer_date) <= 1               THEN '0. up to 1 sec'
  WHEN DATEDIFF(second, risk_assessment_date, offer_date) BETWEEN 2 AND 5    THEN '1. 1-5 sec'
  WHEN DATEDIFF(second, risk_assessment_date, offer_date) BETWEEN 6 AND 30   THEN '2. 5-30 sec'
  WHEN DATEDIFF(second, risk_assessment_date, offer_date) BETWEEN 31 AND 300 THEN '3. 30 sec-5 min'
  WHEN DATEDIFF(second, risk_assessment_date, offer_date) > 300              THEN '4. 5+ min'
  ELSE 'N/A'
END AS cluster_lt_offer
```

#### Acceptance lead-time bands (hours)

```sql
CASE
  WHEN DATEDIFF(minute, offer_date, offer_accepted_date) / 60.0 < 1   THEN 'a. < 1 hour'
  WHEN DATEDIFF(minute, offer_date, offer_accepted_date) / 60.0 < 24  THEN 'b. 1-24 hours'
  WHEN DATEDIFF(minute, offer_date, offer_accepted_date) / 60.0 < 72  THEN 'c. 1-3 days'
  WHEN DATEDIFF(minute, offer_date, offer_accepted_date) / 60.0 < 168 THEN 'd. 3-7 days'
  WHEN DATEDIFF(minute, offer_date, offer_accepted_date) / 60.0 >= 168 THEN 'e. 7+ days'
  ELSE 'N/A'
END AS cluster_lt_acceptance
```

#### Fulfillment lead-time bands (hours from order creation)

```sql
CASE
  WHEN DATEDIFF(minute, order_date, fulfillment_date) / 60.0 < 1    THEN 'a. < 1 hour'
  WHEN DATEDIFF(minute, order_date, fulfillment_date) / 60.0 < 24   THEN 'b. 1-24 hours'
  WHEN DATEDIFF(minute, order_date, fulfillment_date) / 60.0 < 72   THEN 'c. 1-3 days'
  WHEN DATEDIFF(minute, order_date, fulfillment_date) / 60.0 < 168  THEN 'd. 3-7 days'
  WHEN DATEDIFF(minute, order_date, fulfillment_date) / 60.0 >= 168 THEN 'e. 7+ days'
  ELSE 'N/A'
END AS cluster_lt_fulfillment
```

#### Completion lead-time bands (hours from order creation)

```sql
CASE
  WHEN DATEDIFF(minute, order_date, completed_date) / 60.0 < 1    THEN 'a. < 1 hour'
  WHEN DATEDIFF(minute, order_date, completed_date) / 60.0 < 24   THEN 'b. 1-24 hours'
  WHEN DATEDIFF(minute, order_date, completed_date) / 60.0 < 72   THEN 'c. 1-3 days'
  WHEN DATEDIFF(minute, order_date, completed_date) / 60.0 < 168  THEN 'd. 3-7 days'
  WHEN DATEDIFF(minute, order_date, completed_date) / 60.0 >= 168 THEN 'e. 7+ days'
  ELSE 'N/A'
END AS cluster_lt_completion
```
