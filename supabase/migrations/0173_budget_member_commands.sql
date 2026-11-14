-- Current membership authority and exact receipts share the identity serialization lock.
CREATE FUNCTION public.fn_budget_member_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target_budget uuid; target_user uuid; mutation_request_id uuid;
  command_name text; normalized jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  current_budget public.budgets%ROWTYPE; current_member public.budget_access%ROWTYPE;
  actor_role text; next_role text; next_version bigint; revision bigint; personal_revision bigint;
  selected_version bigint; changed boolean; result jsonb; written_at timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  command_name:=request->>'command';
  CASE command_name
    WHEN 'budget-member.role.set' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','userId','expectedVersion','role'])
        OR jsonb_typeof(request->'role') IS DISTINCT FROM 'string'
        OR request->>'role' NOT IN ('view','edit','owner') THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    WHEN 'budget-member.remove' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','userId','expectedVersion']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    WHEN 'budget-member.leave' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
  END CASE;
  IF NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=request;
  IF command_name<>'budget-member.leave' THEN
    IF NOT eb_private.fn_json_uuid_valid(request->'userId')
      OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=jsonb_set(normalized,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  END IF;
  target_budget:=(normalized->>'budgetId')::uuid;
  target_user:=CASE WHEN command_name='budget-member.leave' THEN actor ELSE (normalized->>'userId')::uuid END;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>command_name OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    -- Self-action receipts are personal historical acknowledgements. They expose
    -- no roster and must remain confirmable after the action removed its own grant.
    IF target_user<>actor AND NOT EXISTS(SELECT 1 FROM public.budget_access
      WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    RETURN prior.result;
  END IF;
  SELECT role INTO actor_role FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor;
  IF actor_role IS NULL OR (command_name='budget-member.leave' AND actor_role='owner')
    OR (command_name<>'budget-member.leave' AND actor_role<>'owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO current_member FROM public.budget_access
    WHERE budget_id=target_budget AND user_id=target_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF current_member.role='owner' AND target_user<>actor THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF command_name<>'budget-member.leave' AND current_member.version<>(normalized->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  next_role:=CASE WHEN command_name='budget-member.role.set' THEN normalized->>'role' ELSE NULL END;
  IF command_name='budget-member.role.set' AND (NOT eb_private.fn_identity_active(target_user)
    OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=target_user)) THEN
    RAISE EXCEPTION 'EB_INACTIVE_MEMBER' USING ERRCODE='23514';END IF;
  IF current_member.role='owner' AND next_role IS DISTINCT FROM 'owner'
    AND NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.instance_members m ON m.user_id=a.user_id
      WHERE a.budget_id=target_budget AND a.user_id<>target_user AND a.role='owner' AND eb_private.fn_identity_active(a.user_id)) THEN
    RAISE EXCEPTION 'EB_LAST_BUDGET_OWNER' USING ERRCODE='23514';END IF;
  changed:=current_member.role IS DISTINCT FROM next_role;
  IF changed AND current_member.version=9007199254740991 THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  next_version:=current_member.version+CASE WHEN changed THEN 1 ELSE 0 END;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF command_name='budget-member.role.set' THEN
    IF changed THEN
      UPDATE public.budget_access SET role=next_role,version=next_version
        WHERE budget_id=target_budget AND user_id=target_user;
    END IF;
  ELSE
    SELECT version INTO selected_version FROM public.user_settings
      WHERE user_id=target_user AND last_selected_budget_id=target_budget FOR UPDATE;
    IF FOUND THEN
      IF selected_version=9007199254740991 THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
      selected_version:=selected_version+1;
      UPDATE public.user_settings SET last_selected_budget_id=NULL,version=selected_version,updated_at=written_at
        WHERE user_id=target_user;
    END IF;
    DELETE FROM public.budget_access WHERE budget_id=target_budget AND user_id=target_user;
  END IF;
  IF changed THEN
    INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
      VALUES(target_budget,actor,target_user,CASE WHEN next_role IS NULL THEN 'revoke' ELSE 'change' END,
        current_member.role,next_role,written_at);
  END IF;
  -- Same-version budget invalidation refreshes the current permissions. A removed
  -- recipient receives its personal hint even though budget-channel access is gone.
  revision:=eb_private.fn_record_budget_change(target_budget,current_budget.version,'upsert',mutation_request_id,ARRAY[target_user]);
  IF selected_version IS NOT NULL THEN
    SELECT s.revision INTO STRICT personal_revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=target_user;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',target_user,personal_revision,2,'settings',target_user,selected_version,'invalidate',mutation_request_id,written_at);
  END IF;
  result:=jsonb_build_object('command',command_name,'requestId',mutation_request_id,'budgetId',target_budget,
    'actorId',actor,'userId',target_user,'previousRole',current_member.role,'role',next_role,
    'memberVersion',next_version,'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_member_mutate(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_member_mutate(jsonb) TO authenticated;
