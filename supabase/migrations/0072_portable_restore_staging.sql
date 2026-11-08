-- Private authorized staging only. No restored data is visible to live readers.
CREATE FUNCTION eb_private.fn_portable_restore_manifest_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE keys text[]; kinds text[]; field record; total numeric:=0; positive integer:=0; pages bigint; parts bigint; images bigint;
BEGIN
  keys:=ARRAY['format','contentVersion','generationId','createdAt','sourceId','key','firstPage','pageCount','partCount','imageCount','scope','contents'];
  IF value->>'scope'='budget' THEN keys:=keys||'currencyLocked'::text;
  ELSIF value->>'scope' IS DISTINCT FROM 'personal-assets' THEN RETURN false; END IF;
  IF NOT eb_private.fn_json_object_shape(value,keys)
    OR value->'format' IS DISTINCT FROM '"essential-budget-portable-v1"'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'contentVersion',1,1)
    OR NOT eb_private.fn_json_uuid_valid(value->'generationId') OR NOT eb_private.fn_json_uuid_valid(value->'sourceId')
    OR jsonb_typeof(value->'createdAt') IS DISTINCT FROM 'string'
    OR value->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    OR to_char((value->>'createdAt')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>value->>'createdAt'
    OR NOT eb_private.fn_json_object_shape(value->'key',ARRAY['keyId','recipient','identitySha256'])
    OR NOT eb_private.fn_json_uuid_valid(value->'key'->'keyId')
    OR jsonb_typeof(value->'key'->'recipient') IS DISTINCT FROM 'string'
    OR value->'key'->>'recipient' !~ '^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$'
    OR jsonb_typeof(value->'key'->'identitySha256') IS DISTINCT FROM 'string'
    OR value->'key'->>'identitySha256' !~ '^[a-f0-9]{64}$'
    OR NOT eb_private.fn_json_object_shape(value->'firstPage',ARRAY['id','ciphertextBytes','ciphertextSha256'])
    OR NOT eb_private.fn_json_uuid_valid(value->'firstPage'->'id')
    OR NOT eb_private.fn_json_integer_valid(value->'firstPage'->'ciphertextBytes',1,4198400)
    OR jsonb_typeof(value->'firstPage'->'ciphertextSha256') IS DISTINCT FROM 'string'
    OR value->'firstPage'->>'ciphertextSha256' !~ '^[a-f0-9]{64}$'
    OR NOT eb_private.fn_json_integer_valid(value->'pageCount',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(value->'partCount',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(value->'imageCount',0,9007199254740991) THEN RETURN false; END IF;
  SELECT array_agg(key ORDER BY key) INTO kinds FROM jsonb_each(eb_private.fn_portable_row_profile()) p
    WHERE p.value->>'scope' IN ('dual',CASE WHEN fn_portable_restore_manifest_valid.value->>'scope'='budget' THEN 'budget' ELSE 'personal' END);
  IF value->>'scope'='budget' THEN kinds:=kinds||'attribution'::text; END IF;
  IF NOT eb_private.fn_json_object_shape(value->'contents',kinds) THEN RETURN false; END IF;
  FOR field IN SELECT key,v FROM jsonb_each(value->'contents') f(key,v) LOOP
    IF NOT eb_private.fn_json_integer_valid(field.v,0,9007199254740991) THEN RETURN false; END IF;
    total:=total+(field.v#>>'{}')::numeric;
    IF (field.v#>>'{}')::numeric>0 THEN positive:=positive+1; END IF;
  END LOOP;
  IF value->>'scope'='budget' THEN
    IF value->'contents'->'budget'<>'1'::jsonb OR value->'contents'->'budget-guard'<>'1'::jsonb
      OR value->'contents'->'attribution'<>'0'::jsonb
      OR jsonb_typeof(value->'currencyLocked') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
  ELSIF value->'contents'->'user-settings'<>'1'::jsonb THEN RETURN false; END IF;
  pages:=(value->>'pageCount')::numeric::bigint;parts:=(value->>'partCount')::numeric::bigint;images:=(value->>'imageCount')::numeric::bigint;
  RETURN total<=9007199254740991 AND pages>=ceil(parts::numeric/256) AND pages<=parts
    AND 2+pages::numeric+parts<=9007199254740991 AND parts-images>=positive
    AND images=(value->'contents'->>'file-object')::numeric;
EXCEPTION WHEN data_exception THEN RETURN false;
END $function$;

CREATE TABLE eb_private.portable_restore_sessions (
  id uuid PRIMARY KEY DEFAULT public.fn_uuid_v7(),
  actor_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  request_id uuid NOT NULL,
  manifest jsonb NOT NULL CHECK (eb_private.fn_portable_restore_manifest_valid(manifest)),
  state text NOT NULL DEFAULT 'receiving' CHECK (state IN ('receiving','rows-ready','discarding')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 hour',
  UNIQUE(actor_id,request_id)
);
CREATE INDEX idx_portable_restore_expiry ON eb_private.portable_restore_sessions(expires_at,id);
CREATE TABLE eb_private.portable_restore_streams (
  stage_id uuid NOT NULL REFERENCES eb_private.portable_restore_sessions(id) ON DELETE RESTRICT,
  entity text NOT NULL,
  byte_count public.nonnegative_integer NOT NULL DEFAULT 0,
  row_count public.nonnegative_integer NOT NULL DEFAULT 0,
  pending_bytes public.nonnegative_integer NOT NULL DEFAULT 0,
  PRIMARY KEY(stage_id,entity),
  CHECK (row_count<=byte_count AND pending_bytes<=byte_count)
);
CREATE TABLE eb_private.portable_restore_fragments (
  stage_id uuid NOT NULL,
  entity text NOT NULL,
  byte_offset public.nonnegative_integer NOT NULL,
  payload text NOT NULL CHECK (octet_length(payload) BETWEEN 4 AND 87384),
  PRIMARY KEY(stage_id,entity,byte_offset),
  FOREIGN KEY(stage_id,entity) REFERENCES eb_private.portable_restore_streams(stage_id,entity) ON DELETE RESTRICT
);
CREATE TABLE eb_private.portable_restore_rows (
  stage_id uuid NOT NULL,
  entity text NOT NULL,
  ordinal public.positive_integer NOT NULL,
  source_key jsonb NOT NULL CHECK (jsonb_typeof(source_key)='array'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  PRIMARY KEY(stage_id,entity,ordinal),
  UNIQUE(stage_id,entity,source_key),
  FOREIGN KEY(stage_id,entity) REFERENCES eb_private.portable_restore_streams(stage_id,entity) ON DELETE RESTRICT
);
CREATE TABLE eb_private.portable_restore_receipts (
  stage_id uuid NOT NULL,
  entity text NOT NULL,
  byte_offset public.nonnegative_integer NOT NULL,
  byte_count integer NOT NULL CHECK (byte_count BETWEEN 1 AND 65536),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL,
  PRIMARY KEY(stage_id,entity,byte_offset),
  FOREIGN KEY(stage_id,entity) REFERENCES eb_private.portable_restore_streams(stage_id,entity) ON DELETE RESTRICT
);

CREATE FUNCTION eb_private.fn_portable_restore_require(target uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND OR stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF stage.state='discarding' OR stage.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000'; END IF;
  RETURN actor;
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_begin(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; prior jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','manifest'])
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_portable_restore_manifest_valid(request->'manifest') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_require_mutation_actor();
  SELECT id,manifest INTO target,prior FROM eb_private.portable_restore_sessions
    WHERE actor_id=actor AND request_id=(request->>'requestId')::uuid FOR UPDATE;
  IF FOUND THEN
    IF prior<>request->'manifest' THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    PERFORM eb_private.fn_portable_restore_require(target);
    RETURN jsonb_build_object('stageId',target);
  END IF;
  INSERT INTO eb_private.portable_restore_sessions(actor_id,instance_id,request_id,manifest)
    SELECT actor,instance_id,(request->>'requestId')::uuid,request->'manifest' FROM eb_private.identity_state WHERE singleton RETURNING id INTO target;
  INSERT INTO eb_private.portable_restore_streams(stage_id,entity)
    SELECT target,key FROM jsonb_each(request->'manifest'->'contents') WHERE (value#>>'{}')::numeric>0;
  PERFORM eb_private.fn_portable_restore_require(target);
  RETURN jsonb_build_object('stageId',target);
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_append(target uuid,kind text,at_byte bigint,encoded text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE; stream eb_private.portable_restore_streams%ROWTYPE;
  prior eb_private.portable_restore_receipts%ROWTYPE; bytes bytea; digest text; size integer; cursor_value integer:=1; boundary integer;
  prefix bytea; wire jsonb; profile jsonb; source_key_value jsonb; source uuid; ownership text; result jsonb;
BEGIN
  IF target IS NULL OR kind IS NULL OR at_byte IS NULL OR at_byte NOT BETWEEN 0 AND 9007199254740991
    OR encoded IS NULL OR octet_length(encoded) NOT BETWEEN 4 AND 87384 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  bytes:=decode(encoded,'base64');size:=octet_length(bytes);
  IF size NOT BETWEEN 1 AND 65536 OR replace(encode(bytes,'base64'),E'\n','')<>encoded OR at_byte::numeric+size>9007199254740991 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_portable_restore_require(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  SELECT * INTO stream FROM eb_private.portable_restore_streams WHERE stage_id=target AND entity=kind;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  digest:=encode(sha256(bytes),'hex');
  SELECT * INTO prior FROM eb_private.portable_restore_receipts WHERE stage_id=target AND entity=kind AND byte_offset=at_byte;
  IF FOUND THEN
    IF prior.byte_count<>size OR prior.sha256<>digest THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    PERFORM eb_private.fn_portable_restore_require(target);
    RETURN prior.result;
  END IF;
  IF stage.state<>'receiving' OR stream.byte_count<>at_byte THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  source:=(stage.manifest->>'sourceId')::uuid;profile:=eb_private.fn_portable_row_profile()->kind;
  WHILE cursor_value<=size LOOP
    boundary:=position(decode('0a','hex') IN substring(bytes FROM cursor_value));
    IF boundary=0 THEN
      INSERT INTO eb_private.portable_restore_fragments(stage_id,entity,byte_offset,payload)
        VALUES(target,kind,at_byte+cursor_value-1,replace(encode(substring(bytes FROM cursor_value),'base64'),E'\n',''));
      stream.pending_bytes:=stream.pending_bytes+size-cursor_value+1;
      EXIT;
    END IF;
    SELECT COALESCE(string_agg(decode(f.payload,'base64'),''::bytea ORDER BY f.byte_offset),''::bytea) INTO prefix
      FROM eb_private.portable_restore_fragments f WHERE stage_id=target AND entity=kind;
    IF octet_length(prefix)<>stream.pending_bytes THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    wire:=eb_private.fn_portable_row_validate(kind,stage.manifest->>'scope',convert_from(prefix||substring(bytes FROM cursor_value FOR boundary-1),'UTF8'));
    IF stage.manifest->>'scope'='budget' THEN
      IF (kind='budget' AND (wire->>'id')::uuid IS DISTINCT FROM source)
        OR (wire ? 'budget_id' AND (wire->>'budget_id')::uuid IS DISTINCT FROM source)
        OR (profile->>'scope'='dual' AND wire->'owner_user_id'<>'null'::jsonb) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    ELSE
      FOR ownership IN SELECT jsonb_array_elements_text(profile->'ownership') LOOP
        IF (wire->>ownership)::uuid IS DISTINCT FROM source THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      END LOOP;
      IF profile->>'scope'='dual' AND wire->'budget_id'<>'null'::jsonb THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    END IF;
    stream.row_count:=stream.row_count+1;
    IF stream.row_count>(stage.manifest->'contents'->>kind)::numeric THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    SELECT jsonb_agg(wire->k.name ORDER BY k.ordinality) INTO source_key_value
      FROM jsonb_array_elements_text(profile->'key') WITH ORDINALITY AS k(name,ordinality);
    INSERT INTO eb_private.portable_restore_rows(stage_id,entity,ordinal,source_key,payload)
      VALUES(target,kind,stream.row_count,source_key_value,wire);
    DELETE FROM eb_private.portable_restore_fragments WHERE stage_id=target AND entity=kind;
    stream.pending_bytes:=0;cursor_value:=cursor_value+boundary;
  END LOOP;
  UPDATE eb_private.portable_restore_streams SET byte_count=at_byte+size,row_count=stream.row_count,pending_bytes=stream.pending_bytes
    WHERE stage_id=target AND entity=kind;
  result:=jsonb_build_object('stageId',target,'entity',kind,'nextOffset',at_byte+size,'rows',stream.row_count,'pendingBytes',stream.pending_bytes);
  INSERT INTO eb_private.portable_restore_receipts(stage_id,entity,byte_offset,byte_count,sha256,result) VALUES(target,kind,at_byte,size,digest,result);
  PERFORM eb_private.fn_portable_restore_require(target);
  UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=target;
  PERFORM eb_private.fn_portable_restore_require(target);
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation OR not_null_violation OR unique_violation THEN
  IF SQLERRM='EB_DUPLICATE_REQUEST_MISMATCH' THEN RAISE; END IF;
  RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_rows_finish(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE stage eb_private.portable_restore_sessions%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_portable_restore_require(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  IF EXISTS(SELECT 1 FROM jsonb_each(stage.manifest->'contents') f LEFT JOIN eb_private.portable_restore_streams s ON s.stage_id=target AND s.entity=f.key
    WHERE COALESCE(s.row_count,0)<>(f.value#>>'{}')::numeric OR COALESCE(s.pending_bytes,0)<>0)
    OR EXISTS(SELECT 1 FROM eb_private.portable_restore_fragments WHERE stage_id=target) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF stage.manifest->>'scope'='budget' AND NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE stage_id=target AND entity='budget-guard'
    AND payload->'currency_locked'=stage.manifest->'currencyLocked') THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  UPDATE eb_private.portable_restore_sessions SET state='rows-ready' WHERE id=target;
  PERFORM eb_private.fn_portable_restore_require(target);
  RETURN jsonb_build_object('stageId',target,'state','rows-ready');
END $function$;

-- A future service wrapper may invoke expired-only cleanup; it must not expose the flag to clients.
CREATE FUNCTION eb_private.fn_portable_restore_purge(target uuid,expired_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE; relation_name text; remaining integer:=256; removed integer; total integer:=0;
BEGIN
  IF target IS NULL OR expired_only IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF NOT expired_only THEN actor:=eb_private.fn_require_mutation_actor(); END IF;
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','absent','removed',0); END IF;
  IF expired_only THEN
    IF stage.expires_at>clock_timestamp() AND stage.state<>'discarding' THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  ELSIF stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  UPDATE eb_private.portable_restore_sessions SET state='discarding' WHERE id=target;
  FOREACH relation_name IN ARRAY ARRAY['portable_restore_receipts','portable_restore_fragments','portable_restore_rows','portable_restore_streams'] LOOP
    EXIT WHEN remaining=0;
    EXECUTE format('DELETE FROM eb_private.%I WHERE ctid IN (SELECT ctid FROM eb_private.%I WHERE stage_id=$1 LIMIT $2)',relation_name,relation_name) USING target,remaining;
    GET DIAGNOSTICS removed=ROW_COUNT;total:=total+removed;remaining:=remaining-removed;
  END LOOP;
  IF remaining>0 THEN DELETE FROM eb_private.portable_restore_sessions WHERE id=target;total:=total+1; END IF;
  IF NOT expired_only AND eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('state',CASE WHEN remaining>0 THEN 'absent' ELSE 'discarding' END,'removed',total);
END $function$;

DO $private_privileges$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['portable_restore_sessions','portable_restore_streams','portable_restore_fragments','portable_restore_rows','portable_restore_receipts'] LOOP
    EXECUTE format('ALTER TABLE eb_private.%I ENABLE ROW LEVEL SECURITY',relation_name);
    EXECUTE format('REVOKE ALL ON TABLE eb_private.%I FROM PUBLIC,anon,authenticated,service_role',relation_name);
  END LOOP;
END $private_privileges$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_manifest_valid(jsonb),eb_private.fn_portable_restore_require(uuid),
  eb_private.fn_portable_restore_begin(jsonb),eb_private.fn_portable_restore_append(uuid,text,bigint,text),
  eb_private.fn_portable_restore_rows_finish(uuid),eb_private.fn_portable_restore_purge(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
