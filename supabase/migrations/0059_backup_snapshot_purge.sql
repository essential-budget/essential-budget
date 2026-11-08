-- Remove only redundant plaintext from already published, verified generations.
-- The captured header keeps recovery material and parents durable encrypted receipts.
CREATE TABLE eb_private.backup_snapshot_purges (
  generation_id uuid PRIMARY KEY REFERENCES eb_private.backup_snapshots(generation_id) ON DELETE CASCADE,
  purged_rows public.nonnegative_integer NOT NULL DEFAULT 0,
  complete boolean NOT NULL DEFAULT false
);
ALTER TABLE eb_private.backup_snapshot_purges ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_backup_snapshot_purge(target_generation uuid,row_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_snapshot_purges%ROWTYPE;
  removed bigint; remaining boolean;
BEGIN
  IF target_generation IS NULL OR row_limit IS NULL OR row_limit NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=target_generation FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.backup_generations g JOIN eb_private.backup_publications p ON p.generation_id=g.id
    WHERE g.id=target_generation AND g.state IN ('published','retired') AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL) THEN
    RETURN jsonb_build_object('state','unavailable'); END IF;
  INSERT INTO eb_private.backup_snapshot_purges(generation_id) VALUES(target_generation) ON CONFLICT DO NOTHING;
  SELECT * INTO progress FROM eb_private.backup_snapshot_purges WHERE generation_id=target_generation FOR UPDATE;
  IF progress.purged_rows>snapshot.row_count OR (progress.complete AND progress.purged_rows<>snapshot.row_count) THEN
    RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  WITH selected AS MATERIALIZED (
    SELECT ordinal FROM eb_private.backup_snapshot_rows WHERE generation_id=target_generation ORDER BY ordinal LIMIT row_limit FOR UPDATE
  ), deleted AS (
    DELETE FROM eb_private.backup_snapshot_rows r USING selected s WHERE r.generation_id=target_generation AND r.ordinal=s.ordinal RETURNING r.ordinal
  ) SELECT count(*) INTO removed FROM deleted;
  SELECT EXISTS(SELECT 1 FROM eb_private.backup_snapshot_rows WHERE generation_id=target_generation) INTO remaining;
  IF progress.purged_rows+removed>snapshot.row_count OR ((NOT remaining)<>(progress.purged_rows+removed=snapshot.row_count)) THEN
    RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  IF removed>0 OR progress.complete IS DISTINCT FROM NOT remaining THEN
    UPDATE eb_private.backup_snapshot_purges SET purged_rows=purged_rows+removed,complete=NOT remaining WHERE generation_id=target_generation;
  END IF;
  RETURN jsonb_build_object('state','snapshot-purged','generationId',target_generation,'deletedRows',removed,
    'purgedRows',progress.purged_rows+removed,'rowCount',snapshot.row_count,'complete',NOT remaining);
END $function$;

CREATE FUNCTION public.fn_backup_maintenance(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','generationId','limitRows'])
    OR request->>'operation' IS DISTINCT FROM 'purge-snapshot'
    OR NOT eb_private.fn_json_uuid_valid(request->'generationId')
    OR NOT eb_private.fn_json_integer_valid(request->'limitRows',1,256) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  RETURN eb_private.fn_backup_snapshot_purge((request->>'generationId')::uuid,(request->>'limitRows')::numeric::integer);
END $function$;
REVOKE ALL ON TABLE eb_private.backup_snapshot_purges FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_snapshot_purge(uuid,integer),public.fn_backup_maintenance(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_maintenance(jsonb) TO service_role;
