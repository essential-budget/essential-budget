-- Trusted automated setup after installing pg_cron/pg_net, before credentials.
-- Managed extension grants cannot be revoked by the project administrator.
-- Pin the Data API boundary instead; callers must wait for actual HTTP denial
-- of private schemas after this commits, before configuring or activating cron.
DO $setup$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='hosted')
    OR EXISTS(SELECT 1 FROM eb_private.hosted_dispatch WHERE enabled) THEN
    RAISE EXCEPTION 'EB_DISPATCH_SETUP_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  ALTER ROLE authenticator SET pgrst.db_schemas='public';
  ALTER ROLE authenticator SET pgrst.db_extra_search_path='public,extensions';
  ALTER ROLE authenticator SET pgrst.db_pre_config='';
  PERFORM eb_private.fn_hosted_dispatch_runtime();
  NOTIFY pgrst,'reload config';
  NOTIFY pgrst,'reload schema';
END $setup$;
