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
  saved jsonb; completed jsonb;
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
