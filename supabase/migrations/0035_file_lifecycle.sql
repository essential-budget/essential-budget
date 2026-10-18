-- All reference writers lock identity before files. A shared row lock conflicts
-- with the non-key state transition; a foreign-key key-share lock alone does not.
CREATE FUNCTION eb_private.fn_guard_file_reference() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE field_name text; target uuid; target_row public.file_objects%ROWTYPE;
BEGIN
  FOR field_name IN SELECT unnest(TG_ARGV) LOOP
    target := (to_jsonb(NEW)->>field_name)::uuid;
    IF target IS NULL THEN CONTINUE; END IF;
    SELECT * INTO target_row FROM public.file_objects WHERE id=target FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE='23503'; END IF;
    IF target_row.state<>'confirmed' THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE='P0001'; END IF;
  END LOOP;
  RETURN NEW;
END $function$;

CREATE FUNCTION eb_private.fn_file_referenced(target uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.receipt_images WHERE object_id=target)
    OR EXISTS (SELECT 1 FROM public.receipts WHERE thumbnail_id=target OR source_document_id=target)
    OR EXISTS (SELECT 1 FROM public.recipe_images WHERE object_id=target)
    OR EXISTS (SELECT 1 FROM public.product_records WHERE photo_id=target)
    OR EXISTS (SELECT 1 FROM public.icon_set_items WHERE object_id=target)
    OR EXISTS (SELECT 1 FROM public.user_icon_overrides WHERE object_id=target)
    OR EXISTS (SELECT 1 FROM public.backup_generations WHERE manifest_object_id=target)
    OR EXISTS (SELECT 1 FROM public.object_pins WHERE object_id=target AND (expires_at IS NULL OR expires_at>clock_timestamp()))
$function$;

CREATE FUNCTION eb_private.fn_guard_file_retirement() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF NEW.state='deleting' AND OLD.state<>'deleting' AND eb_private.fn_file_referenced(OLD.id) THEN
    RAISE EXCEPTION 'EB_FILE_IN_USE' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $function$;

CREATE TRIGGER tr_file_objects_00_lock BEFORE UPDATE OR DELETE ON public.file_objects
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_file_objects_retirement BEFORE UPDATE OF state ON public.file_objects
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_retirement();
DO $references$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['receipt_images','receipts','recipe_images','product_records','icon_set_items','user_icon_overrides','backup_generations','object_pins'] LOOP
    EXECUTE format('CREATE TRIGGER tr_file_reference_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement()',relation_name);
  END LOOP;
END $references$;
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.receipt_images FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('object_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.receipts FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('thumbnail_id','source_document_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.recipe_images FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('object_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.product_records FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('photo_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.icon_set_items FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('object_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.user_icon_overrides FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('object_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.backup_generations FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('manifest_object_id');
CREATE TRIGGER tr_file_reference BEFORE INSERT OR UPDATE ON public.object_pins FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_file_reference('object_id');

CREATE FUNCTION public.fn_image_pin(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE image jsonb; pin uuid; written_at timestamptz; expires timestamptz;
BEGIN
  -- The read retains its current-user identity and file locks through this write.
  image := public.fn_image_read(request);
  pin := public.fn_uuid_v7();
  written_at := date_trunc('milliseconds',clock_timestamp());
  expires := written_at+interval '2 minutes';
  INSERT INTO public.object_pins(id,object_id,kind,download_id,created_at,expires_at)
    VALUES (pin,(image->>'objectId')::uuid,'download',pin,written_at,expires);
  RETURN jsonb_build_object('image',image,'pinId',pin,'pinExpiresAt',to_char(expires AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION public.fn_image_retire(request jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target uuid; image public.file_objects%ROWTYPE;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId']) OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  target := (request->>'objectId')::uuid;
  SELECT * INTO image FROM public.file_objects WHERE id=target AND kind='image' FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(eb_private.fn_file_scope_allowed(actor,image.owner_user_id,image.budget_id,true),false)
    OR (image.confirmed_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.upload_staging WHERE object_id=target AND actor_id=actor)) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF image.state='deleting' THEN RETURN true; END IF;
  UPDATE public.file_objects SET state='deleting' WHERE id=target;
  INSERT INTO public.pending_object_deletions(object_id) VALUES (target) ON CONFLICT (object_id) DO NOTHING;
  RETURN true;
END $function$;

ALTER TABLE public.pending_object_deletions ADD COLUMN claim_id uuid, ADD COLUMN lease_expires_at timestamptz,
  ADD CONSTRAINT ck_object_deletions_lease CHECK ((claim_id IS NULL)=(lease_expires_at IS NULL));

CREATE FUNCTION public.fn_image_cleanup_claim() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE image public.file_objects%ROWTYPE; work public.pending_object_deletions%ROWTYPE; claimed jsonb := '[]'; claim uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  -- Retiring an expired intent also makes any delayed upload unreadable. Hosted
  -- reconciliation catches metadata arriving after an earlier delete completed.
  FOR image IN SELECT f.* FROM public.file_objects f JOIN public.upload_staging s ON s.object_id=f.id
    WHERE f.kind='image' AND f.state='pending' AND s.expires_at<=clock_timestamp()
    ORDER BY s.expires_at,f.id LIMIT 20 FOR UPDATE OF f LOOP
    UPDATE public.file_objects SET state='deleting' WHERE id=image.id;
    INSERT INTO public.pending_object_deletions(object_id) VALUES (image.id) ON CONFLICT (object_id) DO NOTHING;
  END LOOP;
  DELETE FROM public.object_pins WHERE id IN (SELECT id FROM public.object_pins
    WHERE expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT 1000);
  FOR work IN SELECT d.* FROM public.pending_object_deletions d JOIN public.file_objects f ON f.id=d.object_id
    WHERE f.kind='image' AND f.state='deleting' AND d.attempts<8 AND d.next_attempt_at<=clock_timestamp()
      AND (d.lease_expires_at IS NULL OR d.lease_expires_at<=clock_timestamp())
    ORDER BY d.next_attempt_at,d.object_id LIMIT 20 FOR UPDATE OF d LOOP
    claim := public.fn_uuid_v7();
    UPDATE public.pending_object_deletions SET claim_id=claim,lease_expires_at=clock_timestamp()+interval '5 minutes',attempts=attempts+1 WHERE object_id=work.object_id;
    claimed := claimed || jsonb_build_array(jsonb_build_object('objectId',work.object_id,'claimId',claim));
  END LOOP;
  RETURN claimed;
END $function$;

CREATE FUNCTION public.fn_image_cleanup_finish(request jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE target uuid; claim uuid; work public.pending_object_deletions%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId','claimId','result'])
    OR NOT eb_private.fn_json_uuid_valid(request->'objectId') OR NOT eb_private.fn_json_uuid_valid(request->'claimId')
    OR jsonb_typeof(request->'result') IS DISTINCT FROM 'string'
    OR request->>'result' NOT IN ('deleted','retry') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  target := (request->>'objectId')::uuid; claim := (request->>'claimId')::uuid;
  SELECT d.* INTO work FROM public.pending_object_deletions d WHERE object_id=target
    AND EXISTS (SELECT 1 FROM public.file_objects f WHERE f.id=target AND f.kind='image' AND f.state='deleting') FOR UPDATE;
  IF NOT FOUND OR work.claim_id IS DISTINCT FROM claim OR work.lease_expires_at<=clock_timestamp() THEN RETURN false; END IF;
  IF request->>'result'='deleted' THEN
    DELETE FROM public.pending_object_deletions WHERE object_id=target;
  ELSE
    UPDATE public.pending_object_deletions SET claim_id=NULL,lease_expires_at=NULL,last_error_code='storage_unavailable',
      next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,30*power(2,least(work.attempts,8)-1))::integer) WHERE object_id=target;
  END IF;
  RETURN true;
END $function$;

CREATE FUNCTION public.fn_image_cleanup_retry(request jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE target uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId']) OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  target := (request->>'objectId')::uuid;
  UPDATE public.pending_object_deletions d SET attempts=0,claim_id=NULL,lease_expires_at=NULL,last_error_code=NULL,next_attempt_at=clock_timestamp()
    WHERE object_id=target AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())
      AND EXISTS (SELECT 1 FROM public.file_objects f WHERE f.id=target AND f.kind='image' AND f.state='deleting');
  RETURN FOUND;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_guard_file_reference(),eb_private.fn_file_referenced(uuid),eb_private.fn_guard_file_retirement(),
  public.fn_image_pin(jsonb),public.fn_image_retire(jsonb),public.fn_image_cleanup_claim(),public.fn_image_cleanup_finish(jsonb),public.fn_image_cleanup_retry(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_guard_file_reference(),eb_private.fn_file_referenced(uuid),eb_private.fn_guard_file_retirement(),public.fn_image_pin(jsonb),public.fn_image_retire(jsonb),public.fn_image_cleanup_claim(),public.fn_image_cleanup_finish(jsonb),public.fn_image_cleanup_retry(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode='local') THEN
    GRANT EXECUTE ON FUNCTION public.fn_image_pin(jsonb),public.fn_image_retire(jsonb) TO eb_local_app;
  ELSE
    GRANT EXECUTE ON FUNCTION public.fn_image_pin(jsonb),public.fn_image_retire(jsonb) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_image_cleanup_claim(),public.fn_image_cleanup_finish(jsonb),public.fn_image_cleanup_retry(jsonb) TO service_role;
  END IF;
END $privileges$;
