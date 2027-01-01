import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";

// The table may be absent, so the row is read through query_to_xml, whose text is planned only
// when to_regclass found it. The text names one term: the epoch is bound as a bigint and formatted
// into it, so only digits reach it. A stage record holds unconstrained text such as the group name,
// and XML escaping would change it, so the inner query returns the record's JSON as hex and the
// outer one decodes it. The scalar subquery always gives one row, so a term with no record reads
// as JSON null rather than as an empty document that xpath could not parse.
const stageRow = `SELECT pg_catalog.encode(pg_catalog.convert_to(COALESCE((SELECT s.stage::text FROM eb_private.upgrade_function_stage s WHERE s.epoch=%s),''null''),''UTF8''),''hex'') AS v`;

/** One read-only statement: whether the table exists, and the named term's record or NULL. */
export const provisioningUpgradeFunctionStageRead = `SELECT pg_catalog.to_regclass('eb_private.upgrade_function_stage') IS NOT NULL AS present,
CASE WHEN pg_catalog.to_regclass('eb_private.upgrade_function_stage') IS NULL THEN NULL
ELSE pg_catalog.convert_from(pg_catalog.decode((pg_catalog.xpath('/row/v/text()',
  pg_catalog.query_to_xml(pg_catalog.format('${stageRow}',$1::bigint), false, true, '')))[1]::text,'hex'),'UTF8')::jsonb
END AS stage`;

/**
 * Executes inside the existing private invoker bridge. The migration lock comes first, then the
 * lease fence, which holds the lease row until this step commits, so a takeover waits behind it
 * and a later write from this term fails. The record must belong to the fenced term and to the
 * claimed original, the migration history must be this build's complete history (staging follows
 * the upgrade's migrations), and the release ledger's last row must be the release upgraded from.
 * The term's stored record must equal the expected prior record before the next one replaces it.
 */
export const provisioningUpgradeFunctionStageCommit =
  migrationTransactionPreparation +
  `SELECT pg_catalog.set_config('eb_setup.upgrade_stage_request',$1::text,true);
DO $upgrade_stage$
DECLARE request jsonb:=pg_catalog.current_setting('eb_setup.upgrade_stage_request')::jsonb;
  expected jsonb:=request->'next'->'intent'; term bigint:=(request->>'epoch')::bigint;
  current_origin eb_setup.origin%ROWTYPE; history jsonb; installation jsonb; active jsonb; stored jsonb;
BEGIN
  PERFORM eb_private.fn_require_upgrade_lease((request->>'holder')::uuid,term);
  IF expected->'upgrade'->'epoch' IS DISTINCT FROM pg_catalog.to_jsonb(term)
    OR (request->'previous'<>'null'::jsonb AND request->'previous'->'intent' IS DISTINCT FROM expected) THEN
    RAISE EXCEPTION 'EB_PROVISIONING_STAGE_TERM';
  END IF;
  -- Every origin write takes the migration lock held above, so this read cannot go stale.
  SELECT * INTO STRICT current_origin FROM eb_setup.origin WHERE singleton FOR SHARE;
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
  SELECT pg_catalog.jsonb_build_object('ordinal',r.ordinal,'buildId',r.build_id,
      'migrationCount',r.migration_count,'functionFingerprint',r.function_fingerprint)
    INTO active FROM eb_private.release_ledger r ORDER BY r.ordinal DESC LIMIT 1;
  IF active IS DISTINCT FROM expected->'upgrade'->'from' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_RELEASE_MISMATCH';
  END IF;
  SELECT s.stage INTO stored FROM eb_private.upgrade_function_stage s WHERE s.epoch=term FOR UPDATE;
  IF stored IS DISTINCT FROM NULLIF(request->'previous','null'::jsonb) THEN
    RAISE EXCEPTION 'EB_PROVISIONING_STAGE_CONFLICT';
  END IF;
  IF stored IS NULL THEN
    INSERT INTO eb_private.upgrade_function_stage(epoch,stage) VALUES(term,request->'next');
  ELSE
    UPDATE eb_private.upgrade_function_stage SET stage=request->'next' WHERE epoch=term;
  END IF;
END $upgrade_stage$;
`;
