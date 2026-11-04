-- Narrow maintenance authority; no actor-selected restore or image attestation.
CREATE FUNCTION public.fn_portable_restore_image_cleanup(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE result jsonb;
BEGIN
  IF request IS DISTINCT FROM '{"operation":"claim"}'::jsonb AND (
    NOT eb_private.fn_json_object_shape(request,ARRAY['operation','objectId','claimToken','claimFence','absent'])
    OR request->>'operation' IS DISTINCT FROM 'finish'
    OR NOT eb_private.fn_json_uuid_valid(request->'objectId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991)
    OR jsonb_typeof(request->'absent') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  BEGIN
    IF request->>'operation'='claim' THEN result:=eb_private.fn_portable_restore_image_cleanup_claim();
    ELSE result:=eb_private.fn_portable_restore_image_cleanup_finish((request->>'objectId')::uuid,(request->>'claimToken')::uuid,
      (request->>'claimFence')::numeric::bigint,(request->>'absent')::boolean);END IF;
    IF result->>'state'='cleanup-claimed' AND (result->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN
      RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE '55000' THEN
    IF SQLERRM='EB_RECOVERY_FAILED' THEN RETURN jsonb_build_object('state','lease-lost');END IF;RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.fn_portable_restore_image_cleanup(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_portable_restore_image_cleanup(jsonb) TO service_role;
