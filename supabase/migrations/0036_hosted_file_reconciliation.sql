-- Managed object metadata is read-only here; all byte deletion uses Storage API.
CREATE FUNCTION public.fn_image_cleanup_reconcile() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE target uuid; queued integer := 0;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  FOR target IN SELECT f.id FROM public.file_objects f
    WHERE f.kind='image' AND f.state='deleting'
      AND EXISTS (SELECT 1 FROM storage.objects s WHERE s.bucket_id='eb-images' AND s.name=f.id::text)
      AND NOT EXISTS (SELECT 1 FROM public.pending_object_deletions d WHERE d.object_id=f.id)
    ORDER BY f.id LIMIT 20 FOR UPDATE LOOP
    INSERT INTO public.pending_object_deletions(object_id) VALUES (target);
    queued := queued+1;
  END LOOP;
  RETURN queued;
END $function$;
REVOKE ALL ON FUNCTION public.fn_image_cleanup_reconcile() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_image_cleanup_reconcile() TO service_role;
