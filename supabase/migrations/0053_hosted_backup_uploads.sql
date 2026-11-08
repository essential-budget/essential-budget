-- Private durable receipts. Storage transport and generation publication are separate gates.
CREATE TABLE eb_private.backup_upload_progress (
  generation_id uuid PRIMARY KEY REFERENCES eb_private.backup_snapshots(generation_id) ON DELETE CASCADE,
  cursor_row public.positive_integer DEFAULT 1,
  cursor_byte public.nonnegative_integer DEFAULT 0,
  part_count public.nonnegative_integer NOT NULL DEFAULT 0,
  completed_rows public.nonnegative_integer NOT NULL DEFAULT 0,
  completed_bytes public.nonnegative_integer NOT NULL DEFAULT 0,
  CHECK ((cursor_row IS NULL)=(cursor_byte IS NULL))
);
CREATE TABLE eb_private.backup_upload_parts (
  id uuid PRIMARY KEY,
  generation_id uuid NOT NULL REFERENCES eb_private.backup_upload_progress(generation_id) ON DELETE CASCADE,
  position public.positive_integer NOT NULL,
  descriptor jsonb NOT NULL CHECK (jsonb_typeof(descriptor)='object'),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','verified','abandoned')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
  verified_at timestamptz,
  CHECK ((state='verified')=(verified_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_backup_upload_parts_position ON eb_private.backup_upload_parts(generation_id,position) WHERE state<>'abandoned';
CREATE UNIQUE INDEX idx_backup_upload_parts_pending ON eb_private.backup_upload_parts(generation_id) WHERE state='reserved';
ALTER TABLE eb_private.backup_upload_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE eb_private.backup_upload_parts ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_backup_upload_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; snapshot eb_private.backup_snapshots%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token
    OR job.fence IS DISTINCT FROM fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF job.kind<>'backup.generate' OR job.scope_kind<>'budget' OR job.parameters<>'{}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.job_attempts WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF job.cancel_requested_at IS NOT NULL THEN RETURN jsonb_build_object('state','cancelled'); END IF;
  IF NOT eb_private.fn_identity_active(job.actor_id)
    OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=job.actor_id)
    OR NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
      WHERE a.user_id=job.actor_id AND a.budget_id=job.scope_id AND a.role='owner') THEN
    RETURN jsonb_build_object('state','denied'); END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE job_id=job.id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','capture-required'); END IF;
  IF snapshot.budget_id IS DISTINCT FROM job.scope_id OR snapshot.actor_id IS DISTINCT FROM job.actor_id THEN
    RAISE EXCEPTION 'EB_SNAPSHOT_INVALID' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.backup_generations WHERE id=snapshot.generation_id AND state='pending') THEN
    RETURN jsonb_build_object('state','generation-closed'); END IF;
  IF job.lease_expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  RETURN jsonb_build_object('state','authorized','generationId',snapshot.generation_id,'leaseExpiresAt',job.lease_expires_at);
END $function$;

CREATE FUNCTION eb_private.fn_backup_upload_descriptor_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE key text; plain_size bigint; cipher_size bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(value,ARRAY['id','generationId','entity','offset','rows','start','next','plaintextBytes','plaintextSha256','ciphertextBytes','ciphertextSha256'])
    OR NOT eb_private.fn_json_uuid_valid(value->'id') OR NOT eb_private.fn_json_uuid_valid(value->'generationId')
    OR NOT eb_private.fn_json_integer_valid(value->'offset',0,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(value->'rows',0,2048)
    OR NOT eb_private.fn_json_integer_valid(value->'plaintextBytes',1,4194304)
    OR NOT eb_private.fn_json_integer_valid(value->'ciphertextBytes',201,4195512)
    OR jsonb_typeof(value->'entity') IS DISTINCT FROM 'string'
    OR value->>'entity' NOT IN ('budget-guard','access-history','account','bank-account','bank-connection','bank-sync-checkpoint','bank-transaction','budget','category','file-object','flow','history','import-batch','merchant-alias','occurrence-change','package-read','product-mapping','product-name','product-pairing','product-record','receipt-batch','receipt-image','receipt-line','receipt-match-dismissal','receipt-posting-line','receipt-posting','receipt','receipt-sync-proposal','receipt-sync-rule','recipe-image','recipe-ingredient','recipe','schedule-position','schedule','shopping-item','shopping-list','source-identity','transaction') THEN RETURN false; END IF;
  FOREACH key IN ARRAY ARRAY['plaintextSha256','ciphertextSha256'] LOOP
    IF jsonb_typeof(value->key) IS DISTINCT FROM 'string' OR value->>key !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['start','next'] LOOP
    IF key='next' AND value->key='null'::jsonb THEN CONTINUE; END IF;
    IF NOT eb_private.fn_json_object_shape(value->key,ARRAY['row','byte'])
      OR NOT eb_private.fn_json_integer_valid(value->key->'row',1,9007199254740991)
      OR NOT eb_private.fn_json_integer_valid(value->key->'byte',0,9007199254740991) THEN RETURN false; END IF;
  END LOOP;
  plain_size:=(value->>'plaintextBytes')::bigint; cipher_size:=(value->>'ciphertextBytes')::bigint;
  RETURN cipher_size=184+plain_size+16*((plain_size+65535)/65536)
    AND (value->>'offset')::bigint<=9007199254740991-plain_size;
END $function$;

CREATE FUNCTION eb_private.fn_backup_upload_context(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_upload_progress%ROWTYPE;
  pending jsonb; counts jsonb; offsets jsonb; material jsonb; result jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=(authority->>'generationId')::uuid;
  SELECT * INTO progress FROM eb_private.backup_upload_progress WHERE generation_id=snapshot.generation_id;
  SELECT jsonb_build_object('position',position,'descriptor',descriptor) INTO pending
    FROM eb_private.backup_upload_parts WHERE generation_id=snapshot.generation_id AND state='reserved';
  SELECT COALESCE(jsonb_object_agg(entity,n),'{}') INTO counts FROM (
    SELECT entity,count(*) AS n FROM eb_private.backup_snapshot_rows WHERE generation_id=snapshot.generation_id GROUP BY entity) q;
  SELECT COALESCE(jsonb_object_agg(entity,n),'{}') INTO offsets FROM (
    SELECT descriptor->>'entity' AS entity,sum((descriptor->>'plaintextBytes')::bigint) AS n
    FROM eb_private.backup_upload_parts WHERE generation_id=snapshot.generation_id AND state='verified' GROUP BY descriptor->>'entity') q;
  material:=snapshot.recovery_material;
  result:=jsonb_build_object('state','upload-context','generationId',snapshot.generation_id,'sourceId',snapshot.budget_id,
    'sourceRevision',snapshot.source_revision,'currencyLocked',snapshot.currency_locked,
    'capturedAt',to_char(snapshot.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'material',jsonb_build_object('format',material->'format','keyId',material->'keyId','recipient',material->'recipient',
      'encryptedIdentity',material->'encryptedIdentity','identitySha256',material->'identitySha256'),
    'rowCount',snapshot.row_count,'byteCount',snapshot.byte_count,'imageCount',snapshot.image_count,'contents',counts,'offsets',offsets,
    'cursor',CASE WHEN progress.generation_id IS NULL THEN jsonb_build_object('row',1,'byte',0)
      WHEN progress.cursor_row IS NULL THEN NULL ELSE jsonb_build_object('row',progress.cursor_row,'byte',progress.cursor_byte) END,
    'partCount',COALESCE(progress.part_count,0),'completedRows',COALESCE(progress.completed_rows,0),
    'completedBytes',COALESCE(progress.completed_bytes,0),'pending',pending);
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  RETURN result;
END $function$;

CREATE FUNCTION eb_private.fn_backup_upload_reserve(target_job uuid,token uuid,fence_value bigint,request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; generation uuid; prior eb_private.backup_upload_parts%ROWTYPE; progress eb_private.backup_upload_progress%ROWTYPE;
  piece jsonb; cursor_value jsonb; data bytea:=''::bytea; rows_value bigint:=0; wanted integer; position_value bigint;
BEGIN
  IF NOT eb_private.fn_backup_upload_descriptor_valid(request) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  generation:=(authority->>'generationId')::uuid;
  IF (request->>'generationId')::uuid<>generation THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  SELECT * INTO prior FROM eb_private.backup_upload_parts WHERE id=(request->>'id')::uuid;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF FOUND THEN
    IF prior.generation_id<>generation OR prior.descriptor<>request THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('state','upload-'||prior.state,'position',prior.position,'descriptor',prior.descriptor);
  END IF;
  SELECT * INTO prior FROM eb_private.backup_upload_parts WHERE generation_id=generation AND state='reserved';
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF FOUND THEN RETURN jsonb_build_object('state','upload-pending','position',prior.position,'descriptor',prior.descriptor); END IF;
  SELECT * INTO progress FROM eb_private.backup_upload_progress WHERE generation_id=generation FOR UPDATE;
  cursor_value:=CASE WHEN NOT FOUND THEN jsonb_build_object('row',1,'byte',0)
    WHEN progress.cursor_row IS NULL THEN NULL ELSE jsonb_build_object('row',progress.cursor_row,'byte',progress.cursor_byte) END;
  IF cursor_value IS DISTINCT FROM request->'start' THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  wanted:=(request->>'plaintextBytes')::integer;
  -- Reconstruct at most the same eight bounded pieces, using the authoritative immutable reader.
  FOR attempt IN 1..8 LOOP
    piece:=eb_private.fn_backup_snapshot_read(target_job,token,fence_value,
      (cursor_value->>'row')::bigint,(cursor_value->>'byte')::bigint,wanted-octet_length(data));
    IF piece->>'state'<>'snapshot-part' THEN RETURN piece; END IF;
    IF piece->>'entity'<>request->>'entity' OR (attempt=1 AND piece->'offset'<>request->'offset') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
    data:=data||decode(piece->>'bytes','base64'); rows_value:=rows_value+(piece->>'rows')::bigint; cursor_value:=piece->'next';
    EXIT WHEN octet_length(data)=wanted;
    IF cursor_value='null'::jsonb THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF octet_length(data)<>wanted OR encode(sha256(data),'hex')<>request->>'plaintextSha256'
    OR rows_value<>(request->>'rows')::bigint OR cursor_value IS DISTINCT FROM request->'next' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  BEGIN
    INSERT INTO eb_private.backup_upload_progress(generation_id) VALUES(generation) ON CONFLICT DO NOTHING;
    position_value:=COALESCE(progress.part_count,0)+1;
    INSERT INTO eb_private.backup_upload_parts(id,generation_id,position,descriptor)
      VALUES((request->>'id')::uuid,generation,position_value,request);
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN jsonb_build_object('state','upload-reserved','position',position_value,'descriptor',request);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_upload_verify(target_job uuid,token uuid,fence_value bigint,part_id uuid,actual_bytes bigint,actual_sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; part eb_private.backup_upload_parts%ROWTYPE; progress eb_private.backup_upload_progress%ROWTYPE; cursor_value jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO part FROM eb_private.backup_upload_parts WHERE id=part_id AND generation_id=(authority->>'generationId')::uuid FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','upload-missing'); END IF;
  IF actual_bytes IS DISTINCT FROM (part.descriptor->>'ciphertextBytes')::bigint
    OR actual_sha256 IS DISTINCT FROM part.descriptor->>'ciphertextSha256' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF part.state<>'reserved' THEN RETURN jsonb_build_object('state','upload-'||part.state,'position',part.position,'descriptor',part.descriptor); END IF;
  SELECT * INTO progress FROM eb_private.backup_upload_progress WHERE generation_id=part.generation_id FOR UPDATE;
  cursor_value:=CASE WHEN progress.cursor_row IS NULL THEN NULL ELSE jsonb_build_object('row',progress.cursor_row,'byte',progress.cursor_byte) END;
  IF cursor_value IS DISTINCT FROM part.descriptor->'start' OR part.position<>progress.part_count+1 THEN
    RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  BEGIN
    UPDATE eb_private.backup_upload_parts SET state='verified',verified_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=part.id;
    UPDATE eb_private.backup_upload_progress SET cursor_row=(part.descriptor->'next'->>'row')::bigint,
      cursor_byte=(part.descriptor->'next'->>'byte')::bigint,part_count=part_count+1,
      completed_rows=completed_rows+(part.descriptor->>'rows')::bigint,
      completed_bytes=completed_bytes+(part.descriptor->>'plaintextBytes')::bigint WHERE generation_id=part.generation_id;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN jsonb_build_object('state','upload-verified','position',part.position,'descriptor',part.descriptor);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_upload_abandon(target_job uuid,token uuid,fence_value bigint,part_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; part eb_private.backup_upload_parts%ROWTYPE;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO part FROM eb_private.backup_upload_parts WHERE id=part_id AND generation_id=(authority->>'generationId')::uuid FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','upload-missing'); END IF;
  IF part.state<>'reserved' THEN RETURN jsonb_build_object('state','upload-'||part.state,'position',part.position,'descriptor',part.descriptor); END IF;
  BEGIN
    UPDATE eb_private.backup_upload_parts SET state='abandoned' WHERE id=part.id;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN jsonb_build_object('state','upload-abandoned','position',part.position,'descriptor',part.descriptor);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;
REVOKE ALL ON TABLE eb_private.backup_upload_progress,eb_private.backup_upload_parts FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_upload_authorize(uuid,uuid,bigint),eb_private.fn_backup_upload_descriptor_valid(jsonb),
  eb_private.fn_backup_upload_context(uuid,uuid,bigint),eb_private.fn_backup_upload_reserve(uuid,uuid,bigint,jsonb),
  eb_private.fn_backup_upload_verify(uuid,uuid,bigint,uuid,bigint,text),eb_private.fn_backup_upload_abandon(uuid,uuid,bigint,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
