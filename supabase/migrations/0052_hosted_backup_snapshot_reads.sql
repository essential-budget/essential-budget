-- Private immutable reader. The complete generation worker is not yet registered.
CREATE INDEX idx_backup_snapshot_rows_entity_cursor ON eb_private.backup_snapshot_rows(generation_id,entity,ordinal) INCLUDE(byte_size);

CREATE FUNCTION eb_private.fn_backup_snapshot_read(target_job uuid,token uuid,fence_value bigint,cursor_row bigint,cursor_byte bigint,limit_bytes integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; snapshot eb_private.backup_snapshots%ROWTYPE;
  first_entity text; first_size bigint; data bytea; completed bigint;
  last_row bigint; next_byte bigint; last_size bigint; entity_offset bigint; next_value jsonb;
BEGIN
  IF cursor_row IS NULL OR cursor_row NOT BETWEEN 1 AND 9007199254740991
    OR cursor_byte IS NULL OR cursor_byte NOT BETWEEN 0 AND 9007199254740991
    OR limit_bytes IS NULL OR limit_bytes NOT BETWEEN 1 AND 4194304 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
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
  SELECT entity,byte_size INTO first_entity,first_size FROM eb_private.backup_snapshot_rows
    WHERE generation_id=snapshot.generation_id AND ordinal=cursor_row;
  IF NOT FOUND OR cursor_byte>=first_size THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  SELECT COALESCE(sum(byte_size),0)+cursor_byte INTO entity_offset
    FROM eb_private.backup_snapshot_rows WHERE generation_id=snapshot.generation_id
      AND entity=first_entity AND ordinal<cursor_row;
  -- Read bounded metadata first; fetch/decompress payloads only for included rows.
  WITH candidates AS MATERIALIZED (
    SELECT ordinal,byte_size,CASE WHEN ordinal=cursor_row THEN cursor_byte ELSE 0 END AS start_byte
    FROM eb_private.backup_snapshot_rows WHERE generation_id=snapshot.generation_id
      AND entity=first_entity AND ordinal>=cursor_row ORDER BY ordinal LIMIT 256
  ), positions AS (
    SELECT *,COALESCE(sum(byte_size-start_byte) OVER(ORDER BY ordinal ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS preceding_bytes
    FROM candidates
  ), portions AS (
    SELECT ordinal,byte_size,start_byte,LEAST(byte_size-start_byte,limit_bytes-preceding_bytes)::bigint AS take_bytes
    FROM positions WHERE preceding_bytes<limit_bytes
  ) SELECT string_agg(substring(convert_to(r.payload,'UTF8') FROM (p.start_byte+1)::integer FOR p.take_bytes::integer),''::bytea ORDER BY p.ordinal),
      count(*) FILTER(WHERE p.start_byte+p.take_bytes=p.byte_size),max(p.ordinal),
      (array_agg(p.start_byte+p.take_bytes ORDER BY p.ordinal DESC))[1],
      (array_agg(p.byte_size ORDER BY p.ordinal DESC))[1]
    INTO data,completed,last_row,next_byte,last_size
    FROM portions p JOIN eb_private.backup_snapshot_rows r ON r.generation_id=snapshot.generation_id AND r.ordinal=p.ordinal;
  IF data IS NULL OR octet_length(data) NOT BETWEEN 1 AND limit_bytes OR entity_offset>9007199254740991-octet_length(data) THEN
    RAISE EXCEPTION 'EB_SNAPSHOT_INVALID' USING ERRCODE='55000'; END IF;
  IF next_byte=last_size THEN last_row:=last_row+1; next_byte:=0; END IF;
  next_value:=CASE WHEN last_row>snapshot.row_count THEN NULL ELSE jsonb_build_object('row',last_row,'byte',next_byte) END;
  IF job.lease_expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  RETURN jsonb_build_object('state','snapshot-part','generationId',snapshot.generation_id,'entity',first_entity,
    'offset',entity_offset,'rows',completed,'byteCount',octet_length(data),'sha256',encode(sha256(data),'hex'),'bytes',replace(encode(data,'base64'),E'\n',''),
    'recipient',snapshot.recovery_material->>'recipient','next',next_value);
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_snapshot_read(uuid,uuid,bigint,bigint,bigint,integer) FROM PUBLIC,anon,authenticated,service_role;
