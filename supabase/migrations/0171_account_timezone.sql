-- Account timezone uses current identity, optimistic versioning and exact personal receipts.
CREATE FUNCTION public.fn_timezone_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; mutation_request_id uuid; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  settings public.user_settings%ROWTYPE; revision bigint; changed boolean; result jsonb;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','expectedVersion','timezone'])
    OR request->>'command' IS DISTINCT FROM 'timezone.set'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
    OR jsonb_typeof(request->'timezone') IS DISTINCT FROM 'string'
    OR request->>'timezone' NOT IN ('UTC','America/New_York','America/Chicago','America/Denver',
      'America/Phoenix','America/Los_Angeles','America/Anchorage','Pacific/Honolulu','Europe/London',
      'Europe/Paris','Asia/Tokyo','Australia/Sydney') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  mutation_request_id:=(request->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(request::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'timezone.set' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO STRICT settings FROM public.user_settings WHERE user_id=actor FOR UPDATE;
  IF settings.version<>(request->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
  changed:=settings.timezone IS DISTINCT FROM request->>'timezone';
  IF changed THEN
    IF settings.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    UPDATE public.user_settings SET timezone=request->>'timezone',version=version+1,updated_at=written_at
      WHERE user_id=actor RETURNING * INTO settings;
  END IF;
  -- A no-op at an imported zero cursor still returns a real committed personal cursor.
  IF changed OR revision=0 THEN
    UPDATE public.scope_revisions s SET revision=s.revision+1,updated_at=written_at
      WHERE s.kind='personal' AND s.id=actor AND s.revision<9007199254740991 RETURNING s.revision INTO revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',actor,revision,1,'settings',actor,settings.version,'invalidate',mutation_request_id,written_at);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',actor,revision);
  END IF;
  result:=jsonb_build_object('requestId',mutation_request_id,'userId',actor,'timezone',settings.timezone,
    'settingsVersion',settings.version,'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,'timezone.set',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_timezone_mutate(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_timezone_mutate(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_session_bootstrap() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; instance uuid; runtime_mode text; member_role text; result jsonb;
BEGIN
  SELECT s.instance_id, i.mode INTO instance, runtime_mode
    FROM eb_private.identity_state s JOIN eb_private.installation i USING (singleton);
  actor := eb_private.fn_current_actor();
  IF actor IS NULL THEN
    IF runtime_mode = 'local' AND NOT EXISTS (SELECT 1 FROM eb_private.identity_state WHERE local_user_id IS NOT NULL) THEN
      RETURN jsonb_build_object('state', 'setup-required', 'mode', runtime_mode, 'instanceId', instance);
    END IF;
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  SELECT role INTO member_role FROM public.instance_members WHERE user_id = actor;
  IF member_role IS NULL THEN
    RETURN jsonb_build_object('state', 'membership-required', 'mode', runtime_mode, 'instanceId', instance, 'userId', actor);
  END IF;
  SELECT jsonb_build_object(
    'state', 'ready', 'mode', runtime_mode, 'instanceId', instance,
    'user', jsonb_build_object('id', u.id, 'email', u.email),
    'instanceRole', member_role,
    'preferences', jsonb_build_object('language', s.interface_language, 'formatLocale', s.format_locale, 'appearance', s.appearance),
    'timezone', s.timezone, 'settingsVersion', s.version, 'selectedBudgetId', s.last_selected_budget_id,
    'localRecoveryRequired', runtime_mode = 'local', 'welcomeComplete', s.welcome_complete,
    'scopeRevision', COALESCE((SELECT revision FROM public.scope_revisions WHERE kind = 'personal' AND id = actor), 0),
    'budgets', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'currency', b.currency,
        'permission', a.role, 'version', b.version) ORDER BY COALESCE(o.sort_order, 0), b.id)
      FROM public.budget_access a JOIN public.budgets b ON b.id = a.budget_id
      LEFT JOIN public.user_budget_sort o ON o.budget_id = b.id AND o.user_id = actor
      WHERE a.user_id = actor), '[]'::jsonb)) INTO result
    FROM public.users u JOIN public.user_settings s ON s.user_id = u.id WHERE u.id = actor;
  IF result IS NULL THEN RAISE EXCEPTION 'EB_IDENTITY_INCOMPLETE' USING ERRCODE = '23514'; END IF;
  RETURN result;
END $function$;
