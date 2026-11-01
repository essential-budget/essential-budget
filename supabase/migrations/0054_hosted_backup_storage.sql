-- Backup objects are private service-owned immutable ciphertext. Browser access
-- must pass current backup authorization through the completed download pipeline.
DO $storage_required$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'EB_HOSTED_STORAGE_REQUIRED';
  END IF;
END $storage_required$;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  VALUES('eb-backups','eb-backups',false,4195512,ARRAY['application/octet-stream']);
CREATE POLICY eb_backups_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated
  WITH CHECK (bucket_id<>'eb-backups');
CREATE POLICY eb_backups_select_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING (bucket_id<>'eb-backups');
CREATE POLICY eb_backups_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated
  USING (bucket_id<>'eb-backups') WITH CHECK (bucket_id<>'eb-backups');
CREATE POLICY eb_backups_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated
  USING (bucket_id<>'eb-backups');
