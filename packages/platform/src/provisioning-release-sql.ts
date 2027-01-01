import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";

export const provisioningReleaseApply =
  "SELECT pg_catalog.current_setting('eb_setup.release_recorded')::boolean AS recorded FROM eb_setup.apply_migrations($1::text,$2::jsonb)";

/**
 * Records this build as the group's first release, or accepts an exact replay. Executes inside the
 * existing private invoker bridge after the migration lock, bound to the exact claimed original,
 * its creation build and this build's complete hosted history. Any other ledger is left unchanged
 * and reported as not recorded.
 */
export const provisioningReleaseCommit =
  migrationTransactionPreparation +
  `
SELECT pg_catalog.set_config('eb_setup.release_request',$1::text,true);
DO $release_record$
DECLARE request jsonb:=pg_catalog.current_setting('eb_setup.release_request')::jsonb;
  expected jsonb:=request->'origin'; release jsonb:=request->'release'; current_origin eb_setup.origin%ROWTYPE;
  history jsonb; installation jsonb; recorded jsonb; entry jsonb;
BEGIN
  PERFORM pg_catalog.set_config('eb_setup.release_recorded','false',true);
  SELECT * INTO STRICT current_origin FROM eb_setup.origin WHERE singleton FOR UPDATE;
  IF current_origin.format<>1
    OR current_origin.origin_id::text IS DISTINCT FROM expected->>'originId'
    OR pg_catalog.date_trunc('milliseconds',current_origin.created_at) IS DISTINCT FROM (expected->>'createdAt')::timestamptz
    OR current_origin.intent IS NULL OR current_origin.project IS NULL
    OR current_origin.intent IS DISTINCT FROM expected->'intent'
    OR current_origin.project IS DISTINCT FROM expected->'project'
    OR current_origin.intent->>'buildId' IS DISTINCT FROM release->>'buildId' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_ORIGIN_MISMATCH';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('singleton',i.singleton,'mode',i.mode)),'[]'::jsonb)
    INTO installation FROM eb_private.installation i;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.id,'ordinal',m.ordinal,'scope',m.scope,'checksum',m.checksum) ORDER BY m.ordinal),'[]'::jsonb)
    INTO history FROM eb_private.schema_migrations m;
  IF installation IS DISTINCT FROM '[{"singleton":true,"mode":"hosted"}]'::jsonb
    OR history IS DISTINCT FROM request->'ledger'
    OR pg_catalog.jsonb_array_length(history)::text IS DISTINCT FROM release->>'migrationCount' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_LEDGER_MISMATCH';
  END IF;
  entry:=pg_catalog.jsonb_build_object('ordinal',1,'buildId',release->>'buildId',
    'migrationCount',pg_catalog.jsonb_array_length(history),'functionFingerprint',release->>'functionFingerprint');
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('ordinal',r.ordinal,'buildId',r.build_id,
      'migrationCount',r.migration_count,'functionFingerprint',r.function_fingerprint) ORDER BY r.ordinal),'[]'::jsonb)
    INTO recorded FROM eb_private.release_ledger r;
  IF recorded='[]'::jsonb THEN
    INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint)
      VALUES(1,entry->>'buildId',(entry->>'migrationCount')::integer,entry->>'functionFingerprint');
  ELSIF recorded IS DISTINCT FROM pg_catalog.jsonb_build_array(entry) THEN
    RETURN;
  END IF;
  PERFORM pg_catalog.set_config('eb_setup.release_recorded','true',true);
END $release_record$;
`;

// The origin and the ledger table may be absent, so each is read through query_to_xml, whose
// fixed text is planned only when to_regclass found its table; the read runs as the service's
// read-only role in one statement. Each inner query is an aggregate, so it always returns one row
// and xpath never parses an empty document. Ledger values are checked digests and counts; origin
// text is unconstrained, and any XML escaping in it fails the classification's digest check.
const releaseRows = `SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(''ordinal'',r.ordinal,''buildId'',r.build_id,''migrationCount'',r.migration_count,''functionFingerprint'',r.function_fingerprint) ORDER BY r.ordinal) AS v FROM eb_private.release_ledger r`;
const originBuild = `SELECT pg_catalog.max(o.intent->>''buildId'') AS v FROM eb_setup.origin o WHERE o.singleton AND o.format=1 AND o.intent IS NOT NULL`;

/** Read only after the catalog read finds both migration ledger tables. */
export const provisioningReleaseRead = `SELECT pg_catalog.jsonb_build_object(
'postgresMajor', pg_catalog.current_setting('server_version_num')::integer / 10000,
'installation', (SELECT COALESCE(pg_catalog.jsonb_agg(i.mode), '[]'::jsonb) FROM eb_private.installation i),
'migrations', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'ordinal', m.ordinal, 'scope', m.scope, 'checksum', m.checksum) ORDER BY m.ordinal), '[]'::jsonb) FROM eb_private.schema_migrations m),
'originBuildId', CASE WHEN pg_catalog.to_regclass('eb_setup.origin') IS NULL THEN NULL
  ELSE (pg_catalog.xpath('/row/v/text()', pg_catalog.query_to_xml('${originBuild}', false, true, '')))[1]::text END,
'releases', CASE WHEN pg_catalog.to_regclass('eb_private.release_ledger') IS NULL THEN NULL
  ELSE COALESCE((pg_catalog.xpath('/row/v/text()', pg_catalog.query_to_xml('${releaseRows}', false, true, '')))[1]::text::jsonb, '[]'::jsonb) END
) AS release`;
