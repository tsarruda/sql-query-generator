-- =============================================================================
-- d0_operational.sql
-- =============================================================================
-- Purpose : D0 operational script — identifies customers who are active TODAY
--           and stopped at the "identity_check" step of the order journey.
--           Intended for CRM and Product teams to act on these customers
--           in real time.
--
-- Stopped-at-step definition used here:
--   identity_check IS NOT NULL   (step was reached)
--   AND personal_data IS NULL    (next step was never started)
--
-- Output columns (minimum identification set + step timestamps):
--   customer_id, external_id, order_application_id, platform_id,
--   channel, event_update, identity_check
--
-- Engine  : Amazon Redshift
-- Lookback: orders created today (simulation_datetime >= CURRENT_DATE);
--           step events from the last 3 hours (rolling intraday window).
-- =============================================================================


-- ---------------------------------------------------------------------------
-- TEMP TABLE 1: checkout simulation requests (today's sessions)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE checkout_simulation_requested AS (
SELECT
  ((regexp_replace(regexp_replace(regexp_replace(t1.event_metadata.createdAt::varchar,'(Z|[+-][0-9:]+)$',''),'\.([0-9]{6})[0-9]+','.\1'),'\.$','')::timestamp at time zone 'UTC') at time zone 'America/Sao_Paulo') AS simulation_datetime,
  t1.payload.requestId::varchar AS requestid,
  t1.payload.customerDocument::varchar AS customerdocument,
  t1.payload.merchant.description::varchar AS merchant,
  t1.payload.merchantRegistrationNumber::varchar AS merchantregistrationnumber,
  t1.payload.requestedAmount AS requestedamount_s,
  t1.payload.numberOfInstallments AS numberofinstallments_s,
  t1.payload.requestValidityDateTime::varchar AS requestvaliditydatetime,
  t1.payload.customerName::varchar AS customername,
  t1.payload.customerBirthDate::varchar AS customerbirthdate,
  t1.payload.creditLimit AS creditlimit,
  t1.payload.signupDate::varchar AS signupdate,
  row_number() over (partition by requestid order by simulation_datetime desc) as event_row
FROM events.checkout_simulation_requested_v2 t1
WHERE simulation_datetime >= CURRENT_DATE
);


-- ---------------------------------------------------------------------------
-- TEMP TABLE 2: checkout offer requests
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE checkout_offer_requested AS (
SELECT
  convert_timezone('UTC','America/Sao_Paulo',(case when position('.' in t2.event_metadata.createdAt::varchar) > 0 then (split_part(t2.event_metadata.createdAt::varchar,'.',1)||'.'||left(split_part(t2.event_metadata.createdAt::varchar,'.',2),6))::timestamp else t2.event_metadata.createdAt::timestamp end)) AS offer_date,
  t2.payload.offerRequestId AS offerrequestid,
  t2.payload.offerValidityDateTime AS offervaliditydatetime,
  t2.payload.numberOfInstallments AS numberofinstallments_o,
  t2.payload.installmentAmount AS installmentamount,
  t2.payload.offeredAmount AS offeredamount_o,
  t2.payload.orderAmount AS orderamount,
  t2.payload.taxValue AS taxvalue,
  t2.payload.annualRateValue AS annualratevalue,
  t2.payload.annualTotalEffectiveCost AS annualtotaleffectivecost,
  t2.payload.monthlyRateValue AS monthlyratevalue,
  t2.payload.monthlyTotalEffectiveCost AS monthlytotaleffectivecost,
  SPLIT_PART(t2.payload.contacts[0].contact::varchar,'/',6) as platformid,
  row_number() over (partition by offerrequestid order by offer_date desc) as event_row
FROM events.checkout_offer_requested_v1 t2
);


-- ---------------------------------------------------------------------------
-- TEMP TABLE 3: raw order application events (MARKETPLACE_BNPL only)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE order_app AS (
SELECT * FROM events.order_application_updated_v4
WHERE payload.producttype = 'MARKETPLACE_BNPL'
);


-- ---------------------------------------------------------------------------
-- TEMP TABLE 4: deduplicated order application rows (latest event per order)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE order_app2 AS (
SELECT
  convert_timezone('BRT',payload.createdat::timestamp) as event_date,
  convert_timezone('BRT',event_metadata.event_datetime::timestamp) as event_update,
  payload.id as order_application_id,
  payload.producttype as product,
  payload.appversion as version,
  payload.externalid as platformid,
  payload.additionalinfo.workflow as channel,
  payload.order.number as order_number,
  row_number() over (partition by payload.id order by convert_timezone('BRT',event_metadata.event_datetime::timestamp) desc) as event_row
FROM order_app
WHERE payload.externalid is not null
ORDER BY event_date DESC
);


-- ---------------------------------------------------------------------------
-- TEMP TABLE 5: order step events (rolling 3-hour intraday window)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE order_step_events AS (
SELECT
  CONVERT_timezone('BRT', t4.payload.createdat::TIMESTAMP) AS createdat4,
  t4.payload.orderApplicationId AS orderApplicationId,
  t4.payload.stepType AS stepType,
  t4.payload.status,
  row_number() over (partition by orderApplicationId order by CONVERT_timezone('BRT', t4.payload.createdat::TIMESTAMP) desc) as event_row
FROM events.order_step_created_v2 t4
WHERE CONVERT_timezone('BRT', t4.payload.createdat::TIMESTAMP)::DATE >= (current_timestamp - interval '3 hours')::date
AND t4.payload.producttype = 'MARKETPLACE_BNPL'
);


-- ---------------------------------------------------------------------------
-- Final query: CTEs that pivot step events + join to identification tables,
-- then filter to customers stopped at identity_check.
-- ---------------------------------------------------------------------------
WITH steps AS (
  SELECT
    t4.orderApplicationId,
    min(case when t4.steptype = 'terms_confirmation' then t4.createdat4 else null end) as offer_accepted,
    min(case when t4.steptype = 'email_verification' then t4.createdat4 else null end) as email_verification_date,
    min(case when t4.steptype = 'cellphone_verification' then t4.createdat4 else null end) as phone_verification_date,
    min(case when t4.steptype = 'identification_document' and t4.status = 'PROCESSING' then t4.createdat4 else null end) as id_upload,
    min(case when t4.steptype = 'facial_recognition' and t4.status = 'PROCESSING' then t4.createdat4 else null end) as id_document,
    min(case when t4.steptype = 'facial_recognition' and t4.status = 'FINISHED' then t4.createdat4 else null end) as identity_check,
    min(case when t4.steptype = 'document_data' and t4.status = 'FINISHED' then t4.createdat4 else null end) as personal_data,
    min(case when t4.steptype = 'address_data' and t4.status = 'FINISHED' then t4.createdat4 else null end) as address,
    min(case when t4.steptype = 'final_policy_first_step' and t4.status = 'APPROVED' then t4.createdat4 else null end) as final_policy_step_1,
    min(case when t4.steptype = 'additional_data' and t4.status = 'FINISHED' then t4.createdat4 else null end) as extra_data,
    min(case when t4.steptype = 'final_policy_second_step' and t4.status = 'APPROVED' then t4.createdat4 else null end) as final_policy_step_2,
    min(case when t4.steptype = 'payment_method_confirmation' and t4.status = 'FINISHED' then t4.createdat4 else null end) as payment_method,
    min(case when t4.steptype = 'order_step' then t4.createdat4 else null end) as order_issued,
    min(case when t4.steptype = 'order_step' and t4.status = 'FINISHED' then t4.createdat4 else null end) as order_confirmed,
    min(case when t4.steptype = 'finished' and t4.status = 'FINISHED' then t4.createdat4 else null end) as fulfilled
  FROM order_step_events t4
  GROUP BY t4.orderApplicationId
),
base AS (
  SELECT
    l.order_application_id,
    l.platformid,
    l.channel,
    l.version,
    l.order_number,
    l.event_date,
    l.event_update,
    s.offer_accepted,
    s.email_verification_date,
    s.phone_verification_date,
    s.id_upload,
    s.id_document,
    s.identity_check,
    s.personal_data,
    s.address,
    s.final_policy_step_1,
    s.extra_data,
    s.final_policy_step_2,
    s.payment_method,
    s.order_issued,
    s.order_confirmed,
    s.fulfilled,
    d.customerdocument AS customer_id,
    dc.external_id
  FROM order_app2 l
  LEFT JOIN steps s ON s.orderApplicationId = l.order_application_id
  LEFT JOIN checkout_offer_requested p ON p.platformid = l.platformid AND p.event_row = 1
  LEFT JOIN checkout_simulation_requested d ON d.requestid = p.offerrequestid
  LEFT JOIN contact_details dc ON dc.customer_id = d.customerdocument AND dc.rn = 1
  WHERE l.event_row = 1
)

-- ---------------------------------------------------------------------------
-- Final SELECT: customers stopped at identity_check
-- (identity_check reached, personal_data not yet started)
-- ---------------------------------------------------------------------------
SELECT
    customer_id,
    external_id,
    order_application_id,
    platformid       AS platform_id,
    channel,
    event_update,
    identity_check
FROM base
WHERE identity_check IS NOT NULL
  AND personal_data  IS NULL
ORDER BY event_update DESC;
