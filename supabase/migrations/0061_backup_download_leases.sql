-- Retain request identities after release without retaining a generation forever.
CREATE TABLE eb_private.backup_downloads (
  id uuid PRIMARY KEY DEFAULT public.fn_uuid_v7(),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  generation_id uuid NOT NULL,
  held_generation_id uuid REFERENCES public.backup_generations(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
  expires_at timestamptz NOT NULL,
  UNIQUE(actor_id,request_id),
  CHECK(held_generation_id IS NULL OR held_generation_id=generation_id),
  CHECK(expires_at>created_at)
);
ALTER TABLE eb_private.backup_downloads ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_backup_downloads_generation ON eb_private.backup_downloads(held_generation_id) WHERE held_generation_id IS NOT NULL;
CREATE INDEX idx_backup_downloads_expiry ON eb_private.backup_downloads(expires_at,id) WHERE held_generation_id IS NOT NULL;

-- Projection only; the outer RPC owns current-actor, ownership and clock checks.
CREATE FUNCTION eb_private.fn_backup_download_payload(target_download uuid) RETURNS jsonb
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
  WHERE d.id=target_download
    AND g.state IN ('published','retired') AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL
    AND f.byte_size=c.ciphertext_bytes AND f.sha256=c.ciphertext_sha256 AND g.manifest_sha256=c.ciphertext_sha256
    AND EXISTS(SELECT 1 FROM public.object_pins p WHERE p.kind='download' AND p.download_id=d.id AND p.object_id=f.id AND p.expires_at=d.expires_at);
$function$;

CREATE FUNCTION public.fn_backup_download(request jsonb) RETURNS jsonb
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

CREATE FUNCTION public.fn_backup_download_expire(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE limit_value integer; target_ids uuid[]; count_value bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['limitRows']) OR NOT eb_private.fn_json_integer_valid(request->'limitRows',1,256) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  limit_value:=(request->>'limitRows')::numeric::integer;
  PERFORM eb_private.fn_lock_identity();
  SELECT array_agg(id) INTO target_ids FROM (SELECT id FROM eb_private.backup_downloads WHERE held_generation_id IS NOT NULL AND expires_at<=clock_timestamp()
    ORDER BY expires_at,id LIMIT limit_value FOR UPDATE) q;
  DELETE FROM public.object_pins WHERE kind='download' AND download_id=ANY(target_ids);
  UPDATE eb_private.backup_downloads SET held_generation_id=NULL WHERE id=ANY(target_ids);
  GET DIAGNOSTICS count_value=ROW_COUNT;
  RETURN jsonb_build_object('state','downloads-expired','releasedCount',count_value);
END $function$;
REVOKE ALL ON TABLE eb_private.backup_downloads FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_download_payload(uuid),public.fn_backup_download(jsonb),public.fn_backup_download_expire(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_download(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_backup_download_expire(jsonb) TO service_role;
