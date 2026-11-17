import { provisioningFirstOwnerHistoryPageSize } from "@essential-budget/core/hosted-provisioning-first-owner-history";
import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";

export const provisioningFirstOwnerCatalog = `SELECT a.atttypid='pg_catalog.jsonb'::regtype
AND NOT a.attnotnull AND a.attgenerated='' AND a.attidentity='' AS supported
FROM pg_catalog.pg_attribute a WHERE a.attrelid='eb_setup.origin'::regclass
AND a.attname='first_owner' AND a.attnum>0 AND NOT a.attisdropped`;
export const provisioningFirstOwnerRead = `SELECT first_owner AS owner,first_owner IS NULL AS empty,
(SELECT instance_id FROM eb_private.identity_state WHERE singleton) AS instance_id
FROM eb_setup.origin WHERE singleton AND format=1 AND origin_id=$1::uuid
AND pg_catalog.date_trunc('milliseconds',created_at)=$2::timestamptz
AND intent=$3::jsonb AND project=$4::jsonb`;
export const provisioningFirstOwnerApply =
  "SELECT pg_catalog.current_setting('eb_setup.first_owner_result')::jsonb AS owner FROM eb_setup.apply_migrations($1::text,$2::jsonb)";
const columnGuard = `
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid='eb_setup.origin'::regclass
    AND a.attname='first_owner' AND a.attnum>0 AND NOT a.attisdropped
    AND a.atttypid='pg_catalog.jsonb'::regtype AND NOT a.attnotnull AND a.attgenerated='' AND a.attidentity='') THEN
    RAISE EXCEPTION 'EB_PROVISIONING_OWNER_SCHEMA';
  END IF;
  SELECT first_owner INTO saved FROM eb_setup.origin WHERE singleton;
`;
function transaction(operation: string) {
  return (
    migrationTransactionPreparation +
    `
SELECT pg_catalog.set_config('eb_setup.first_owner_request',$1::text,true);
DO $first_owner_setup$
DECLARE request jsonb:=pg_catalog.current_setting('eb_setup.first_owner_request')::jsonb;
  expected jsonb:=request->'origin'; current_origin eb_setup.origin%ROWTYPE;
  history jsonb; installation jsonb; identity eb_private.identity_state%ROWTYPE;
  saved jsonb; completed jsonb; selected jsonb; retired jsonb;
BEGIN
  PERFORM pg_catalog.set_config('eb_setup.first_owner_result','null',true);
  SELECT * INTO STRICT current_origin FROM eb_setup.origin WHERE singleton FOR UPDATE;
  IF current_origin.format<>1
    OR current_origin.origin_id::text IS DISTINCT FROM expected->>'originId'
    OR pg_catalog.date_trunc('milliseconds',current_origin.created_at) IS DISTINCT FROM (expected->>'createdAt')::timestamptz
    OR current_origin.intent IS NULL OR current_origin.project IS NULL
    OR current_origin.intent IS DISTINCT FROM expected->'intent'
    OR current_origin.project IS DISTINCT FROM expected->'project' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_ORIGIN_MISMATCH';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('singleton',i.singleton,'mode',i.mode)),'[]'::jsonb)
    INTO installation FROM eb_private.installation i;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.id,'ordinal',m.ordinal,'scope',m.scope,'checksum',m.checksum) ORDER BY m.ordinal),'[]'::jsonb)
    INTO history FROM eb_private.schema_migrations m;
  IF installation IS DISTINCT FROM '[{"singleton":true,"mode":"hosted"}]'::jsonb
    OR history IS DISTINCT FROM request->'ledger' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_LEDGER_MISMATCH';
  END IF;

  SELECT * INTO STRICT identity FROM eb_private.identity_state WHERE singleton FOR UPDATE;
` +
    operation +
    `
END $first_owner_setup$;
`
  );
}
/** Lazily extends protected setup metadata without changing the bounded project initializer. */
export const provisioningFirstOwnerPrepare = transaction(
  `
  ALTER TABLE eb_setup.origin ADD COLUMN IF NOT EXISTS first_owner jsonb;
` +
    columnGuard +
    `
  IF saved IS NULL THEN
    IF identity.first_owner_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.instance_members WHERE role='administrator') THEN RETURN; END IF;
    saved:=pg_catalog.jsonb_build_object('format',1,'intent',request->'intent',
      'instanceId',identity.instance_id,'userId',pg_catalog.gen_random_uuid(),
      'createdAt',pg_catalog.to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'dispatched',false,'provisionedAt',NULL);
  ELSE
    IF saved->'intent' IS DISTINCT FROM request->'intent'
      OR saved->>'instanceId' IS DISTINCT FROM identity.instance_id::text THEN RETURN; END IF;
    IF identity.first_owner_id IS NOT NULL THEN
      IF saved->>'userId' IS DISTINCT FROM identity.first_owner_id::text
        OR saved->'dispatched' IS DISTINCT FROM 'true'::jsonb THEN RETURN; END IF;
      completed:=pg_catalog.to_jsonb(pg_catalog.to_char(identity.provisioned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
      IF saved->'provisionedAt' IS DISTINCT FROM 'null'::jsonb AND saved->'provisionedAt' IS DISTINCT FROM completed THEN RETURN; END IF;
      saved:=pg_catalog.jsonb_set(saved,'{provisionedAt}',completed);
    ELSIF saved->'provisionedAt' IS DISTINCT FROM 'null'::jsonb THEN RETURN;
    END IF;
  END IF;
  UPDATE eb_setup.origin SET first_owner=saved WHERE singleton AND first_owner IS DISTINCT FROM saved;
  SELECT first_owner INTO saved FROM eb_setup.origin WHERE singleton;
  PERFORM pg_catalog.set_config('eb_setup.first_owner_result',saved::text,true);
`,
);
/** Only an exact fresh compare-and-swap can return a new Auth dispatch permit. */
export const provisioningFirstOwnerClaim = transaction(
  columnGuard +
    `
  IF saved IS DISTINCT FROM request->'previous'
    OR identity.instance_id::text IS DISTINCT FROM request->'previous'->>'instanceId'
    OR identity.first_owner_id IS NOT NULL
    OR EXISTS(SELECT 1 FROM auth.users WHERE id::text=request->'previous'->>'userId') THEN RETURN; END IF;
  UPDATE eb_setup.origin SET first_owner=request->'next' WHERE singleton;
  SELECT first_owner INTO saved FROM eb_setup.origin WHERE singleton;
  PERFORM pg_catalog.set_config('eb_setup.first_owner_result',saved::text,true);
`,
);

const completeOwner = `
  IF identity.first_owner_id IS NULL THEN
    IF saved->'provisionedAt' IS DISTINCT FROM 'null'::jsonb
      OR NOT EXISTS(SELECT 1 FROM auth.users a JOIN public.users u ON u.id=a.id
        WHERE a.id::text=saved->>'userId' AND lower(a.email)=saved->'intent'->>'email'
          AND a.email_confirmed_at IS NOT NULL AND a.deleted_at IS NULL
          AND (a.banned_until IS NULL OR a.banned_until<=pg_catalog.clock_timestamp())
          AND u.disabled_at IS NULL
          AND a.raw_app_meta_data->'essential_budget_setup_owner'=pg_catalog.jsonb_build_object(
            'requestId',saved->'intent'->>'requestId','originId',saved->'intent'->>'originId',
            'instanceId',saved->>'instanceId')) THEN RETURN; END IF;
    PERFORM public.fn_provision_first_owner((saved->>'userId')::uuid);
    SELECT * INTO STRICT identity FROM eb_private.identity_state WHERE singleton;
    IF identity.first_owner_id::text IS DISTINCT FROM saved->>'userId' OR identity.provisioned_at IS NULL
      OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=identity.first_owner_id AND role='administrator') THEN
      RAISE EXCEPTION 'EB_PROVISIONING_OWNER_UNCONFIRMED';
    END IF;
  END IF;
  completed:=pg_catalog.to_jsonb(pg_catalog.to_char(identity.provisioned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  IF saved->'provisionedAt' IS DISTINCT FROM 'null'::jsonb AND saved->'provisionedAt' IS DISTINCT FROM completed THEN RETURN; END IF;
  saved:=pg_catalog.jsonb_set(saved,'{provisionedAt}',completed);
  UPDATE eb_setup.origin SET first_owner=saved WHERE singleton AND first_owner IS DISTINCT FROM saved;
  IF (SELECT first_owner FROM eb_setup.origin WHERE singleton) IS DISTINCT FROM saved THEN
    RAISE EXCEPTION 'EB_PROVISIONING_OWNER_UNCONFIRMED';
  END IF;
  PERFORM pg_catalog.set_config('eb_setup.first_owner_result',saved::text,true);
`;
/** Auth correlation and the one-time initial grant are verified in one protected transaction. */
export const provisioningFirstOwnerFinalize = transaction(
  columnGuard +
    `
  IF saved IS DISTINCT FROM request->'previous'
    OR saved->'dispatched' IS DISTINCT FROM 'true'::jsonb
    OR identity.instance_id::text IS DISTINCT FROM saved->>'instanceId'
    OR (identity.first_owner_id IS NOT NULL AND identity.first_owner_id::text IS DISTINCT FROM saved->>'userId') THEN RETURN; END IF;
` +
    completeOwner,
);

export const provisioningFirstOwnerHistoryCatalog = `SELECT c.relkind='r' AND c.relpersistence='p'
AND (SELECT count(*) FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)=2
AND EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attname='request_id' AND a.attnum>0 AND NOT a.attisdropped
  AND a.atttypid='pg_catalog.uuid'::regtype AND a.attnotnull AND a.attgenerated='' AND a.attidentity=''
  AND EXISTS(SELECT 1 FROM pg_catalog.pg_constraint p WHERE p.conrelid=c.oid AND p.contype='p' AND p.conkey=ARRAY[a.attnum]))
AND EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attname='record' AND a.attnum>0 AND NOT a.attisdropped
  AND a.atttypid='pg_catalog.jsonb'::regtype AND a.attnotnull AND a.attgenerated='' AND a.attidentity='') AS supported
FROM pg_catalog.pg_class c WHERE c.oid=pg_catalog.to_regclass('eb_setup.first_owner_history')`;
export const provisioningFirstOwnerHistoryRead = `SELECT h.record AS retired,h.request_id IS NULL AS empty,
(SELECT instance_id FROM eb_private.identity_state WHERE singleton) AS instance_id
FROM eb_setup.origin o LEFT JOIN eb_setup.first_owner_history h ON h.request_id=$5::uuid
WHERE o.singleton AND o.format=1 AND o.origin_id=$1::uuid AND pg_catalog.date_trunc('milliseconds',o.created_at)=$2::timestamptz
AND o.intent=$3::jsonb AND o.project=$4::jsonb`;
export const provisioningFirstOwnerReplacementApply =
  "SELECT pg_catalog.current_setting('eb_setup.first_owner_replacement')::jsonb AS replacement FROM eb_setup.apply_migrations($1::text,$2::jsonb)";
/** Explicitly retires an uncompleted attempt and reserves a different identity; it grants no Auth permit. */
export const provisioningFirstOwnerReplace = transaction(
  `
  PERFORM pg_catalog.set_config('eb_setup.first_owner_replacement','null',true);
` +
    columnGuard +
    `
  CREATE TABLE IF NOT EXISTS eb_setup.first_owner_history(request_id uuid PRIMARY KEY,record jsonb NOT NULL);
  IF (SELECT supported FROM (${provisioningFirstOwnerHistoryCatalog}) metadata) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'EB_PROVISIONING_OWNER_HISTORY_SCHEMA';
  END IF;
  REVOKE ALL ON eb_setup.first_owner_history FROM PUBLIC,anon,authenticated,service_role;
  IF saved->'intent'=request->'intent' THEN
    SELECT record INTO history FROM eb_setup.first_owner_history WHERE request_id=(request->'previous'->'intent'->>'requestId')::uuid;
    IF history->'owner' IS DISTINCT FROM request->'previous'
      OR saved->>'instanceId' IS DISTINCT FROM identity.instance_id::text
      OR saved->>'instanceId' IS DISTINCT FROM history->'owner'->>'instanceId'
      OR saved->>'userId' IS NOT DISTINCT FROM history->'owner'->>'userId'
      OR (identity.first_owner_id IS NOT NULL AND identity.first_owner_id::text IS DISTINCT FROM saved->>'userId') THEN RETURN; END IF;
    PERFORM pg_catalog.set_config('eb_setup.first_owner_replacement',pg_catalog.jsonb_build_object('retired',history,'current',saved)::text,true);
    RETURN;
  END IF;
  IF saved IS DISTINCT FROM request->'previous'
    OR saved->>'instanceId' IS DISTINCT FROM identity.instance_id::text
    OR saved->'provisionedAt' IS DISTINCT FROM 'null'::jsonb
    OR identity.first_owner_id IS NOT NULL
    OR EXISTS(SELECT 1 FROM public.instance_members WHERE role='administrator')
    OR EXISTS(SELECT 1 FROM auth.users WHERE id::text=saved->>'userId')
    OR request->'intent'->>'requestId' IS NOT DISTINCT FROM saved->'intent'->>'requestId'
    OR ((request->'intent')-'requestId'-'email') IS DISTINCT FROM ((saved->'intent')-'requestId'-'email')
    OR EXISTS(SELECT 1 FROM eb_setup.first_owner_history WHERE request_id IN
      ((saved->'intent'->>'requestId')::uuid,(request->'intent'->>'requestId')::uuid)) THEN RETURN; END IF;
  history:=pg_catalog.jsonb_build_object('format',1,'owner',saved,
    'retiredAt',pg_catalog.to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  INSERT INTO eb_setup.first_owner_history(request_id,record) VALUES((saved->'intent'->>'requestId')::uuid,history);
  completed:=pg_catalog.jsonb_build_object('format',1,'intent',request->'intent','instanceId',identity.instance_id,
    'userId',pg_catalog.gen_random_uuid(),'createdAt',history->'retiredAt','dispatched',false,'provisionedAt',NULL);
  UPDATE eb_setup.origin SET first_owner=completed WHERE singleton;
  IF (SELECT first_owner FROM eb_setup.origin WHERE singleton) IS DISTINCT FROM completed
    OR (SELECT record FROM eb_setup.first_owner_history WHERE request_id=(saved->'intent'->>'requestId')::uuid) IS DISTINCT FROM history THEN
    RAISE EXCEPTION 'EB_PROVISIONING_OWNER_REPLACEMENT_UNCONFIRMED';
  END IF;
  PERFORM pg_catalog.set_config('eb_setup.first_owner_replacement',pg_catalog.jsonb_build_object('retired',history,'current',completed)::text,true);
`,
);

export const provisioningFirstOwnerHistoryList = `SELECT
(SELECT instance_id FROM eb_private.identity_state WHERE singleton) AS instance_id,
COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('requestId',h.request_id,'retired',h.record)
 ORDER BY (h.record->>'retiredAt') COLLATE "C" DESC,h.request_id DESC)
 FROM (SELECT request_id,record FROM eb_setup.first_owner_history
   WHERE $5::jsonb='null'::jsonb OR ((record->>'retiredAt') COLLATE "C",request_id)<
     (($5::jsonb->>'retiredAt') COLLATE "C",($5::jsonb->>'requestId')::uuid)
   ORDER BY (record->>'retiredAt') COLLATE "C" DESC,request_id DESC
   LIMIT ${provisioningFirstOwnerHistoryPageSize + 1}) h),'[]'::jsonb) AS entries
FROM eb_setup.origin WHERE singleton AND format=1 AND origin_id=$1::uuid
AND pg_catalog.date_trunc('milliseconds',created_at)=$2::timestamptz
AND intent=$3::jsonb AND project=$4::jsonb`;

export const provisioningFirstOwnerSelectionApply =
  "SELECT pg_catalog.current_setting('eb_setup.first_owner_selection')::jsonb AS selection FROM eb_setup.apply_migrations($1::text,$2::jsonb)";
/** Explicit prior-attempt completion preserves both archives and never creates or resets an Auth account. */
export const provisioningFirstOwnerSelect = transaction(
  `
  PERFORM pg_catalog.set_config('eb_setup.first_owner_selection','null',true);
` +
    columnGuard +
    `
  IF (SELECT supported FROM (${provisioningFirstOwnerHistoryCatalog}) metadata) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'EB_PROVISIONING_OWNER_HISTORY_SCHEMA';
  END IF;
  SELECT record INTO selected FROM eb_setup.first_owner_history
    WHERE request_id=(request->'selected'->'owner'->'intent'->>'requestId')::uuid;
  IF selected IS DISTINCT FROM request->'selected'
    OR selected->'owner'->'dispatched' IS DISTINCT FROM 'true'::jsonb
    OR selected->'owner'->'provisionedAt' IS DISTINCT FROM 'null'::jsonb
    OR selected->'owner'->>'instanceId' IS DISTINCT FROM identity.instance_id::text
    OR request->'previous'->>'instanceId' IS DISTINCT FROM identity.instance_id::text
    OR request->'previous'->'provisionedAt' IS DISTINCT FROM 'null'::jsonb
    OR selected->'owner'->>'userId' IS NOT DISTINCT FROM request->'previous'->>'userId'
    OR selected->'owner'->'intent'->>'requestId' IS NOT DISTINCT FROM request->'previous'->'intent'->>'requestId'
    OR ((selected->'owner'->'intent')-'requestId'-'email') IS DISTINCT FROM ((request->'previous'->'intent')-'requestId'-'email')
    OR (identity.first_owner_id IS NOT NULL AND identity.first_owner_id::text IS DISTINCT FROM selected->'owner'->>'userId') THEN RETURN; END IF;
  IF saved->'intent'=selected->'owner'->'intent' THEN
    SELECT record INTO retired FROM eb_setup.first_owner_history
      WHERE request_id=(request->'previous'->'intent'->>'requestId')::uuid;
    IF retired->'owner' IS DISTINCT FROM request->'previous'
      OR (saved-'provisionedAt') IS DISTINCT FROM ((selected->'owner')-'provisionedAt')
      OR identity.first_owner_id::text IS DISTINCT FROM saved->>'userId'
      OR saved->'provisionedAt' IS DISTINCT FROM pg_catalog.to_jsonb(pg_catalog.to_char(identity.provisioned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) THEN RETURN; END IF;
    PERFORM pg_catalog.set_config('eb_setup.first_owner_selection',pg_catalog.jsonb_build_object('retired',retired,'selected',selected,'current',saved)::text,true);
    RETURN;
  END IF;
  IF saved IS DISTINCT FROM request->'previous'
    OR EXISTS(SELECT 1 FROM eb_setup.first_owner_history WHERE request_id=(saved->'intent'->>'requestId')::uuid) THEN RETURN; END IF;
  retired:=pg_catalog.jsonb_build_object('format',1,'owner',saved,
    'retiredAt',pg_catalog.to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  saved:=selected->'owner';
` +
    completeOwner +
    `
  INSERT INTO eb_setup.first_owner_history(request_id,record) VALUES((retired->'owner'->'intent'->>'requestId')::uuid,retired);
  IF (SELECT record FROM eb_setup.first_owner_history WHERE request_id=(retired->'owner'->'intent'->>'requestId')::uuid) IS DISTINCT FROM retired
    OR (SELECT record FROM eb_setup.first_owner_history WHERE request_id=(selected->'owner'->'intent'->>'requestId')::uuid) IS DISTINCT FROM selected
    OR (SELECT first_owner FROM eb_setup.origin WHERE singleton) IS DISTINCT FROM saved THEN
    RAISE EXCEPTION 'EB_PROVISIONING_OWNER_SELECTION_UNCONFIRMED';
  END IF;
  PERFORM pg_catalog.set_config('eb_setup.first_owner_selection',pg_catalog.jsonb_build_object('retired',retired,'selected',selected,'current',saved)::text,true);
`,
);
