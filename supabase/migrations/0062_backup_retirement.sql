-- A durable retirement marker closes new downloads before bounded metadata removal.
-- It outlives the generation, as do independently swept ciphertext identities.
CREATE TABLE eb_private.backup_retirements (
  generation_id uuid PRIMARY KEY,
  budget_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  CHECK(completed_at IS NULL OR completed_at>=created_at)
);
ALTER TABLE eb_private.backup_retirements ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_backup_retirement_allowed(target_generation uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT EXISTS(
    SELECT 1 FROM public.backup_generations g
    JOIN eb_private.backup_snapshots s ON s.generation_id=g.id AND s.budget_id=g.budget_id
    JOIN eb_private.backup_publications p ON p.generation_id=g.id
    JOIN public.jobs source_job ON source_job.id=s.job_id AND source_job.state IN ('succeeded','failed','cancelled') AND source_job.finished_at IS NOT NULL
    JOIN eb_private.backup_catalog_objects root ON root.generation_id=g.id AND root.id=g.manifest_object_id AND root.position=0 AND root.state='verified'
    JOIN public.file_objects f ON f.id=root.id AND f.budget_id=g.budget_id AND f.kind='archive-part' AND f.state='confirmed'
    JOIN public.backup_current c ON c.scope='budget' AND c.scope_id=g.budget_id
    JOIN public.backup_generations current_g ON current_g.id=c.generation_id AND current_g.budget_id=g.budget_id
    JOIN eb_private.backup_snapshots current_s ON current_s.generation_id=current_g.id AND current_s.budget_id=g.budget_id
    JOIN eb_private.backup_publications current_p ON current_p.generation_id=current_g.id
    JOIN public.backup_generations prior_g ON prior_g.id=current_p.previous_generation_id AND prior_g.budget_id=g.budget_id
    JOIN eb_private.backup_snapshots prior_s ON prior_s.generation_id=prior_g.id AND prior_s.budget_id=g.budget_id
    JOIN eb_private.backup_publications prior_p ON prior_p.generation_id=prior_g.id
    JOIN eb_private.backup_catalog_objects current_root ON current_root.generation_id=current_g.id AND current_root.id=current_g.manifest_object_id AND current_root.position=0 AND current_root.state='verified'
    JOIN eb_private.backup_catalog_objects prior_root ON prior_root.generation_id=prior_g.id AND prior_root.id=prior_g.manifest_object_id AND prior_root.position=0 AND prior_root.state='verified'
    JOIN public.file_objects current_f ON current_f.id=current_root.id AND current_f.budget_id=g.budget_id AND current_f.kind='archive-part' AND current_f.state='confirmed'
    JOIN public.file_objects prior_f ON prior_f.id=prior_root.id AND prior_f.budget_id=g.budget_id AND prior_f.kind='archive-part' AND prior_f.state='confirmed'
    WHERE g.id=target_generation AND g.scope='budget' AND g.kind='logical' AND g.parent_id IS NULL
      AND g.state IN ('published','retired') AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL
      AND root.ciphertext_bytes=f.byte_size AND root.ciphertext_sha256=f.sha256 AND g.manifest_sha256=f.sha256
      AND current_g.scope='budget' AND current_g.kind='logical' AND current_g.state='published' AND current_g.verified_at IS NOT NULL AND current_g.published_at IS NOT NULL
      AND prior_g.scope='budget' AND prior_g.kind='logical' AND prior_g.state='published' AND prior_g.verified_at IS NOT NULL AND prior_g.published_at IS NOT NULL
      AND current_root.ciphertext_bytes=current_f.byte_size AND current_root.ciphertext_sha256=current_f.sha256 AND current_g.manifest_sha256=current_f.sha256
      AND prior_root.ciphertext_bytes=prior_f.byte_size AND prior_root.ciphertext_sha256=prior_f.sha256 AND prior_g.manifest_sha256=prior_f.sha256
      AND ROW(s.source_revision,s.captured_at,s.generation_id)<ROW(prior_s.source_revision,prior_s.captured_at,prior_s.generation_id)
      AND ROW(prior_s.source_revision,prior_s.captured_at,prior_s.generation_id)<ROW(current_s.source_revision,current_s.captured_at,current_s.generation_id)
      AND NOT EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id IN (current_g.id,prior_g.id))
      AND NOT EXISTS(SELECT 1 FROM public.backup_generations WHERE parent_id=g.id OR (id<>g.id AND manifest_object_id=g.manifest_object_id))
      AND NOT EXISTS(SELECT 1 FROM eb_private.backup_downloads WHERE held_generation_id=g.id)
      AND NOT EXISTS(SELECT 1 FROM public.object_pins WHERE object_id=g.manifest_object_id)
      AND NOT EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE generation_id=g.id AND state='reserved')
      AND NOT EXISTS(SELECT 1 FROM eb_private.backup_catalog_objects WHERE generation_id=g.id AND state IN ('prepared','reserved'))
  );
$function$;

CREATE FUNCTION public.fn_backup_retire(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; limit_value integer; generation public.backup_generations%ROWTYPE; progress eb_private.backup_retirements%ROWTYPE;
  targets uuid[]; removed bigint; inserted bigint;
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
  SELECT array_agg(id) INTO targets FROM (SELECT id FROM eb_private.backup_upload_parts WHERE generation_id=target ORDER BY id LIMIT limit_value FOR UPDATE) q;
  IF targets IS NOT NULL THEN
    INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) SELECT target,unnest(targets) ON CONFLICT DO NOTHING;
    DELETE FROM eb_private.backup_upload_parts WHERE generation_id=target AND id=ANY(targets);GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed<>cardinality(targets) THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    RETURN jsonb_build_object('state','retirement-progress','generationId',target,'phase','data','removedCount',removed);
  END IF;
  SELECT array_agg(id) INTO targets FROM (SELECT id FROM eb_private.backup_catalog_objects WHERE generation_id=target AND id<>generation.manifest_object_id ORDER BY id LIMIT limit_value FOR UPDATE) q;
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
  INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) VALUES(target,generation.manifest_object_id) ON CONFLICT DO NOTHING;
  DELETE FROM public.backup_generations WHERE id=target;
  DELETE FROM public.file_objects WHERE id=generation.manifest_object_id AND kind='archive-part' AND budget_id=generation.budget_id;
  GET DIAGNOSTICS removed=ROW_COUNT;
  IF removed<>1 THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
  UPDATE eb_private.backup_retirements SET completed_at=clock_timestamp() WHERE generation_id=target;
  RETURN jsonb_build_object('state','generation-unlinked','generationId',target);
END $function$;
REVOKE ALL ON TABLE eb_private.backup_retirements FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_retirement_allowed(uuid),public.fn_backup_retire(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_retire(jsonb) TO service_role;

-- Once retirement starts, new holds cannot revive the closed recovery generation.
CREATE OR REPLACE FUNCTION eb_private.fn_backup_download_payload(target_download uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('state','download-ready','downloadId',d.id,'requestId',d.request_id,'generationId',d.generation_id,'budgetId',d.budget_id,
    'expiresAt',to_char(d.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'capturedAt',to_char(s.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'rowCount',s.row_count,'byteCount',s.byte_count,'imageCount',s.image_count,
    'material',s.recovery_material-'budgetId'-'version'-'createdAt',
    'root',jsonb_build_object('id',c.id,'ciphertextBytes',c.ciphertext_bytes,'ciphertextSha256',c.ciphertext_sha256))
  FROM eb_private.backup_downloads d
  JOIN public.backup_generations g ON g.id=d.held_generation_id AND g.id=d.generation_id AND g.budget_id=d.budget_id
  JOIN eb_private.backup_snapshots s ON s.generation_id=g.id AND s.budget_id=d.budget_id
  JOIN eb_private.backup_publications r ON r.generation_id=g.id
  JOIN eb_private.backup_catalog_objects c ON c.generation_id=g.id AND c.id=g.manifest_object_id AND c.position=0 AND c.state='verified'
  JOIN public.file_objects f ON f.id=c.id AND f.budget_id=d.budget_id AND f.kind='archive-part' AND f.state='confirmed'
  WHERE d.id=target_download AND NOT EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id=d.generation_id)
    AND g.state IN ('published','retired') AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL
    AND f.byte_size=c.ciphertext_bytes AND f.sha256=c.ciphertext_sha256 AND g.manifest_sha256=c.ciphertext_sha256
    AND EXISTS(SELECT 1 FROM public.object_pins p WHERE p.kind='download' AND p.download_id=d.id AND p.object_id=f.id AND p.expires_at=d.expires_at);
$function$;

CREATE OR REPLACE FUNCTION public.fn_backup_download(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text; actor uuid; target_budget uuid; target_generation uuid; target_request uuid;
  work eb_private.backup_downloads%ROWTYPE; generation public.backup_generations%ROWTYPE;
  result jsonb; deadline timestamptz; stamp timestamptz; was_new boolean:=false;
BEGIN
  operation:=request->>'operation';
  IF operation='begin' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','requestId','budgetId','generationId'])
      OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
      OR NOT eb_private.fn_json_uuid_valid(request->'generationId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSIF operation IN ('inspect','renew','release') THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','downloadId']) OR NOT eb_private.fn_json_uuid_valid(request->'downloadId') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_require_mutation_actor();
  IF operation='begin' THEN
    target_budget:=(request->>'budgetId')::uuid;target_generation:=(request->>'generationId')::uuid;target_request:=(request->>'requestId')::uuid;
    IF NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id WHERE a.budget_id=target_budget AND a.user_id=actor AND a.role='owner') THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    SELECT * INTO work FROM eb_private.backup_downloads WHERE actor_id=actor AND request_id=target_request FOR UPDATE;
    IF FOUND THEN
      IF work.budget_id<>target_budget OR work.generation_id<>target_generation THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    ELSE was_new:=true;END IF;
  ELSE
    SELECT * INTO work FROM eb_private.backup_downloads WHERE id=(request->>'downloadId')::uuid AND actor_id=actor FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
    target_budget:=work.budget_id;target_generation:=work.generation_id;
    IF operation='release' THEN
      DELETE FROM public.object_pins WHERE kind='download' AND download_id=work.id;
      UPDATE eb_private.backup_downloads SET held_generation_id=NULL WHERE id=work.id AND held_generation_id IS NOT NULL;
      RETURN jsonb_build_object('state','download-ended','downloadId',work.id,'requestId',work.request_id);
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id WHERE a.budget_id=target_budget AND a.user_id=actor AND a.role='owner') THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  END IF;
  IF NOT was_new AND (work.held_generation_id IS NULL OR work.expires_at<=clock_timestamp()) THEN
    RETURN jsonb_build_object('state','download-ended','downloadId',work.id,'requestId',work.request_id);END IF;
  IF EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id=target_generation) THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
  SELECT * INTO generation FROM public.backup_generations WHERE id=target_generation AND budget_id=target_budget FOR UPDATE;
  IF NOT FOUND OR generation.state NOT IN ('published','retired') OR generation.verified_at IS NULL OR generation.published_at IS NULL
    OR NOT EXISTS(SELECT 1 FROM eb_private.backup_publications WHERE generation_id=target_generation) THEN
    RETURN jsonb_build_object('state','download-unavailable');END IF;
  BEGIN
    IF was_new THEN
      stamp:=date_trunc('milliseconds',clock_timestamp());
      INSERT INTO eb_private.backup_downloads(actor_id,request_id,budget_id,generation_id,held_generation_id,created_at,expires_at)
        VALUES(actor,target_request,target_budget,target_generation,target_generation,stamp,stamp+interval '2 minutes') RETURNING * INTO work;
      INSERT INTO public.object_pins(object_id,kind,download_id,created_at,expires_at)
        VALUES(generation.manifest_object_id,'download',work.id,work.created_at,work.expires_at);
      deadline:=work.expires_at;
    ELSE
      deadline:=work.expires_at;
      IF eb_private.fn_backup_download_payload(work.id) IS NULL THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
      IF operation='renew' THEN
        UPDATE eb_private.backup_downloads SET expires_at=date_trunc('milliseconds',clock_timestamp())+interval '2 minutes' WHERE id=work.id RETURNING * INTO work;
        UPDATE public.object_pins SET expires_at=work.expires_at WHERE kind='download' AND download_id=work.id AND object_id=generation.manifest_object_id;
      END IF;
    END IF;
    result:=eb_private.fn_backup_download_payload(work.id);
    IF result IS NULL THEN RAISE EXCEPTION 'EB_BACKUP_DOWNLOAD_UNAVAILABLE' USING ERRCODE='P0001';END IF;
    IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_DOWNLOAD_EXPIRED' USING ERRCODE='P0001';END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_DOWNLOAD_UNAVAILABLE' THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
    IF SQLERRM='EB_BACKUP_DOWNLOAD_EXPIRED' THEN RETURN jsonb_build_object('state','download-ended','downloadId',work.id,'requestId',work.request_id);END IF;RAISE;
  END;
END $function$;

