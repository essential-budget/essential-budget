-- A current administrator can identify one instance member before explicit recovery consent.
-- This read grants no reset permit and exposes no nonmember identity or credential material.
CREATE FUNCTION public.fn_instance_member_lookup(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid;instance uuid;address text;matches jsonb;result jsonb;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF eb_private.fn_json_object_shape(request,ARRAY['email']) IS NOT TRUE
    OR jsonb_typeof(request->'email') IS DISTINCT FROM 'string'
    OR length(request->>'email')>254
    OR request->>'email' IS DISTINCT FROM lower(btrim(request->>'email'))
    OR (request->>'email' ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  address:=request->>'email';
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  -- The existing canonical-email index serves selection. Two matches suffice to refuse ambiguity;
  -- the bound limits one lookup response, never the number of members in a group.
  SELECT COALESCE(jsonb_agg(value),'[]'::jsonb) INTO matches FROM (
    SELECT jsonb_build_object('userId',u.id,'userVersion',u.version,'membershipVersion',m.version,
      'email',address,'role',m.role,'active',eb_private.fn_identity_active(u.id)) AS value
    FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    WHERE lower(u.email)=address ORDER BY u.id LIMIT 2
  ) selected;
  result:=jsonb_build_object('actorId',actor,'instanceId',instance,'email',address);
  IF jsonb_array_length(matches)=0 THEN RETURN result||jsonb_build_object('status','not-found');END IF;
  IF jsonb_array_length(matches)>1 THEN RETURN result||jsonb_build_object('status','ambiguous');END IF;
  RETURN result||jsonb_build_object('status','found','target',matches->0);
END $function$;

REVOKE ALL ON FUNCTION public.fn_instance_member_lookup(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_instance_member_lookup(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_instance_member_lookup(jsonb) TO authenticated;
  END IF;
END $privileges$;
