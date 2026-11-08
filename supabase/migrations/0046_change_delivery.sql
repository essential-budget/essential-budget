-- Fenced, acknowledged delivery is separate from best-effort initial Broadcast.
ALTER TABLE public.change_delivery
  ADD COLUMN claim_token uuid,
  ADD COLUMN claim_fence public.nonnegative_integer NOT NULL DEFAULT 0,
  ADD COLUMN lease_expires_at timestamptz,
  ADD CONSTRAINT ck_change_delivery_claim CHECK ((claim_token IS NULL)=(lease_expires_at IS NULL)),
  ADD CONSTRAINT ck_change_delivery_settled CHECK (delivered_at IS NULL OR claim_token IS NULL);

CREATE FUNCTION eb_private.fn_change_message(kind text, target uuid, revision_value bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  WITH hints AS (
    SELECT entity_kind,entity_id,operation,entity_version,revision,request_id,ordinal
    FROM public.scope_changes WHERE scope_kind=kind AND scope_id=target AND revision=revision_value
    ORDER BY ordinal LIMIT 201
  ), body AS (
    SELECT count(*) BETWEEN 1 AND 200 AND COALESCE(bool_and(entity_kind IN
      ('budget','account','category','flow','occurrence-change','transaction','history','job')),false) AS detailed,
      COALESCE(jsonb_agg(jsonb_build_object('entityKind',entity_kind,'entityId',entity_id,
        'operation',operation,'entityVersion',entity_version,'scopeRevision',revision,'requestId',request_id)
        ORDER BY ordinal),'[]'::jsonb) AS changes FROM hints
  ) SELECT jsonb_build_object('topic','eb:v1:'||kind||':'||target::text,'private',true,
    'event',CASE WHEN detailed THEN 'change' ELSE 'reconcile' END,
    'payload',jsonb_build_object('protocolVersion',1,'scope',jsonb_build_object('kind',kind,'id',target)) ||
      CASE WHEN detailed THEN jsonb_build_object('changes',changes)
        ELSE jsonb_build_object('reason','queue-overflow') END) FROM body;
$function$;

CREATE FUNCTION public.fn_change_delivery_claim(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE delivery public.change_delivery%ROWTYPE; claims jsonb:='[]'; token uuid; fence_value bigint;
  expires timestamptz:=date_trunc('milliseconds',clock_timestamp())+interval '60 seconds';
BEGIN
  IF request IS NULL OR request<>'{}'::jsonb THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  FOR delivery IN SELECT * FROM public.change_delivery d WHERE d.delivered_at IS NULL
    AND d.next_attempt_at<=clock_timestamp() AND (d.lease_expires_at IS NULL OR d.lease_expires_at<=clock_timestamp())
    ORDER BY d.next_attempt_at,d.scope_kind,d.scope_id,d.revision FOR UPDATE SKIP LOCKED LIMIT 4 LOOP
    token:=gen_random_uuid(); fence_value:=delivery.claim_fence+1;
    UPDATE public.change_delivery SET claim_token=token,claim_fence=fence_value,lease_expires_at=expires,
      attempts=least(attempts+1,9007199254740991),next_attempt_at=expires,last_error_code=NULL
      WHERE scope_kind=delivery.scope_kind AND scope_id=delivery.scope_id AND revision=delivery.revision;
    claims:=claims||jsonb_build_array(jsonb_build_object(
      'scope',jsonb_build_object('kind',delivery.scope_kind,'id',delivery.scope_id),'revision',delivery.revision,
      'claimToken',token,'claimFence',fence_value,'message',
        eb_private.fn_change_message(delivery.scope_kind,delivery.scope_id,delivery.revision)));
  END LOOP;
  IF jsonb_array_length(claims)=0 THEN RETURN jsonb_build_object('state','idle'); END IF;
  RETURN jsonb_build_object('state','claimed','leaseExpiresAt',to_char(expires AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'claims',claims);
END $function$;

CREATE FUNCTION public.fn_change_delivery_finish(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE item jsonb; delivery public.change_delivery%ROWTYPE; kind text; target uuid; revision_value bigint;
  token uuid; fence_value bigint; accepted integer:=0; retrying integer:=0; lost integer:=0;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['claims','outcome'])
    OR jsonb_typeof(request->'outcome') IS DISTINCT FROM 'string' OR request->>'outcome' NOT IN ('accepted','retry')
    OR jsonb_typeof(request->'claims') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(request->'claims') NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(request->'claims') LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['scope','revision','claimToken','claimFence'])
      OR NOT eb_private.fn_json_object_shape(item->'scope',ARRAY['kind','id'])
      OR jsonb_typeof(item->'scope'->'kind') IS DISTINCT FROM 'string'
      OR item->'scope'->>'kind' NOT IN ('budget','personal','instance')
      OR NOT eb_private.fn_json_uuid_valid(item->'scope'->'id')
      OR NOT eb_private.fn_json_integer_valid(item->'revision',1,9007199254740991)
      OR NOT eb_private.fn_json_uuid_valid(item->'claimToken')
      OR NOT eb_private.fn_json_integer_valid(item->'claimFence',1,9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF (SELECT count(DISTINCT (value->'scope'->>'kind',(value->'scope'->>'id')::uuid,(value->'revision')::bigint))
    FROM jsonb_array_elements(request->'claims'))<>jsonb_array_length(request->'claims') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(request->'claims')
    ORDER BY value->'scope'->>'kind',value->'scope'->>'id',(value->'revision')::bigint LOOP
    kind:=item->'scope'->>'kind'; target:=(item->'scope'->>'id')::uuid; revision_value:=(item->'revision')::bigint;
    token:=(item->>'claimToken')::uuid; fence_value:=(item->'claimFence')::bigint;
    SELECT * INTO delivery FROM public.change_delivery WHERE scope_kind=kind AND scope_id=target AND revision=revision_value FOR UPDATE;
    IF NOT FOUND OR delivery.delivered_at IS NOT NULL OR delivery.claim_token IS DISTINCT FROM token
      OR delivery.claim_fence<>fence_value OR delivery.lease_expires_at<=clock_timestamp() THEN
      lost:=lost+1; CONTINUE; END IF;
    IF request->>'outcome'='accepted' THEN
      UPDATE public.change_delivery SET delivered_at=clock_timestamp(),claim_token=NULL,lease_expires_at=NULL,last_error_code=NULL
        WHERE scope_kind=kind AND scope_id=target AND revision=revision_value;
      accepted:=accepted+1;
    ELSE
      UPDATE public.change_delivery SET claim_token=NULL,lease_expires_at=NULL,last_error_code='retry_later',
        next_attempt_at=clock_timestamp()+make_interval(secs=>least(300,5*(1<<least(delivery.attempts,6)::integer)))
        WHERE scope_kind=kind AND scope_id=target AND revision=revision_value;
      retrying:=retrying+1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('accepted',accepted,'retrying',retrying,'leaseLost',lost);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_change_message(text,uuid,bigint),
  public.fn_change_delivery_claim(jsonb),public.fn_change_delivery_finish(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_change_message(text,uuid,bigint),public.fn_change_delivery_claim(jsonb),public.fn_change_delivery_finish(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='hosted') THEN
    GRANT EXECUTE ON FUNCTION public.fn_change_delivery_claim(jsonb),public.fn_change_delivery_finish(jsonb) TO service_role;
  END IF;
END $privileges$;
