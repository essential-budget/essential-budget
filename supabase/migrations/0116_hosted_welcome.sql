-- Welcome completion changes only current-user metadata, never financial rows.
CREATE FUNCTION public.fn_onboarding_complete(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; mutation_request_id uuid; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  settings public.user_settings%ROWTYPE; revision bigint; changed boolean; result jsonb;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId'])
    OR request->>'command' IS DISTINCT FROM 'onboarding.complete'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  mutation_request_id:=(request->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(request::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'onboarding.complete' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO STRICT settings FROM public.user_settings WHERE user_id=actor FOR UPDATE;
  SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
  changed:=NOT settings.welcome_complete;
  IF changed THEN
    IF settings.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    UPDATE public.user_settings SET welcome_complete=true,version=version+1,updated_at=written_at
      WHERE user_id=actor RETURNING * INTO settings;
  END IF;
  -- Preserve a genuine positive committed cursor even for imported completed metadata.
  IF changed OR revision=0 THEN
    UPDATE public.scope_revisions s SET revision=s.revision+1,updated_at=written_at
      WHERE s.kind='personal' AND s.id=actor AND s.revision<9007199254740991 RETURNING s.revision INTO revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',actor,revision,1,'settings',actor,settings.version,'invalidate',mutation_request_id,written_at);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',actor,revision);
  END IF;
  result:=jsonb_build_object('requestId',mutation_request_id,'welcomeComplete',true,'settingsVersion',settings.version,'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,'onboarding.complete',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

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
    'timezone', s.timezone, 'selectedBudgetId', s.last_selected_budget_id,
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

REVOKE ALL ON FUNCTION public.fn_onboarding_complete(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_onboarding_complete(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_changes_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; kind_value text; target uuid; after_value bigint; current_value bigint:=0;
  floor_value bigint:=0; hints jsonb; reason text; result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['scope','afterRevision'])
    OR NOT eb_private.fn_json_object_shape(request->'scope',ARRAY['kind','id'])
    OR jsonb_typeof(request->'scope'->'kind') IS DISTINCT FROM 'string'
    OR request->'scope'->>'kind' NOT IN ('budget','personal','instance')
    OR NOT eb_private.fn_json_uuid_valid(request->'scope'->'id')
    OR NOT eb_private.fn_json_integer_valid(request->'afterRevision',0,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501'; END IF;
  kind_value:=request->'scope'->>'kind'; target:=(request->'scope'->>'id')::uuid; after_value:=(request->'afterRevision')::bigint;
  IF NOT (kind_value='personal' AND target=actor OR kind_value='budget' AND EXISTS(
      SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id WHERE a.user_id=actor AND b.id=target)
    OR kind_value='instance' AND EXISTS(SELECT 1 FROM eb_private.identity_state i JOIN public.instance_members m ON m.user_id=actor
      WHERE i.instance_id=target AND m.role='administrator')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  SELECT revision,minimum_retained_revision INTO current_value,floor_value FROM public.scope_revisions WHERE scope_revisions.kind=kind_value AND id=target;
  current_value:=COALESCE(current_value,0); floor_value:=COALESCE(floor_value,0);
  result:=jsonb_build_object('scope',jsonb_build_object('kind',kind_value,'id',target),
    'afterRevision',after_value,'scopeRevision',current_value,'minimumRetainedRevision',floor_value);
  IF after_value<floor_value THEN reason:='history-pruned';
  ELSIF after_value>current_value THEN reason:='revision-ahead';
  ELSE
    SELECT COALESCE(jsonb_agg(jsonb_build_object('entityKind',entity_kind,'entityId',entity_id,
      'operation',operation,'entityVersion',entity_version,'scopeRevision',revision,'requestId',request_id)
      ORDER BY revision,ordinal),'[]'::jsonb) INTO hints FROM (
        SELECT * FROM public.scope_changes WHERE scope_kind=kind_value AND scope_id=target
          AND revision>after_value AND revision<=current_value ORDER BY revision,ordinal LIMIT 201) c;
    IF jsonb_array_length(hints)>200 THEN reason:='queue-overflow';
    ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(hints) h WHERE h->>'entityKind' NOT IN
      ('budget','account','category','flow','occurrence-change','transaction','history','job','recovery-key','restore','settings')) THEN reason:='unknown-protocol';
    ELSIF (SELECT count(DISTINCT h->'scopeRevision') FROM jsonb_array_elements(hints) h)<>current_value-after_value THEN reason:='revision-gap';
    END IF;
  END IF;
  IF reason IS NOT NULL THEN RETURN result||jsonb_build_object('state','resync','reason',reason); END IF;
  RETURN result||jsonb_build_object('state','changes','changes',hints);
END $function$;
