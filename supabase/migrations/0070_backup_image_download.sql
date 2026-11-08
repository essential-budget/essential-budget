-- Copy only a previously decoded and published immutable captured image.
CREATE FUNCTION public.fn_backup_image_read_allowed(request jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE generation uuid; object_value uuid; metadata jsonb; root uuid;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','generationId','objectId','metadata'])
    OR request->>'operation' IS DISTINCT FROM 'image' OR NOT eb_private.fn_json_uuid_valid(request->'generationId')
    OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN RETURN false;END IF;
  BEGIN metadata:=eb_private.fn_image_metadata_input(request->'metadata');
  EXCEPTION WHEN SQLSTATE '22023' THEN RETURN false;END;
  generation:=(request->>'generationId')::uuid;object_value:=(request->>'objectId')::uuid;
  SELECT manifest_object_id INTO root FROM public.backup_generations WHERE id=generation;
  IF root IS NULL OR NOT public.fn_backup_object_read_allowed(generation::text||'/'||root::text||'.age') THEN RETURN false;END IF;
  RETURN EXISTS(SELECT 1 FROM public.object_pins p
    JOIN public.file_objects f ON f.id=p.object_id
    JOIN public.backup_generations g ON g.id=p.generation_id
    JOIN eb_private.backup_snapshots s ON s.generation_id=g.id
    JOIN eb_private.backup_image_progress images ON images.generation_id=g.id AND images.verified_count=s.image_count
    WHERE p.kind='backup' AND p.generation_id=generation AND p.object_id=object_value
      AND f.kind='image' AND f.state='confirmed' AND f.budget_id=g.budget_id
      AND metadata=jsonb_build_object('mimeType',f.mime_type,'byteSize',f.byte_size,'sha256',f.sha256,'width',f.width,'height',f.height));
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_image_read_allowed(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_image_read_allowed(jsonb) TO authenticated;
