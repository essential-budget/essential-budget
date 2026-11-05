-- Immutable on-demand personal export. Financial rows and preferences remain untouched.
CREATE TABLE eb_private.personal_export_sessions (
  id uuid PRIMARY KEY DEFAULT public.fn_uuid_v7(),
  actor_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 hour',
  state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','discarding')),
  row_count public.nonnegative_integer NOT NULL DEFAULT 0,
  byte_count public.nonnegative_integer NOT NULL DEFAULT 0,
  image_count public.nonnegative_integer NOT NULL DEFAULT 0,
  contents jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(contents)='object'),
  CHECK(expires_at>captured_at)
);
CREATE TABLE eb_private.personal_export_rows (
  export_id uuid NOT NULL REFERENCES eb_private.personal_export_sessions(id) ON DELETE RESTRICT,
  ordinal public.positive_integer NOT NULL,
  entity text NOT NULL CHECK(entity IN ('user-settings','user-budget-sort','user-theme','icon-set','icon-set-item','user-icon-override','product-record','product-pairing','product-name','notification-preferences','notification-kind-preferences','notification','file-object')),
  record_key jsonb NOT NULL CHECK(jsonb_typeof(record_key)='array' AND jsonb_array_length(record_key) BETWEEN 1 AND 3),
  payload text NOT NULL CHECK(right(payload,1)=E'\n'),
  byte_size bigint GENERATED ALWAYS AS (octet_length(payload)::bigint) STORED,
  PRIMARY KEY(export_id,ordinal),
  UNIQUE(export_id,entity,record_key)
);
CREATE INDEX idx_personal_export_rows_entity_cursor ON eb_private.personal_export_rows(export_id,entity,ordinal) INCLUDE(byte_size);
-- Minimal durable replay identities outlive bounded snapshot disposal.
CREATE TABLE eb_private.personal_export_receipts (
  actor_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  request_id uuid NOT NULL,
  export_id uuid NOT NULL UNIQUE,
  input_sha256 text NOT NULL CHECK(input_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
  PRIMARY KEY(actor_id,instance_id,request_id)
);
ALTER TABLE eb_private.personal_export_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eb_private.personal_export_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE eb_private.personal_export_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eb_private.personal_export_sessions,eb_private.personal_export_rows,eb_private.personal_export_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_personal_export_require(target uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid;stage eb_private.personal_export_sessions%ROWTYPE;
BEGIN
  actor:=eb_private.fn_require_restore_actor();
  SELECT * INTO stage FROM eb_private.personal_export_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND OR stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF stage.state<>'active' OR stage.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN actor;
END $function$;

CREATE FUNCTION eb_private.fn_personal_export_context(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE stage eb_private.personal_export_sessions%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_personal_export_require(target);
  SELECT * INTO STRICT stage FROM eb_private.personal_export_sessions WHERE id=target;
  RETURN jsonb_build_object('exportId',stage.id,'sourceId',stage.actor_id,'scope','personal-assets',
    'capturedAt',to_char(stage.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(stage.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'rowCount',stage.row_count,'byteCount',stage.byte_count,'imageCount',stage.image_count,'contents',stage.contents);
END $function$;

CREATE FUNCTION eb_private.fn_personal_export_capture(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;request_id_value uuid;fingerprint text;target uuid;device jsonb;
  prior eb_private.personal_export_receipts%ROWTYPE;deadline timestamptz;pinned bigint;expected_images bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','requestId','devicePreferences'])
    OR request->>'operation' IS DISTINCT FROM 'begin' OR NOT eb_private.fn_json_uuid_valid(request->'requestId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_require_restore_actor();
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  request_id_value:=(request->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to((request||jsonb_build_object('requestId',request_id_value))::text,'UTF8')),'hex');
  SELECT * INTO prior FROM eb_private.personal_export_receipts WHERE actor_id=actor AND instance_id=instance AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN jsonb_build_object('operation','begin','requestId',request_id_value,'exportId',prior.export_id);
  END IF;
  device:=CASE WHEN request->'devicePreferences'='null'::jsonb THEN NULL ELSE request->'devicePreferences' END;
  INSERT INTO eb_private.personal_export_sessions(actor_id,instance_id) VALUES(actor,instance) RETURNING id,expires_at INTO target,deadline;
  INSERT INTO eb_private.personal_export_rows(export_id,ordinal,entity,record_key,payload)
    SELECT target,row_number() OVER(ORDER BY item->>'entity',item->'recordKey'),item->>'entity',item->'recordKey',item->>'payload'
      FROM eb_private.fn_personal_export_source(device) item;
  UPDATE eb_private.personal_export_sessions SET
    row_count=(SELECT count(*) FROM eb_private.personal_export_rows WHERE export_id=target),
    byte_count=(SELECT COALESCE(sum(byte_size),0) FROM eb_private.personal_export_rows WHERE export_id=target),
    image_count=(SELECT count(*) FROM eb_private.personal_export_rows WHERE export_id=target AND entity='file-object'),
    contents=(SELECT jsonb_object_agg(kind,(SELECT count(*) FROM eb_private.personal_export_rows WHERE export_id=target AND entity=kind))
      FROM unnest(ARRAY['user-settings','user-budget-sort','user-theme','icon-set','icon-set-item','user-icon-override','product-record','product-pairing','product-name','notification-preferences','notification-kind-preferences','notification','file-object']) kind)
    WHERE id=target RETURNING image_count INTO expected_images;
  INSERT INTO public.object_pins(object_id,kind,download_id,expires_at)
    SELECT f.id,'download',target,deadline FROM eb_private.personal_export_rows r JOIN public.file_objects f ON f.id=(r.payload::jsonb->>'id')::uuid
    WHERE r.export_id=target AND r.entity='file-object' AND f.owner_user_id=actor AND f.budget_id IS NULL AND f.kind='image' AND f.state='confirmed'
      AND f.sha256=r.payload::jsonb->>'sha256' AND f.byte_size=(r.payload::jsonb->>'byte_size')::bigint
      AND f.mime_type=r.payload::jsonb->>'mime_type' AND f.width=(r.payload::jsonb->>'width')::integer AND f.height=(r.payload::jsonb->>'height')::integer;
  GET DIAGNOSTICS pinned=ROW_COUNT;
  IF pinned<>expected_images THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE='P0001';END IF;
  INSERT INTO eb_private.personal_export_receipts(actor_id,instance_id,request_id,export_id,input_sha256)
    VALUES(actor,instance,request_id_value,target,fingerprint);
  IF eb_private.fn_personal_export_require(target) IS DISTINCT FROM actor OR deadline<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN jsonb_build_object('operation','begin','requestId',request_id_value,'exportId',target);
END $function$;

CREATE FUNCTION eb_private.fn_personal_export_read(target uuid,cursor_row bigint,cursor_byte bigint,limit_bytes integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE stage eb_private.personal_export_sessions%ROWTYPE;first_entity text;first_size bigint;data bytea;completed bigint;
  last_row bigint;next_byte bigint;last_size bigint;entity_offset bigint;next_value jsonb;
BEGIN
  IF cursor_row IS NULL OR cursor_row NOT BETWEEN 1 AND 9007199254740991
    OR cursor_byte IS NULL OR cursor_byte NOT BETWEEN 0 AND 9007199254740991
    OR limit_bytes IS NULL OR limit_bytes NOT BETWEEN 1 AND 4194304 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_personal_export_require(target);
  SELECT * INTO STRICT stage FROM eb_private.personal_export_sessions WHERE id=target;
  SELECT entity,byte_size INTO first_entity,first_size FROM eb_private.personal_export_rows WHERE export_id=target AND ordinal=cursor_row;
  IF NOT FOUND OR cursor_byte>=first_size THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT COALESCE(sum(byte_size),0)+cursor_byte INTO entity_offset FROM eb_private.personal_export_rows
    WHERE export_id=target AND entity=first_entity AND ordinal<cursor_row;
  WITH candidates AS MATERIALIZED (
    SELECT ordinal,byte_size,CASE WHEN ordinal=cursor_row THEN cursor_byte ELSE 0 END AS start_byte
    FROM eb_private.personal_export_rows WHERE export_id=target AND entity=first_entity AND ordinal>=cursor_row ORDER BY ordinal LIMIT 256
  ), positions AS (
    SELECT *,COALESCE(sum(byte_size-start_byte) OVER(ORDER BY ordinal ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS preceding_bytes FROM candidates
  ), portions AS (
    SELECT ordinal,byte_size,start_byte,LEAST(byte_size-start_byte,limit_bytes-preceding_bytes)::bigint AS take_bytes FROM positions WHERE preceding_bytes<limit_bytes
  ) SELECT string_agg(substring(convert_to(r.payload,'UTF8') FROM (p.start_byte+1)::integer FOR p.take_bytes::integer),''::bytea ORDER BY p.ordinal),
      count(*) FILTER(WHERE p.start_byte+p.take_bytes=p.byte_size),max(p.ordinal),
      (array_agg(p.start_byte+p.take_bytes ORDER BY p.ordinal DESC))[1],(array_agg(p.byte_size ORDER BY p.ordinal DESC))[1]
    INTO data,completed,last_row,next_byte,last_size
    FROM portions p JOIN eb_private.personal_export_rows r ON r.export_id=target AND r.ordinal=p.ordinal;
  IF data IS NULL OR octet_length(data) NOT BETWEEN 1 AND limit_bytes OR entity_offset>9007199254740991-octet_length(data) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='55000';END IF;
  IF next_byte=last_size THEN last_row:=last_row+1;next_byte:=0;END IF;
  next_value:=CASE WHEN last_row>stage.row_count THEN NULL ELSE jsonb_build_object('row',last_row,'byte',next_byte) END;
  PERFORM eb_private.fn_personal_export_require(target);
  IF stage.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN jsonb_build_object('operation','read','exportId',target,'entity',first_entity,'offset',entity_offset,'rows',completed,
    'byteCount',octet_length(data),'sha256',encode(sha256(data),'hex'),'bytes',replace(encode(data,'base64'),E'\n',''),'next',next_value);
END $function$;

CREATE FUNCTION eb_private.fn_personal_export_purge(target uuid,expired_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid;stage eb_private.personal_export_sessions%ROWTYPE;remaining integer:=256;removed integer;total integer:=0;
BEGIN
  IF target IS NULL OR expired_only IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();
  IF NOT expired_only THEN
    actor:=eb_private.fn_require_restore_actor();
    IF NOT EXISTS(SELECT 1 FROM eb_private.personal_export_receipts WHERE export_id=target AND actor_id=actor
      AND instance_id=(SELECT instance_id FROM eb_private.identity_state WHERE singleton)) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  END IF;
  SELECT * INTO stage FROM eb_private.personal_export_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','absent','removed',0);END IF;
  IF expired_only THEN
    IF stage.expires_at>clock_timestamp() AND stage.state<>'discarding' THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  ELSIF stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  UPDATE eb_private.personal_export_sessions SET state='discarding' WHERE id=target;
  DELETE FROM public.object_pins WHERE id IN (SELECT id FROM public.object_pins WHERE kind='download' AND download_id=target LIMIT remaining);
  GET DIAGNOSTICS removed=ROW_COUNT;remaining:=remaining-removed;total:=total+removed;
  IF remaining>0 THEN
    DELETE FROM eb_private.personal_export_rows WHERE (export_id,ordinal) IN (SELECT export_id,ordinal FROM eb_private.personal_export_rows WHERE export_id=target LIMIT remaining);
    GET DIAGNOSTICS removed=ROW_COUNT;remaining:=remaining-removed;total:=total+removed;
  END IF;
  IF remaining>0 THEN DELETE FROM eb_private.personal_export_sessions WHERE id=target;total:=total+1;END IF;
  IF NOT expired_only AND eb_private.fn_require_restore_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('state',CASE WHEN remaining>0 THEN 'absent' ELSE 'discarding' END,'removed',total);
END $function$;

CREATE FUNCTION public.fn_personal_export(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text;target uuid;actor uuid;original_deadline timestamptz;new_deadline timestamptz;result jsonb;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR jsonb_typeof(request->'operation') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  operation:=request->>'operation';
  IF operation='begin' THEN RETURN eb_private.fn_personal_export_capture(request);END IF;
  IF NOT eb_private.fn_json_uuid_valid(request->'exportId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'exportId')::uuid;
  IF operation='read' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','exportId','cursor','limitBytes'])
      OR NOT eb_private.fn_json_object_shape(request->'cursor',ARRAY['row','byte'])
      OR NOT eb_private.fn_json_integer_valid(request->'cursor'->'row',1,9007199254740991)
      OR NOT eb_private.fn_json_integer_valid(request->'cursor'->'byte',0,9007199254740991)
      OR NOT eb_private.fn_json_integer_valid(request->'limitBytes',1,4194304) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    RETURN eb_private.fn_personal_export_read(target,(request->'cursor'->>'row')::bigint,(request->'cursor'->>'byte')::bigint,(request->>'limitBytes')::integer);
  END IF;
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','exportId']) OR operation NOT IN ('context','renew','discard') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF operation='discard' THEN RETURN eb_private.fn_personal_export_purge(target,false)||jsonb_build_object('operation',operation,'exportId',target);END IF;
  actor:=eb_private.fn_personal_export_require(target);
  IF operation='renew' THEN
    SELECT expires_at INTO original_deadline FROM eb_private.personal_export_sessions WHERE id=target;
    new_deadline:=clock_timestamp()+interval '1 hour';
    UPDATE eb_private.personal_export_sessions SET expires_at=new_deadline WHERE id=target;
    UPDATE public.object_pins SET expires_at=new_deadline WHERE kind='download' AND download_id=target;
  END IF;
  result:=eb_private.fn_personal_export_context(target)||jsonb_build_object('operation',operation);
  IF eb_private.fn_personal_export_require(target) IS DISTINCT FROM actor OR original_deadline<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result;
END $function$;

-- Reuse scheduled staging disposal and its fixed response contract for both recovery directions.
CREATE OR REPLACE FUNCTION public.fn_portable_restore_housekeeping(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid;family text;
BEGIN
  IF request IS DISTINCT FROM '{"limitRows":256}'::jsonb THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT q.id,q.family INTO target,family FROM (
    SELECT id,expires_at,'restore'::text AS family FROM eb_private.portable_restore_sessions WHERE state='discarding' OR expires_at<=clock_timestamp()
    UNION ALL
    SELECT id,expires_at,'personal-export'::text AS family FROM eb_private.personal_export_sessions WHERE state='discarding' OR expires_at<=clock_timestamp()
  ) q ORDER BY q.expires_at,q.id,q.family LIMIT 1;
  IF target IS NULL THEN RETURN jsonb_build_object('state','idle','removed',0);END IF;
  IF family='restore' THEN RETURN eb_private.fn_portable_restore_purge(target,true);END IF;
  RETURN eb_private.fn_personal_export_purge(target,true);
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_personal_export_require(uuid),eb_private.fn_personal_export_context(uuid),eb_private.fn_personal_export_capture(jsonb),
  eb_private.fn_personal_export_read(uuid,bigint,bigint,integer),eb_private.fn_personal_export_purge(uuid,boolean),public.fn_personal_export(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_personal_export(jsonb) TO authenticated;
