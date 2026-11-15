-- Match cursor ownership, seeking and UUID tie-breaking to the millisecond wire timestamp.
-- Existing stored timestamps and invitation history remain unchanged.
CREATE OR REPLACE FUNCTION public.fn_instance_invitations_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid;instance uuid;revision bigint;cursor_value jsonb;after_stamp timestamptz;after_id uuid;
  total_count bigint;row_value record;items jsonb:='[]'::jsonb;
  last_id uuid;last_stamp timestamptz;next_cursor jsonb:='null'::jsonb;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF eb_private.fn_json_object_shape(request,ARRAY['after','expectedScopeRevision']) IS NOT TRUE
    OR (request->'expectedScopeRevision'<>'null'::jsonb
      AND eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  cursor_value:=request->'after';
  IF cursor_value<>'null'::jsonb THEN
    IF request->'expectedScopeRevision'='null'::jsonb
      OR eb_private.fn_json_object_shape(cursor_value,ARRAY['createdAt','id']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(cursor_value->'id') IS NOT TRUE
      OR jsonb_typeof(cursor_value->'createdAt') IS DISTINCT FROM 'string'
      OR cursor_value->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    after_stamp:=(cursor_value->>'createdAt')::timestamptz;
    after_id:=(cursor_value->>'id')::uuid;
    IF to_char(after_stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>cursor_value->>'createdAt' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  SELECT COALESCE((SELECT r.revision FROM public.scope_revisions r WHERE r.kind='personal' AND r.id=actor),0) INTO revision;
  IF request->'expectedScopeRevision'<>'null'::jsonb AND (request->>'expectedScopeRevision')::numeric<>revision THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF after_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.invitations i
    WHERE i.budget_id IS NULL AND i.invitation_kind='join-link' AND i.id=after_id AND date_trunc('milliseconds',i.created_at AT TIME ZONE 'UTC')=(after_stamp AT TIME ZONE 'UTC')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT count(*) INTO total_count FROM public.invitations WHERE budget_id IS NULL AND invitation_kind='join-link';
  IF total_count>9007199254740991 THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  -- Fixed-width fields and at most 100 rows bound each page, never the retained history.
  FOR row_value IN SELECT i.id,i.created_by,i.created_at,i.expires_at,i.accepted_at,i.revoked_at,i.declined_at,i.version
    FROM public.invitations i WHERE i.budget_id IS NULL AND i.invitation_kind='join-link'
    AND (after_id IS NULL OR date_trunc('milliseconds',i.created_at AT TIME ZONE 'UTC')<(after_stamp AT TIME ZONE 'UTC') OR (date_trunc('milliseconds',i.created_at AT TIME ZONE 'UTC')=(after_stamp AT TIME ZONE 'UTC') AND i.id>after_id))
    ORDER BY date_trunc('milliseconds',i.created_at AT TIME ZONE 'UTC') DESC,i.id ASC LIMIT 100 LOOP
    items:=items||jsonb_build_array(jsonb_build_object('id',row_value.id,'createdBy',row_value.created_by,
      'createdAt',to_char(row_value.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'expiresAt',to_char(row_value.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'acceptedAt',to_char(row_value.accepted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'revokedAt',to_char(row_value.revoked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'declinedAt',to_char(row_value.declined_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'version',row_value.version));
    last_id:=row_value.id;last_stamp:=row_value.created_at;
  END LOOP;
  IF last_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.invitations i WHERE i.budget_id IS NULL AND i.invitation_kind='join-link'
    AND (date_trunc('milliseconds',i.created_at AT TIME ZONE 'UTC')<date_trunc('milliseconds',last_stamp AT TIME ZONE 'UTC') OR (date_trunc('milliseconds',i.created_at AT TIME ZONE 'UTC')=date_trunc('milliseconds',last_stamp AT TIME ZONE 'UTC') AND i.id>last_id))) THEN
    next_cursor:=jsonb_build_object('id',last_id,'createdAt',to_char(last_stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  END IF;
  RETURN jsonb_build_object('actorId',actor,'instanceId',instance,'scopeRevision',revision,
    'after',cursor_value,'nextAfter',next_cursor,'totalCount',total_count,'items',items);
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION public.fn_instance_invitations_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_instance_invitations_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_instance_invitations_read(jsonb) TO authenticated;
  END IF;
END $privileges$;

CREATE INDEX idx_invitations_instance_cursor ON public.invitations
  ((date_trunc('milliseconds',created_at AT TIME ZONE 'UTC')) DESC,id ASC)
  WHERE budget_id IS NULL AND invitation_kind='join-link';
