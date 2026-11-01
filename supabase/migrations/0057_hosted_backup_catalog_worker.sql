-- Internal worker RPC. All operations retain the private current-owner, attempt,
-- cancellation and lease fence; no browser backup job is registered here.
CREATE OR REPLACE FUNCTION public.fn_backup_worker(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text; keys text[]; target uuid; token uuid; fence_value bigint;
  result jsonb; authority jsonb;
BEGIN
  operation:=request->>'operation';
  keys:=CASE operation
    WHEN 'capture' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'context' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'catalog-prepare' THEN ARRAY['operation','jobId','claimToken','claimFence']
    WHEN 'catalog-reserve' THEN ARRAY['operation','jobId','claimToken','claimFence','objectId','ciphertextBytes','ciphertextSha256']
    WHEN 'catalog-verify' THEN ARRAY['operation','jobId','claimToken','claimFence','objectId','ciphertextBytes','ciphertextSha256']
    WHEN 'catalog-abandon' THEN ARRAY['operation','jobId','claimToken','claimFence','objectId']
    WHEN 'read' THEN ARRAY['operation','jobId','claimToken','claimFence','cursor','limitBytes']
    WHEN 'reserve' THEN ARRAY['operation','jobId','claimToken','claimFence','descriptor']
    WHEN 'verify' THEN ARRAY['operation','jobId','claimToken','claimFence','partId','ciphertextBytes','ciphertextSha256']
    WHEN 'abandon' THEN ARRAY['operation','jobId','claimToken','claimFence','partId']
    ELSE NULL END;
  IF keys IS NULL OR NOT eb_private.fn_json_object_shape(request,keys)
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='read' AND (NOT eb_private.fn_json_object_shape(request->'cursor',ARRAY['row','byte'])
    OR NOT eb_private.fn_json_integer_valid(request->'cursor'->'row',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(request->'cursor'->'byte',0,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(request->'limitBytes',1,4194304)) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='reserve' AND NOT eb_private.fn_backup_upload_descriptor_valid(request->'descriptor') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation IN ('verify','abandon') AND NOT eb_private.fn_json_uuid_valid(request->'partId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation='verify' AND (NOT eb_private.fn_json_integer_valid(request->'ciphertextBytes',201,4195512)
    OR jsonb_typeof(request->'ciphertextSha256') IS DISTINCT FROM 'string'
    OR request->>'ciphertextSha256' !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation IN ('catalog-reserve','catalog-verify','catalog-abandon') AND NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF operation IN ('catalog-reserve','catalog-verify') AND (NOT eb_private.fn_json_integer_valid(request->'ciphertextBytes',201,262392)
    OR jsonb_typeof(request->'ciphertextSha256') IS DISTINCT FROM 'string' OR request->>'ciphertextSha256' !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  target:=(request->>'jobId')::uuid; token:=(request->>'claimToken')::uuid;
  fence_value:=(request->>'claimFence')::numeric::bigint;
  BEGIN
    CASE operation
      WHEN 'capture' THEN result:=eb_private.fn_backup_snapshot_capture(target,token,fence_value);
      WHEN 'context' THEN result:=eb_private.fn_backup_upload_context(target,token,fence_value);
      WHEN 'read' THEN result:=eb_private.fn_backup_snapshot_read(target,token,fence_value,
        (request->'cursor'->>'row')::numeric::bigint,(request->'cursor'->>'byte')::numeric::bigint,(request->>'limitBytes')::numeric::integer);
      WHEN 'reserve' THEN result:=eb_private.fn_backup_upload_reserve(target,token,fence_value,request->'descriptor');
      WHEN 'verify' THEN result:=eb_private.fn_backup_upload_verify(target,token,fence_value,
        (request->>'partId')::uuid,(request->>'ciphertextBytes')::numeric::bigint,request->>'ciphertextSha256');
      WHEN 'abandon' THEN result:=eb_private.fn_backup_upload_abandon(target,token,fence_value,(request->>'partId')::uuid);
      WHEN 'catalog-prepare' THEN result:=eb_private.fn_backup_catalog_prepare(target,token,fence_value);
      WHEN 'catalog-reserve' THEN result:=eb_private.fn_backup_catalog_reserve(target,token,fence_value,(request->>'objectId')::uuid,
        (request->>'ciphertextBytes')::numeric::bigint,request->>'ciphertextSha256');
      WHEN 'catalog-verify' THEN result:=eb_private.fn_backup_catalog_verify(target,token,fence_value,(request->>'objectId')::uuid,
        (request->>'ciphertextBytes')::numeric::bigint,request->>'ciphertextSha256');
      WHEN 'catalog-abandon' THEN result:=eb_private.fn_backup_catalog_abandon(target,token,fence_value,(request->>'objectId')::uuid);
    END CASE;
    IF result->>'state' IN ('snapshot-ready','snapshot-part','upload-context','upload-reserved',
      'upload-pending','upload-verified','upload-abandoned','upload-missing','data-required',
      'catalog-prepared','catalog-reserved','catalog-verified','catalog-abandoned','catalog-missing','catalog-complete') THEN
      -- Recheck at this outer handoff. A late refusal rolls back any writes made
      -- by the inner operation, including a first capture or receipt transition.
      authority:=eb_private.fn_backup_upload_authorize(target,token,fence_value);
      IF authority->>'state'='authorized' AND (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN
        authority:=jsonb_build_object('state','lease-lost'); END IF;
      IF authority->>'state'<>'authorized' THEN
        RAISE EXCEPTION 'EB_BACKUP_HANDOFF_REFUSED' USING ERRCODE='P0001'; END IF;
    END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_HANDOFF_REFUSED' THEN RETURN authority; END IF; RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_worker(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_worker(jsonb) TO service_role;
