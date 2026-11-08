-- Scheduled private staging disposal. Callers cannot choose a stage or identity.
CREATE FUNCTION public.fn_portable_restore_housekeeping(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid;
BEGIN
  IF request IS DISTINCT FROM '{"limitRows":256}'::jsonb THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  -- Every purge and file identity write takes this lock before stage locks.
  PERFORM eb_private.fn_lock_identity();
  SELECT id INTO target FROM eb_private.portable_restore_sessions
    WHERE state='discarding' OR expires_at<=clock_timestamp()
    ORDER BY expires_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF target IS NULL THEN RETURN jsonb_build_object('state','idle','removed',0); END IF;
  RETURN eb_private.fn_portable_restore_purge(target,true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_portable_restore_housekeeping(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_portable_restore_housekeeping(jsonb) TO service_role;
