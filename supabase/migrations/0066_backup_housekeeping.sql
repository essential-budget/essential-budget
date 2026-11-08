-- Reuse bounded removal with eligibility filtering before oldest-work selection.
CREATE FUNCTION eb_private.fn_backup_discard_allowed(target_generation uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
 SELECT EXISTS(SELECT 1 FROM public.backup_generations g WHERE g.id=target_generation AND NOT (
g.scope<>'budget' OR g.kind<>'logical' OR g.parent_id IS NOT NULL
    OR g.state<>'pending' OR g.verified_at IS NOT NULL OR g.published_at IS NOT NULL OR g.manifest_object_id IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM eb_private.backup_snapshots s JOIN public.jobs j ON j.id=s.job_id
      WHERE s.generation_id=target_generation AND s.budget_id=g.budget_id AND j.kind='backup.generate'
        AND j.scope_kind='budget' AND j.scope_id=s.budget_id AND j.actor_id=s.actor_id
        AND j.state IN ('failed','cancelled') AND j.finished_at IS NOT NULL)
    OR EXISTS(SELECT 1 FROM eb_private.backup_publications WHERE generation_id=target_generation)
    OR EXISTS(SELECT 1 FROM public.backup_current WHERE generation_id=target_generation)
    OR EXISTS(SELECT 1 FROM public.backup_generations WHERE parent_id=target_generation)
    OR EXISTS(SELECT 1 FROM eb_private.backup_downloads WHERE held_generation_id=target_generation)
    OR EXISTS(SELECT 1 FROM public.file_objects f WHERE f.id IN (
      SELECT id FROM eb_private.backup_upload_parts WHERE generation_id=target_generation
      UNION ALL SELECT id FROM eb_private.backup_catalog_objects WHERE generation_id=target_generation))
    OR EXISTS(SELECT 1 FROM public.backup_generations g WHERE g.manifest_object_id IN (
      SELECT id FROM eb_private.backup_upload_parts WHERE generation_id=target_generation
      UNION ALL SELECT id FROM eb_private.backup_catalog_objects WHERE generation_id=target_generation))
 ));
$function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_discard_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_backup_discard(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; limit_value integer; generation public.backup_generations%ROWTYPE;
  progress eb_private.backup_retirements%ROWTYPE; result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['generationId','limitRows'])
    OR NOT eb_private.fn_json_uuid_valid(request->'generationId') OR NOT eb_private.fn_json_integer_valid(request->'limitRows',1,256) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'generationId')::uuid;limit_value:=(request->>'limitRows')::numeric::integer;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO progress FROM eb_private.backup_retirements WHERE generation_id=target FOR UPDATE;
  IF FOUND AND progress.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('state','generation-unlinked','generationId',target);END IF;
  SELECT * INTO generation FROM public.backup_generations WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','discard-unavailable');END IF;
  IF NOT eb_private.fn_backup_discard_allowed(target) THEN
    RETURN jsonb_build_object('state','discard-blocked');END IF;
  INSERT INTO eb_private.backup_retirements(generation_id,budget_id) VALUES(target,generation.budget_id) ON CONFLICT DO NOTHING;
  result:=eb_private.fn_backup_unlink_batch(target,limit_value);
  IF result->>'state'='retirement-progress' THEN result:=result||jsonb_build_object('state','discard-progress');END IF;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_discard(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_discard(jsonb) TO service_role;

CREATE FUNCTION eb_private.fn_backup_snapshot_purge_allowed(target_generation uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
 SELECT EXISTS(SELECT 1 FROM public.backup_generations g
   JOIN eb_private.backup_snapshots s ON s.generation_id=g.id
   JOIN eb_private.backup_publications p ON p.generation_id=g.id
   WHERE g.id=target_generation AND g.state IN ('published','retired') AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL);
$function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_snapshot_purge_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION eb_private.fn_backup_snapshot_purge(target_generation uuid,row_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_snapshot_purges%ROWTYPE;
  removed bigint; remaining boolean;
BEGIN
  IF target_generation IS NULL OR row_limit IS NULL OR row_limit NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=target_generation FOR UPDATE;
  IF NOT FOUND OR NOT eb_private.fn_backup_snapshot_purge_allowed(target_generation) THEN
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


CREATE FUNCTION public.fn_backup_housekeeping(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE limit_value integer; target uuid; expired jsonb; purge jsonb:='{"state":"idle"}';
  retirement jsonb:='{"state":"idle"}'; discarded jsonb:='{"state":"idle"}';
BEGIN
 IF NOT eb_private.fn_json_object_shape(request,ARRAY['limitRows'])
   OR NOT eb_private.fn_json_integer_valid(request->'limitRows',1,256) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
 limit_value:=(request->>'limitRows')::numeric::integer;
 PERFORM eb_private.fn_lock_identity();
 expired:=public.fn_backup_download_expire(request);
 SELECT g.id INTO target FROM public.backup_generations g
   WHERE eb_private.fn_backup_snapshot_purge_allowed(g.id)
     AND NOT EXISTS(SELECT 1 FROM eb_private.backup_snapshot_purges WHERE generation_id=g.id AND complete)
   ORDER BY g.created_at,g.id LIMIT 1 FOR UPDATE;
 IF FOUND THEN purge:=eb_private.fn_backup_snapshot_purge(target,limit_value);END IF;
 SELECT g.id INTO target FROM public.backup_generations g
   WHERE eb_private.fn_backup_retirement_allowed(g.id)
     AND EXISTS(SELECT 1 FROM eb_private.backup_snapshot_purges p JOIN eb_private.backup_snapshots s ON s.generation_id=p.generation_id
       WHERE p.generation_id=g.id AND p.complete AND p.purged_rows=s.row_count)
     AND NOT EXISTS(SELECT 1 FROM eb_private.backup_snapshot_rows WHERE generation_id=g.id)
   ORDER BY g.created_at,g.id LIMIT 1 FOR UPDATE;
 IF FOUND THEN retirement:=public.fn_backup_retire(jsonb_build_object('generationId',target,'limitRows',limit_value));END IF;
 SELECT g.id INTO target FROM public.backup_generations g
   WHERE eb_private.fn_backup_discard_allowed(g.id) ORDER BY g.created_at,g.id LIMIT 1 FOR UPDATE;
 IF FOUND THEN discarded:=public.fn_backup_discard(jsonb_build_object('generationId',target,'limitRows',limit_value));END IF;
 RETURN jsonb_build_object('state','housekeeping','expired',expired,'purge',purge,'retirement',retirement,'discard',discarded);
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_housekeeping(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_housekeeping(jsonb) TO service_role;
