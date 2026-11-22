import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";

/** A null stage on a matched original differs from missing or unreadable setup evidence. */
export const provisioningFunctionStageRead = `SELECT stage,stage IS NULL AS empty FROM eb_setup.origin
WHERE singleton AND format=1 AND origin_id=$1::uuid
AND pg_catalog.date_trunc('milliseconds',created_at)=$2::timestamptz
AND intent=$3::jsonb AND project=$4::jsonb`;

/** Executes inside the existing private invoker bridge; the lock precedes fresh guard snapshots. */
export const provisioningFunctionStageCommit =
  migrationTransactionPreparation +
  `SELECT pg_catalog.set_config('eb_setup.function_stage_request',$1::text,true);
DO $function_stage$
DECLARE request jsonb:=pg_catalog.current_setting('eb_setup.function_stage_request')::jsonb;
  expected jsonb:=request->'next'->'intent'; current_origin eb_setup.origin%ROWTYPE;
  history jsonb; installation jsonb;
BEGIN
  SELECT * INTO STRICT current_origin FROM eb_setup.origin WHERE singleton FOR UPDATE;
  IF current_origin.format<>1
    OR current_origin.origin_id::text IS DISTINCT FROM expected->>'originId'
    OR pg_catalog.date_trunc('milliseconds',current_origin.created_at) IS DISTINCT FROM (expected->>'originCreatedAt')::timestamptz
    OR current_origin.intent IS NULL OR current_origin.project IS NULL
    OR current_origin.intent IS DISTINCT FROM expected->'setup'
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
  IF current_origin.stage IS DISTINCT FROM NULLIF(request->'previous','null'::jsonb) THEN
    RAISE EXCEPTION 'EB_PROVISIONING_STAGE_CONFLICT';
  END IF;
  UPDATE eb_setup.origin SET stage=request->'next' WHERE singleton;
END $function_stage$;
`;
