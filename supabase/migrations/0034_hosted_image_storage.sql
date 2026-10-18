-- Managed Storage remains API-owned. Application policies permit one immutable
-- normal upload and expose no direct reads, overwrites or signed-upload tokens.
DO $storage_required$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL
    OR to_regprocedure('storage.allow_only_operation(text)') IS NULL THEN
    RAISE EXCEPTION 'EB_HOSTED_STORAGE_REQUIRED';
  END IF;
END $storage_required$;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  VALUES ('eb-images','eb-images',false,2097152,ARRAY['image/png','image/jpeg','image/webp']);

CREATE POLICY eb_images_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated
  WITH CHECK (bucket_id<>'eb-images' OR (current_user='authenticated'
    AND storage.allow_only_operation('object.upload') AND public.fn_image_upload_allowed(name)));
CREATE POLICY eb_images_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id='eb-images' AND storage.allow_only_operation('object.upload')
    AND public.fn_image_upload_allowed(name));
CREATE POLICY eb_images_select_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING (bucket_id<>'eb-images');
CREATE POLICY eb_images_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated
  USING (bucket_id<>'eb-images') WITH CHECK (bucket_id<>'eb-images');
CREATE POLICY eb_images_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated
  USING (bucket_id<>'eb-images');
