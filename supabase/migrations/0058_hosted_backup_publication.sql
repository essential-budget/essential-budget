-- Captured immutable image verification is resumable and independent of catalog upload.
CREATE TABLE eb_private.backup_image_progress (
  generation_id uuid PRIMARY KEY REFERENCES eb_private.backup_snapshots(generation_id) ON DELETE CASCADE,
  verified_count public.nonnegative_integer NOT NULL DEFAULT 0
);
ALTER TABLE eb_private.backup_image_progress ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_backup_image_work(generation uuid,position_value bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('generationId',generation,'position',position_value,'objectId',payload::jsonb->'id',
    'metadata',jsonb_build_object('mimeType',payload::jsonb->'mime_type','byteSize',(payload::jsonb->>'byte_size')::bigint,
      'sha256',payload::jsonb->'sha256','width',payload::jsonb->'width','height',payload::jsonb->'height'))
  FROM eb_private.backup_snapshot_rows WHERE generation_id=generation AND entity='file-object'
    AND ordinal=(SELECT min(ordinal) FROM eb_private.backup_snapshot_rows WHERE generation_id=generation AND entity='file-object')+position_value-1
$function$;

CREATE FUNCTION eb_private.fn_backup_image_prepare(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_image_progress%ROWTYPE; result jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=(authority->>'generationId')::uuid;
  BEGIN
    INSERT INTO eb_private.backup_image_progress(generation_id) VALUES(snapshot.generation_id) ON CONFLICT DO NOTHING;
    SELECT * INTO progress FROM eb_private.backup_image_progress WHERE generation_id=snapshot.generation_id FOR UPDATE;
    IF progress.verified_count>snapshot.image_count THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
    IF progress.verified_count=snapshot.image_count THEN
      result:=jsonb_build_object('state','images-complete','generationId',snapshot.generation_id,'imageCount',snapshot.image_count);
    ELSE
      result:=eb_private.fn_backup_image_work(snapshot.generation_id,progress.verified_count+1);
      IF result IS NULL THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
      result:=result||jsonb_build_object('state','image-ready');
    END IF;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_image_verify(target_job uuid,token uuid,fence_value bigint,position_value bigint,target_object uuid,actual_metadata jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_image_progress%ROWTYPE; work jsonb;
BEGIN
  actual_metadata:=eb_private.fn_image_metadata_input(actual_metadata);
  IF position_value IS NULL OR position_value NOT BETWEEN 1 AND 9007199254740991 OR target_object IS NULL THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=(authority->>'generationId')::uuid;
  SELECT * INTO progress FROM eb_private.backup_image_progress WHERE generation_id=snapshot.generation_id FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','image-required'); END IF;
  IF progress.verified_count>snapshot.image_count OR position_value>snapshot.image_count OR position_value>progress.verified_count+1 THEN
    RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  work:=eb_private.fn_backup_image_work(snapshot.generation_id,position_value);
  IF work IS NULL OR work->>'objectId' IS DISTINCT FROM target_object::text OR work->'metadata' IS DISTINCT FROM actual_metadata THEN
    RAISE EXCEPTION 'EB_INVALID_IMAGE' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.object_pins p JOIN public.file_objects f ON f.id=p.object_id
    WHERE p.kind='backup' AND p.generation_id=snapshot.generation_id AND p.object_id=target_object
      AND f.kind='image' AND f.state='confirmed' AND f.budget_id=snapshot.budget_id) THEN
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
    RETURN jsonb_build_object('state','image-required'); END IF;
  BEGIN
    IF position_value=progress.verified_count+1 THEN
      UPDATE eb_private.backup_image_progress SET verified_count=position_value WHERE generation_id=snapshot.generation_id;
    END IF;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN work||jsonb_build_object('state','image-verified');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;
REVOKE ALL ON TABLE eb_private.backup_image_progress FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_image_work(uuid,bigint),eb_private.fn_backup_image_prepare(uuid,uuid,bigint),
  eb_private.fn_backup_image_verify(uuid,uuid,bigint,bigint,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Publication receipts preserve the prior good generation independently of worker retries.
CREATE TABLE eb_private.backup_publications (
  generation_id uuid PRIMARY KEY REFERENCES eb_private.backup_snapshots(generation_id) ON DELETE CASCADE,
  previous_generation_id uuid,
  CHECK (previous_generation_id IS DISTINCT FROM generation_id)
);
ALTER TABLE eb_private.backup_publications ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_backup_publication_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; expires timestamptz;
BEGIN
  -- The shared guard retains identity/job/header locks and validates current ownership
  -- before returning generation-closed. Only committed publication replay may reopen it.
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'generation-closed' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE job_id=target_job;
  IF NOT EXISTS(SELECT 1 FROM public.backup_generations g JOIN eb_private.backup_publications p ON p.generation_id=g.id
    WHERE g.id=snapshot.generation_id AND g.state='published') THEN RETURN authority; END IF;
  SELECT lease_expires_at INTO expires FROM public.jobs WHERE id=target_job;
  IF expires<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  RETURN jsonb_build_object('state','authorized','generationId',snapshot.generation_id,'leaseExpiresAt',expires);
END $function$;

CREATE FUNCTION eb_private.fn_backup_publish(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; generation public.backup_generations%ROWTYPE;
  catalog eb_private.backup_catalog_progress%ROWTYPE; root eb_private.backup_catalog_objects%ROWTYPE;
  previous uuid; prior_snapshot eb_private.backup_snapshots%ROWTYPE; published timestamptz; result jsonb;
BEGIN
  authority:=eb_private.fn_backup_publication_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=(authority->>'generationId')::uuid;
  SELECT * INTO generation FROM public.backup_generations WHERE id=snapshot.generation_id FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF generation.state='published' THEN
    SELECT previous_generation_id INTO previous FROM eb_private.backup_publications WHERE generation_id=generation.id;
    RETURN jsonb_build_object('state','generation-published','generationId',generation.id,'previousGenerationId',previous,
      'root',jsonb_build_object('id',generation.manifest_object_id,'ciphertextBytes',(SELECT byte_size FROM public.file_objects WHERE id=generation.manifest_object_id),'ciphertextSha256',generation.manifest_sha256));
  END IF;
  IF generation.state<>'pending' THEN RETURN jsonb_build_object('state','generation-closed'); END IF;
  SELECT * INTO catalog FROM eb_private.backup_catalog_progress WHERE generation_id=generation.id FOR UPDATE;
  IF NOT FOUND OR catalog.next_position IS NOT NULL THEN IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
    RETURN jsonb_build_object('state','catalog-required'); END IF;
  SELECT * INTO root FROM eb_private.backup_catalog_objects WHERE generation_id=generation.id AND position=0 AND state='verified';
  IF NOT FOUND OR catalog.next_link IS DISTINCT FROM jsonb_build_object('id',root.id,'ciphertextBytes',root.ciphertext_bytes,'ciphertextSha256',root.ciphertext_sha256)
    OR (SELECT count(*) FROM eb_private.backup_catalog_objects WHERE generation_id=generation.id AND state='verified')<>catalog.page_count+1
    OR EXISTS(SELECT 1 FROM eb_private.backup_catalog_objects WHERE generation_id=generation.id AND state IN ('prepared','reserved')) THEN
    RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS(SELECT 1 FROM eb_private.backup_upload_progress WHERE generation_id=generation.id AND cursor_row IS NULL
    AND completed_rows=snapshot.row_count AND completed_bytes=snapshot.byte_count AND part_count>0)
    OR EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE generation_id=generation.id AND state='reserved') THEN
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
    RETURN jsonb_build_object('state','data-required'); END IF;
  IF NOT EXISTS(SELECT 1 FROM eb_private.backup_image_progress WHERE generation_id=generation.id AND verified_count=snapshot.image_count)
    OR (SELECT count(*) FROM public.object_pins p JOIN public.file_objects f ON f.id=p.object_id
      WHERE p.generation_id=generation.id AND p.kind='backup' AND f.kind='image' AND f.state='confirmed' AND f.budget_id=snapshot.budget_id)<>snapshot.image_count THEN
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
    RETURN jsonb_build_object('state','image-required'); END IF;
  SELECT generation_id INTO previous FROM public.backup_current WHERE scope='budget' AND scope_id=snapshot.budget_id FOR UPDATE;
  SELECT * INTO prior_snapshot FROM eb_private.backup_snapshots WHERE generation_id=previous;
  IF FOUND AND (prior_snapshot.source_revision>snapshot.source_revision OR
    (prior_snapshot.source_revision=snapshot.source_revision AND ROW(prior_snapshot.captured_at,prior_snapshot.generation_id)>ROW(snapshot.captured_at,snapshot.generation_id))) THEN
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
    RETURN jsonb_build_object('state','generation-superseded','generationId',generation.id,'currentGenerationId',previous); END IF;
  BEGIN
    published:=date_trunc('milliseconds',clock_timestamp());
    INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at)
      VALUES(root.id,snapshot.budget_id,'archive-part','confirmed','application/octet-stream',root.ciphertext_sha256,root.ciphertext_bytes,published);
    UPDATE public.backup_generations SET state='published',manifest_object_id=root.id,manifest_sha256=root.ciphertext_sha256,
      verified_at=published,published_at=published,version=version+1 WHERE id=generation.id;
    INSERT INTO eb_private.backup_publications(generation_id,previous_generation_id) VALUES(generation.id,previous);
    INSERT INTO public.backup_current(scope,scope_id,generation_id) VALUES('budget',snapshot.budget_id,generation.id)
      ON CONFLICT(scope,scope_id) DO UPDATE SET generation_id=EXCLUDED.generation_id;
    -- Header and plaintext source rows remain until bounded post-publication cleanup.
    -- Prior published metadata, stored ciphertext and image pins remain untouched.
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    result:=jsonb_build_object('state','generation-published','generationId',generation.id,'previousGenerationId',previous,
      'root',jsonb_build_object('id',root.id,'ciphertextBytes',root.ciphertext_bytes,'ciphertextSha256',root.ciphertext_sha256));
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;
REVOKE ALL ON TABLE eb_private.backup_publications FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_publication_authorize(uuid,uuid,bigint),eb_private.fn_backup_publish(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;

-- Internal worker RPC. All operations retain the private current-owner, attempt,
-- cancellation and lease fence; no browser backup job is registered here.
CREATE OR REPLACE FUNCTION public.fn_backup_worker(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text; keys text[]; target uuid; token uuid; fence_value bigint;
  result jsonb; authority jsonb;
BEGIN
  operation:=request->>'operation';
  keys:=CASE operation
    WHEN 'capture' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'context' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'image-prepare' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'publish' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'image-verify' THEN ARRAY['operation','jobId','claimToken','claimFence','position','objectId','metadata']
    WHEN 'catalog-prepare' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'catalog-reserve' THEN ARRAY['operation','jobId','claimToken','claimFence','objectId','ciphertextBytes','ciphertextSha256']
    WHEN 'catalog-verify' THEN ARRAY['operation','jobId','claimToken','claimFence','objectId','ciphertextBytes','ciphertextSha256']
    WHEN 'catalog-abandon' THEN ARRAY['operation','jobId','claimToken','claimFence','objectId']
    WHEN 'read' THEN ARRAY['operation','jobId','claimToken','claimFence','cursor','limitBytes']
    WHEN 'reserve' THEN ARRAY['operation','jobId','claimToken','claimFence','descriptor']
    WHEN 'verify' THEN ARRAY['operation','jobId','claimToken','claimFence','partId','ciphertextBytes','ciphertextSha256']
    WHEN 'abandon' THEN ARRAY['operation','jobId','claimToken','claimFence','partId']
    ELSE NULL END;
  IF keys IS NULL OR NOT eb_private.fn_json_object_shape(request,keys)
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='read' AND (NOT eb_private.fn_json_object_shape(request->'cursor',ARRAY['row','byte'])
    OR NOT eb_private.fn_json_integer_valid(request->'cursor'->'row',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(request->'cursor'->'byte',0,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(request->'limitBytes',1,4194304)) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='reserve' AND NOT eb_private.fn_backup_upload_descriptor_valid(request->'descriptor') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation IN ('verify','abandon') AND NOT eb_private.fn_json_uuid_valid(request->'partId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='verify' AND (NOT eb_private.fn_json_integer_valid(request->'ciphertextBytes',201,4195512)
    OR jsonb_typeof(request->'ciphertextSha256') IS DISTINCT FROM 'string'
    OR request->>'ciphertextSha256' !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation IN ('catalog-reserve','catalog-verify','catalog-abandon') AND NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation IN ('catalog-reserve','catalog-verify') AND (NOT eb_private.fn_json_integer_valid(request->'ciphertextBytes',201,262392)
    OR jsonb_typeof(request->'ciphertextSha256') IS DISTINCT FROM 'string' OR request->>'ciphertextSha256' !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='image-verify' THEN
    IF NOT eb_private.fn_json_uuid_valid(request->'objectId') OR NOT eb_private.fn_json_integer_valid(request->'position',1,9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
    PERFORM eb_private.fn_image_metadata_input(request->'metadata');
  END IF;
  target:=(request->>'jobId')::uuid; token:=(request->>'claimToken')::uuid;
  fence_value:=(request->>'claimFence')::numeric::bigint;
  BEGIN
    CASE operation
      WHEN 'capture' THEN result:=eb_private.fn_backup_snapshot_capture(target,token,fence_value);
      WHEN 'context' THEN result:=eb_private.fn_backup_upload_context(target,token,fence_value);
      WHEN 'read' THEN result:=eb_private.fn_backup_snapshot_read(target,token,fence_value,
        (request->'cursor'->>'row')::numeric::bigint,(request->'cursor'->>'byte')::numeric::bigint,(request->>'limitBytes')::numeric::integer);
      WHEN 'reserve' THEN result:=eb_private.fn_backup_upload_reserve(target,token,fence_value,request->'descriptor');
      WHEN 'verify' THEN result:=eb_private.fn_backup_upload_verify(target,token,fence_value,
        (request->>'partId')::uuid,(request->>'ciphertextBytes')::numeric::bigint,request->>'ciphertextSha256');
      WHEN 'abandon' THEN result:=eb_private.fn_backup_upload_abandon(target,token,fence_value,(request->>'partId')::uuid);
      WHEN 'image-prepare' THEN result:=eb_private.fn_backup_image_prepare(target,token,fence_value);
      WHEN 'image-verify' THEN result:=eb_private.fn_backup_image_verify(target,token,fence_value,(request->>'position')::numeric::bigint,(request->>'objectId')::uuid,request->'metadata');
      WHEN 'publish' THEN result:=eb_private.fn_backup_publish(target,token,fence_value);
      WHEN 'catalog-prepare' THEN result:=eb_private.fn_backup_catalog_prepare(target,token,fence_value);
      WHEN 'catalog-reserve' THEN result:=eb_private.fn_backup_catalog_reserve(target,token,fence_value,(request->>'objectId')::uuid,
        (request->>'ciphertextBytes')::numeric::bigint,request->>'ciphertextSha256');
      WHEN 'catalog-verify' THEN result:=eb_private.fn_backup_catalog_verify(target,token,fence_value,(request->>'objectId')::uuid,
        (request->>'ciphertextBytes')::numeric::bigint,request->>'ciphertextSha256');
      WHEN 'catalog-abandon' THEN result:=eb_private.fn_backup_catalog_abandon(target,token,fence_value,(request->>'objectId')::uuid);
    END CASE;
    IF result->>'state' IN ('snapshot-ready','snapshot-part','upload-context','upload-reserved',
      'upload-pending','upload-verified','upload-abandoned','upload-missing','data-required',
      'catalog-prepared','catalog-reserved','catalog-verified','catalog-abandoned','catalog-missing','catalog-complete',
      'image-ready','image-verified','images-complete','image-required','catalog-required','generation-published','generation-superseded') THEN
      -- Recheck at this outer handoff. A late refusal rolls back any writes made
      -- by the inner operation, including a first capture or receipt transition.
      IF operation='publish' THEN authority:=eb_private.fn_backup_publication_authorize(target,token,fence_value);
      ELSE authority:=eb_private.fn_backup_upload_authorize(target,token,fence_value); END IF;
      IF authority->>'state'='authorized' AND (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN
        authority:=jsonb_build_object('state','lease-lost'); END IF;
      IF authority->>'state'<>'authorized' THEN
        RAISE EXCEPTION 'EB_BACKUP_HANDOFF_REFUSED' USING ERRCODE='P0001'; END IF;
    END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_HANDOFF_REFUSED' THEN RETURN authority; END IF; RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_worker(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_worker(jsonb) TO service_role;
