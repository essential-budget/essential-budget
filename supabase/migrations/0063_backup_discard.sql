-- Closed generation removal is shared by verified retirement and terminal discard.
-- The calling service routine proves its own eligibility before closing the marker.
CREATE FUNCTION eb_private.fn_backup_unlink_batch(target uuid,limit_value integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE generation public.backup_generations%ROWTYPE; targets uuid[]; ordinals bigint[]; removed bigint;
BEGIN
  IF limit_value IS NULL OR limit_value<1 OR limit_value>256 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT * INTO STRICT generation FROM public.backup_generations WHERE id=target FOR UPDATE;
  IF NOT EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id=target AND budget_id=generation.budget_id AND completed_at IS NULL) THEN
    RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
  SELECT array_agg(ordinal) INTO ordinals FROM (SELECT ordinal FROM eb_private.backup_snapshot_rows WHERE generation_id=target ORDER BY ordinal LIMIT limit_value FOR UPDATE) q;
  IF ordinals IS NOT NULL THEN
    DELETE FROM eb_private.backup_snapshot_rows WHERE generation_id=target AND ordinal=ANY(ordinals);GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed<>cardinality(ordinals) THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    RETURN jsonb_build_object('state','retirement-progress','generationId',target,'phase','staging','removedCount',removed);
  END IF;
  SELECT array_agg(id) INTO targets FROM (SELECT id FROM eb_private.backup_upload_parts WHERE generation_id=target ORDER BY id LIMIT limit_value FOR UPDATE) q;
  IF targets IS NOT NULL THEN
    INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) SELECT target,unnest(targets) ON CONFLICT DO NOTHING;
    DELETE FROM eb_private.backup_upload_parts WHERE generation_id=target AND id=ANY(targets);GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed<>cardinality(targets) THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    RETURN jsonb_build_object('state','retirement-progress','generationId',target,'phase','data','removedCount',removed);
  END IF;
  SELECT array_agg(id) INTO targets FROM (SELECT id FROM eb_private.backup_catalog_objects WHERE generation_id=target AND id IS DISTINCT FROM generation.manifest_object_id ORDER BY id LIMIT limit_value FOR UPDATE) q;
  IF targets IS NOT NULL THEN
    INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) SELECT target,unnest(targets) ON CONFLICT DO NOTHING;
    DELETE FROM eb_private.backup_catalog_objects WHERE generation_id=target AND id=ANY(targets);GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed<>cardinality(targets) THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    RETURN jsonb_build_object('state','retirement-progress','generationId',target,'phase','catalogs','removedCount',removed);
  END IF;
  SELECT array_agg(id) INTO targets FROM (SELECT id FROM public.object_pins WHERE generation_id=target ORDER BY id LIMIT limit_value FOR UPDATE) q;
  IF targets IS NOT NULL THEN
    DELETE FROM public.object_pins WHERE generation_id=target AND id=ANY(targets);GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed<>cardinality(targets) THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    RETURN jsonb_build_object('state','retirement-progress','generationId',target,'phase','pins','removedCount',removed);
  END IF;
  -- All unbounded child sets are empty. Only root/singleton metadata remains.
  IF generation.manifest_object_id IS NOT NULL THEN
    INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) VALUES(target,generation.manifest_object_id) ON CONFLICT DO NOTHING;
  END IF;
  DELETE FROM public.backup_generations WHERE id=target;
  IF generation.manifest_object_id IS NOT NULL THEN
    DELETE FROM public.file_objects WHERE id=generation.manifest_object_id AND kind='archive-part' AND budget_id=generation.budget_id;
    GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed<>1 THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
  END IF;
  UPDATE eb_private.backup_retirements SET completed_at=clock_timestamp() WHERE generation_id=target;
  RETURN jsonb_build_object('state','generation-unlinked','generationId',target);
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_unlink_batch(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_backup_retire(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; limit_value integer; generation public.backup_generations%ROWTYPE; progress eb_private.backup_retirements%ROWTYPE;
  inserted bigint;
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
  IF NOT FOUND THEN RETURN jsonb_build_object('state','retirement-unavailable');END IF;
  IF NOT eb_private.fn_backup_retirement_allowed(target) THEN RETURN jsonb_build_object('state','retirement-blocked');END IF;
  IF NOT EXISTS(SELECT 1 FROM eb_private.backup_snapshot_purges p JOIN eb_private.backup_snapshots s ON s.generation_id=p.generation_id
    WHERE p.generation_id=target AND p.complete AND p.purged_rows=s.row_count)
    OR EXISTS(SELECT 1 FROM eb_private.backup_snapshot_rows WHERE generation_id=target) THEN
    RETURN jsonb_build_object('state','staging-required');END IF;
  INSERT INTO eb_private.backup_retirements(generation_id,budget_id) VALUES(target,generation.budget_id) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted=ROW_COUNT;
  IF inserted=1 THEN
    IF generation.version>=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    UPDATE public.backup_generations SET state='retired',version=version+1 WHERE id=target;
  END IF;
  RETURN eb_private.fn_backup_unlink_batch(target,limit_value);
END $function$;

-- Unpublished work has no recovery promise, but only a terminal producer may release it.
CREATE FUNCTION public.fn_backup_discard(request jsonb) RETURNS jsonb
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
  IF generation.scope<>'budget' OR generation.kind<>'logical' OR generation.parent_id IS NOT NULL
    OR generation.state<>'pending' OR generation.verified_at IS NOT NULL OR generation.published_at IS NOT NULL OR generation.manifest_object_id IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM eb_private.backup_snapshots s JOIN public.jobs j ON j.id=s.job_id
      WHERE s.generation_id=target AND s.budget_id=generation.budget_id AND j.kind='backup.generate'
        AND j.scope_kind='budget' AND j.scope_id=s.budget_id AND j.actor_id=s.actor_id
        AND j.state IN ('failed','cancelled') AND j.finished_at IS NOT NULL)
    OR EXISTS(SELECT 1 FROM eb_private.backup_publications WHERE generation_id=target)
    OR EXISTS(SELECT 1 FROM public.backup_current WHERE generation_id=target)
    OR EXISTS(SELECT 1 FROM public.backup_generations WHERE parent_id=target)
    OR EXISTS(SELECT 1 FROM eb_private.backup_downloads WHERE held_generation_id=target)
    OR EXISTS(SELECT 1 FROM public.file_objects f WHERE f.id IN (
      SELECT id FROM eb_private.backup_upload_parts WHERE generation_id=target
      UNION ALL SELECT id FROM eb_private.backup_catalog_objects WHERE generation_id=target))
    OR EXISTS(SELECT 1 FROM public.backup_generations g WHERE g.manifest_object_id IN (
      SELECT id FROM eb_private.backup_upload_parts WHERE generation_id=target
      UNION ALL SELECT id FROM eb_private.backup_catalog_objects WHERE generation_id=target)) THEN
    RETURN jsonb_build_object('state','discard-blocked');END IF;
  INSERT INTO eb_private.backup_retirements(generation_id,budget_id) VALUES(target,generation.budget_id) ON CONFLICT DO NOTHING;
  result:=eb_private.fn_backup_unlink_batch(target,limit_value);
  IF result->>'state'='retirement-progress' THEN result:=result||jsonb_build_object('state','discard-progress');END IF;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_discard(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_discard(jsonb) TO service_role;
