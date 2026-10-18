-- Images are immutable. Declared metadata is an intent, never proof of stored bytes.
ALTER TABLE public.file_objects ADD CONSTRAINT ck_file_objects_image_extent CHECK (
  kind <> 'image' OR (width <= 16384 AND height <= 16384 AND width::bigint * height::bigint <= 16777216)
);
ALTER TABLE public.upload_staging
  ADD COLUMN request_id uuid NOT NULL DEFAULT public.fn_uuid_v7(),
  ADD COLUMN verified_at timestamptz,
  ADD CONSTRAINT idx_upload_staging_request UNIQUE (actor_id, request_id);

CREATE FUNCTION eb_private.fn_image_metadata_input(input jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
BEGIN
  IF NOT eb_private.fn_json_object_shape(input, ARRAY['mimeType','byteSize','sha256','width','height'])
    OR jsonb_typeof(input->'mimeType') IS DISTINCT FROM 'string'
    OR input->>'mimeType' NOT IN ('image/png','image/jpeg','image/webp')
    OR jsonb_typeof(input->'sha256') IS DISTINCT FROM 'string'
    OR input->>'sha256' !~ '^[a-f0-9]{64}$'
    OR NOT eb_private.fn_json_integer_valid(input->'byteSize',1,2097152)
    OR NOT eb_private.fn_json_integer_valid(input->'width',1,16384)
    OR NOT eb_private.fn_json_integer_valid(input->'height',1,16384) THEN
    RAISE EXCEPTION 'EB_INVALID_IMAGE' USING ERRCODE = '22023';
  END IF;
  IF (input->>'width')::numeric * (input->>'height')::numeric > 16777216 THEN
    RAISE EXCEPTION 'EB_INVALID_IMAGE' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('mimeType',input->>'mimeType','sha256',input->>'sha256',
    'byteSize',(input->>'byteSize')::numeric::bigint,'width',(input->>'width')::numeric::integer,
    'height',(input->>'height')::numeric::integer);
END $function$;

CREATE FUNCTION eb_private.fn_image_json(target_object_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('objectId',f.id,
    'scope',CASE WHEN f.budget_id IS NULL THEN jsonb_build_object('kind','personal')
      ELSE jsonb_build_object('kind','budget','budgetId',f.budget_id) END,
    'metadata',jsonb_build_object('mimeType',f.mime_type,'sha256',f.sha256,
      'byteSize',f.byte_size,'width',f.width,'height',f.height))
  FROM public.file_objects f WHERE f.id=target_object_id AND f.kind='image'
$function$;

CREATE FUNCTION eb_private.fn_file_scope_allowed(actor_id uuid, personal_owner uuid, target_budget uuid, writing boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT (personal_owner=actor_id AND target_budget IS NULL)
    OR (personal_owner IS NULL AND target_budget IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor_id
        AND (NOT writing OR role IN ('edit','owner'))))
$function$;

CREATE FUNCTION eb_private.fn_guard_immutable_file() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $function$
BEGIN
  IF ROW(NEW.id,NEW.owner_user_id,NEW.budget_id,NEW.kind,NEW.mime_type,NEW.sha256,NEW.byte_size,NEW.width,NEW.height,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.owner_user_id,OLD.budget_id,OLD.kind,OLD.mime_type,OLD.sha256,OLD.byte_size,OLD.width,OLD.height,OLD.created_at)
    OR (OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at)
    OR (OLD.state='confirmed' AND NEW.state NOT IN ('confirmed','deleting'))
    OR (OLD.state='deleting' AND NEW.state<>'deleting') THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_FILE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_file_objects_immutable BEFORE UPDATE ON public.file_objects
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_immutable_file();

CREATE FUNCTION public.fn_image_prepare(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; metadata jsonb; scope jsonb; target_budget uuid; personal_owner uuid;
  request_id_value uuid; prior public.upload_staging%ROWTYPE; object_row public.file_objects%ROWTYPE;
  object_json jsonb; written_at timestamptz; expires timestamptz;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','scope','metadata'])
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  request_id_value := (request->>'requestId')::uuid;
  scope := request->'scope';
  IF scope->>'kind'='personal' AND eb_private.fn_json_object_shape(scope,ARRAY['kind']) THEN
    personal_owner := actor;
  ELSIF scope->>'kind'='budget' AND eb_private.fn_json_object_shape(scope,ARRAY['kind','budgetId'])
    AND eb_private.fn_json_uuid_valid(scope->'budgetId') THEN
    target_budget := (scope->>'budgetId')::uuid;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  metadata := eb_private.fn_image_metadata_input(request->'metadata');
  IF NOT COALESCE(eb_private.fn_file_scope_allowed(actor,personal_owner,target_budget,true),false) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO prior FROM public.upload_staging WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    SELECT * INTO object_row FROM public.file_objects WHERE id=prior.object_id FOR UPDATE;
    object_json := eb_private.fn_image_json(object_row.id);
    IF object_json->'scope' IS DISTINCT FROM scope OR object_json->'metadata' IS DISTINCT FROM metadata THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023';
    END IF;
    IF object_row.state='deleting' THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE = 'P0001'; END IF;
    IF object_row.state='pending' AND prior.expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'EB_UPLOAD_EXPIRED' USING ERRCODE = 'P0001';
    END IF;
    RETURN object_json || jsonb_build_object('expiresAt',to_char(prior.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  expires := written_at + interval '15 minutes';
  INSERT INTO public.file_objects(owner_user_id,budget_id,kind,mime_type,sha256,byte_size,width,height,created_at)
    VALUES (personal_owner,target_budget,'image',metadata->>'mimeType',metadata->>'sha256',
      (metadata->>'byteSize')::bigint,(metadata->>'width')::integer,(metadata->>'height')::integer,written_at)
    RETURNING * INTO object_row;
  INSERT INTO public.upload_staging(object_id,actor_id,request_id,expires_at,created_at)
    VALUES (object_row.id,actor,request_id_value,expires,written_at);
  RETURN eb_private.fn_image_json(object_row.id) || jsonb_build_object('expiresAt',to_char(expires AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

-- This predicate is intended only for an operation-restricted Storage INSERT
-- policy. It never grants downloads, overwrites or signed-upload capabilities.
CREATE FUNCTION public.fn_image_upload_allowed(object_name text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_uuid_valid(to_jsonb(object_name)) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.file_objects f JOIN public.upload_staging s ON s.object_id=f.id
    WHERE f.id=object_name::uuid AND f.kind='image' AND f.state='pending' AND s.actor_id=actor
      AND s.expires_at>clock_timestamp()
      AND eb_private.fn_file_scope_allowed(actor,f.owner_user_id,f.budget_id,true));
END $function$;

-- Only the trusted byte-verification worker can attest. It must fetch the
-- immutable stored object, decode it, and compare its entire actual metadata.
CREATE FUNCTION public.fn_image_verify(request jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE metadata jsonb; target uuid; object_row public.file_objects%ROWTYPE; staging public.upload_staging%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId','metadata'])
    OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  metadata := eb_private.fn_image_metadata_input(request->'metadata');
  target := (request->>'objectId')::uuid;
  SELECT * INTO object_row FROM public.file_objects WHERE id=target AND kind='image' FOR UPDATE;
  IF NOT FOUND OR object_row.state<>'pending' THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO staging FROM public.upload_staging WHERE object_id=target;
  IF NOT FOUND OR staging.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_UPLOAD_EXPIRED' USING ERRCODE = 'P0001'; END IF;
  IF NOT eb_private.fn_identity_active(staging.actor_id)
    OR NOT EXISTS (SELECT 1 FROM public.instance_members WHERE user_id=staging.actor_id)
    OR NOT COALESCE(eb_private.fn_file_scope_allowed(staging.actor_id,object_row.owner_user_id,object_row.budget_id,true),false) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501';
  END IF;
  IF eb_private.fn_image_json(target)->'metadata' IS DISTINCT FROM metadata THEN
    RAISE EXCEPTION 'EB_IMAGE_MISMATCH' USING ERRCODE = '22023';
  END IF;
  UPDATE public.upload_staging SET verified_at=COALESCE(verified_at,date_trunc('milliseconds',clock_timestamp())) WHERE object_id=target;
  RETURN true;
END $function$;

CREATE FUNCTION public.fn_image_confirm(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target uuid; object_row public.file_objects%ROWTYPE; staging public.upload_staging%ROWTYPE;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId']) OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  target := (request->>'objectId')::uuid;
  SELECT * INTO object_row FROM public.file_objects WHERE id=target AND kind='image' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO staging FROM public.upload_staging WHERE object_id=target;
  IF NOT FOUND OR staging.actor_id<>actor
    OR NOT COALESCE(eb_private.fn_file_scope_allowed(actor,object_row.owner_user_id,object_row.budget_id,true),false) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501';
  END IF;
  IF object_row.state='deleting' THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE = 'P0001'; END IF;
  IF object_row.state='pending' THEN
    IF staging.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_UPLOAD_EXPIRED' USING ERRCODE = 'P0001'; END IF;
    IF staging.verified_at IS NULL THEN RAISE EXCEPTION 'EB_IMAGE_UNVERIFIED' USING ERRCODE = 'P0001'; END IF;
    UPDATE public.file_objects SET state='confirmed',confirmed_at=date_trunc('milliseconds',clock_timestamp())
      WHERE id=target RETURNING * INTO object_row;
  END IF;
  RETURN eb_private.fn_image_json(target) || jsonb_build_object('confirmedAt',to_char(object_row.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION public.fn_image_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target uuid; object_row public.file_objects%ROWTYPE;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId']) OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  target := (request->>'objectId')::uuid;
  SELECT * INTO object_row FROM public.file_objects WHERE id=target AND kind='image' AND state='confirmed' FOR SHARE;
  IF NOT FOUND OR NOT COALESCE(eb_private.fn_file_scope_allowed(actor,object_row.owner_user_id,object_row.budget_id,false),false) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN eb_private.fn_image_json(target) || jsonb_build_object('confirmedAt',to_char(object_row.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_image_metadata_input(jsonb), eb_private.fn_image_json(uuid),
  eb_private.fn_file_scope_allowed(uuid,uuid,uuid,boolean), eb_private.fn_guard_immutable_file(),
  public.fn_image_prepare(jsonb), public.fn_image_upload_allowed(text), public.fn_image_verify(jsonb),
  public.fn_image_confirm(jsonb), public.fn_image_read(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_image_metadata_input(jsonb), eb_private.fn_image_json(uuid), eb_private.fn_file_scope_allowed(uuid,uuid,uuid,boolean), eb_private.fn_guard_immutable_file(), public.fn_image_prepare(jsonb), public.fn_image_upload_allowed(text), public.fn_image_verify(jsonb), public.fn_image_confirm(jsonb), public.fn_image_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode='local') THEN
    GRANT EXECUTE ON FUNCTION public.fn_image_prepare(jsonb), public.fn_image_confirm(jsonb), public.fn_image_read(jsonb) TO eb_local_app;
  ELSE
    GRANT EXECUTE ON FUNCTION public.fn_image_prepare(jsonb), public.fn_image_upload_allowed(text), public.fn_image_confirm(jsonb), public.fn_image_read(jsonb) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_image_verify(jsonb) TO service_role;
  END IF;
END $privileges$;
