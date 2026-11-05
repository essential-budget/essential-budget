-- Navigation belongs to the acting person, including for read-only shared budgets.
CREATE FUNCTION eb_private.fn_budget_navigation_json(actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('selectedBudgetId',s.last_selected_budget_id,'version',s.version,
    'scopeRevision',COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id=actor),0),
    'orderedBudgetIds',COALESCE((SELECT jsonb_agg(a.budget_id ORDER BY COALESCE(o.sort_order,0),a.budget_id)
      FROM public.budget_access a LEFT JOIN public.user_budget_sort o ON o.budget_id=a.budget_id AND o.user_id=actor
      WHERE a.user_id=actor),'[]'::jsonb))
  FROM public.user_settings s WHERE s.user_id=actor
$function$;

CREATE FUNCTION public.fn_budget_navigation_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid;
BEGIN
  IF request IS NULL OR request <> '{}'::jsonb THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  RETURN eb_private.fn_budget_navigation_json(actor);
END $function$;

CREATE FUNCTION public.fn_budget_navigation_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; mutation_request_id uuid; action text; normalized jsonb; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; settings public.user_settings%ROWTYPE;
  selected uuid; requested_order uuid[]; current_order uuid[]; changed boolean;
  revision bigint; result jsonb; written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  action:=request->>'command';
  IF action='budget.select' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','expectedVersion','budgetId'])
      OR (request->'budgetId'<>'null'::jsonb AND eb_private.fn_json_uuid_valid(request->'budgetId') IS NOT TRUE) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    selected:=(request->>'budgetId')::uuid;
  ELSIF action='budget.reorder' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','expectedVersion','orderedBudgetIds'])
      OR jsonb_typeof(request->'orderedBudgetIds') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(request->'orderedBudgetIds') x WHERE eb_private.fn_json_uuid_valid(x) IS NOT TRUE) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    SELECT COALESCE(array_agg(value::uuid ORDER BY ordinal),'{}'::uuid[]) INTO requested_order
      FROM jsonb_array_elements_text(request->'orderedBudgetIds') WITH ORDINALITY x(value,ordinal);
    IF cardinality(requested_order)<>(SELECT count(DISTINCT x) FROM unnest(requested_order) x) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  -- Recheck every referenced budget before returning a previous committed receipt.
  IF (selected IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.budget_access WHERE user_id=actor AND budget_id=selected))
    OR EXISTS(SELECT 1 FROM unnest(requested_order) x WHERE NOT EXISTS(SELECT 1 FROM public.budget_access WHERE user_id=actor AND budget_id=x)) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  mutation_request_id:=(normalized->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>action OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO STRICT settings FROM public.user_settings WHERE user_id=actor FOR UPDATE;
  IF settings.version<>(normalized->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  SELECT COALESCE(array_agg(a.budget_id ORDER BY COALESCE(o.sort_order,0),a.budget_id),'{}'::uuid[]) INTO current_order
    FROM public.budget_access a LEFT JOIN public.user_budget_sort o ON o.budget_id=a.budget_id AND o.user_id=actor
    WHERE a.user_id=actor;
  IF action='budget.reorder' THEN
    IF cardinality(requested_order)<>cardinality(current_order) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    changed:=requested_order IS DISTINCT FROM current_order;
    selected:=settings.last_selected_budget_id;
  ELSE changed:=selected IS DISTINCT FROM settings.last_selected_budget_id;END IF;
  IF changed THEN
    IF settings.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    UPDATE public.user_settings SET last_selected_budget_id=selected,version=version+1,updated_at=written_at
      WHERE user_id=actor RETURNING * INTO settings;
    IF action='budget.reorder' THEN
      IF EXISTS(SELECT 1 FROM unnest(requested_order) WITH ORDINALITY x(id,position)
        JOIN public.user_budget_sort o ON o.budget_id=x.id AND o.user_id=actor
        WHERE o.sort_order IS DISTINCT FROM x.position AND o.version=9007199254740991) THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
      INSERT INTO public.user_budget_sort(user_id,budget_id,sort_order)
        SELECT actor,id,position FROM unnest(requested_order) WITH ORDINALITY x(id,position)
        ON CONFLICT(user_id,budget_id) DO UPDATE SET sort_order=EXCLUDED.sort_order,version=user_budget_sort.version+1
          WHERE user_budget_sort.sort_order IS DISTINCT FROM EXCLUDED.sort_order;
    END IF;
  END IF;
  SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
  IF changed OR revision=0 THEN
    UPDATE public.scope_revisions s SET revision=s.revision+1,updated_at=written_at
      WHERE s.kind='personal' AND s.id=actor AND s.revision<9007199254740991 RETURNING s.revision INTO revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',actor,revision,1,'settings',actor,settings.version,'invalidate',mutation_request_id,written_at);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',actor,revision);
  END IF;
  result:=eb_private.fn_budget_navigation_json(actor)||jsonb_build_object('requestId',mutation_request_id);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,action,fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_budget_navigation_json(uuid),public.fn_budget_navigation_read(jsonb),public.fn_budget_navigation_mutate(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_budget_navigation_json(uuid),public.fn_budget_navigation_read(jsonb),public.fn_budget_navigation_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_navigation_read(jsonb),public.fn_budget_navigation_mutate(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_navigation_read(jsonb),public.fn_budget_navigation_mutate(jsonb) TO eb_local_app;
  END IF;
END $privileges$;
