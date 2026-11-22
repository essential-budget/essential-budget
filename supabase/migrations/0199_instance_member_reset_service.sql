-- Privileged bridge only. A protected handler must verify raw capability possession,
-- supported Auth compatibility and request correlation before its single dispatch.
-- Persisted digests are not public recovery or redemption credentials.
CREATE FUNCTION public.fn_instance_member_reset_reserve(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE reservation jsonb;target uuid;
BEGIN
  reservation:=eb_private.fn_instance_member_reset_attempt_reserve(request);
  IF reservation->'dispatch'='true'::jsonb THEN
    SELECT target_user_id INTO STRICT target FROM eb_private.instance_member_resets
      WHERE id=(request->>'resetId')::uuid;
    RETURN reservation||jsonb_build_object('targetUserId',target,'protocolVersion',1);
  END IF;
  RETURN reservation||jsonb_build_object('protocolVersion',1);
END $function$;

-- Recovery is a read. It never reserves, settles, grants another permit or changes a password.
CREATE FUNCTION public.fn_instance_member_reset_read(request jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT eb_private.fn_instance_member_reset_attempt_read(request);
$function$;

-- Separate service-authorized settlement; never invoke as a side effect of a recovery read.
-- It serializes with the final Auth fence and preserves an already committed original.
CREATE FUNCTION public.fn_instance_member_reset_refuse(request jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT eb_private.fn_instance_member_reset_attempt_refuse(request);
$function$;

REVOKE ALL ON FUNCTION public.fn_instance_member_reset_reserve(jsonb),
  public.fn_instance_member_reset_read(jsonb),public.fn_instance_member_reset_refuse(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_member_reset_reserve(jsonb),
  public.fn_instance_member_reset_read(jsonb),public.fn_instance_member_reset_refuse(jsonb) TO service_role;
