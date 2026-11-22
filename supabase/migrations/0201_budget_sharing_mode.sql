-- Explicit grouping and reviewed ordinary-access cleanup commit as one operation.
CREATE FUNCTION public.fn_budget_sharing_mode_set(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; target_budget uuid; mutation_request_id uuid; target_mode text;
  normalized jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  current_budget public.budgets%ROWTYPE; invitation public.invitations%ROWTYPE;
  selected record; audience uuid[]; selected_users uuid[]:='{}';
  current_revision bigint; revision bigint; personal_revision bigint; next_version bigint;
  removed_members bigint:=0; cancelled_invitations bigint:=0; changed boolean;
  written_at timestamptz; result jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','mode','expectedVersion','expectedScopeRevision'])
    OR request->>'command' IS DISTINCT FROM 'budget-sharing-mode.set'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR jsonb_typeof(request->'mode') IS DISTINCT FROM 'string'
    OR request->>'mode' NOT IN ('personal','shared')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=jsonb_set(jsonb_set(request,'{expectedVersion}',
    to_jsonb((request->>'expectedVersion')::numeric::bigint)),'{expectedScopeRevision}',
    to_jsonb((request->>'expectedScopeRevision')::numeric::bigint));
  target_budget:=(normalized->>'budgetId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  target_mode:=normalized->>'mode';
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'budget-sharing-mode.set' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT s.revision INTO current_revision FROM public.scope_revisions s
    WHERE s.kind='budget' AND s.id=target_budget FOR UPDATE;
  IF NOT FOUND OR current_budget.version<>(normalized->>'expectedVersion')::bigint
    OR current_revision<>(normalized->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  -- Include access being removed as well as retained access in personal invalidation.
  SELECT array_agg(user_id ORDER BY user_id) INTO audience FROM public.budget_access WHERE budget_id=target_budget;
  IF target_mode='personal' THEN
    SELECT count(*) INTO removed_members FROM public.budget_access WHERE budget_id=target_budget AND role IN ('view','edit');
    SELECT count(*) INTO cancelled_invitations FROM public.invitations WHERE budget_id=target_budget
      AND budget_role IN ('view','edit') AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL;
  END IF;
  IF removed_members>9007199254740991 OR cancelled_invitations>9007199254740991 THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  changed:=current_budget.sharing_mode<>target_mode OR removed_members>0 OR cancelled_invitations>0;
  IF changed AND current_budget.version=9007199254740991 THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  next_version:=current_budget.version+CASE WHEN changed THEN 1 ELSE 0 END;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF target_mode='personal' THEN
    IF EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND role IN ('view','edit')
      AND version=9007199254740991) THEN
      RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    FOR selected IN SELECT s.user_id,s.version FROM public.user_settings s
      JOIN public.budget_access a ON a.user_id=s.user_id AND a.budget_id=target_budget
      WHERE s.last_selected_budget_id=target_budget AND a.role IN ('view','edit')
      ORDER BY s.user_id FOR UPDATE OF s LOOP
      IF selected.version=9007199254740991 THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
      UPDATE public.user_settings SET last_selected_budget_id=NULL,version=version+1,updated_at=written_at
        WHERE user_id=selected.user_id;
      selected_users:=array_append(selected_users,selected.user_id);
    END LOOP;
    INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
      SELECT target_budget,actor,user_id,'revoke',role,NULL,written_at
      FROM public.budget_access WHERE budget_id=target_budget AND role IN ('view','edit');
    DELETE FROM public.budget_access WHERE budget_id=target_budget AND role IN ('view','edit');
    FOR invitation IN SELECT * FROM public.invitations WHERE budget_id=target_budget
      AND budget_role IN ('view','edit') AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL
      ORDER BY id FOR UPDATE LOOP
      IF invitation.version=9007199254740991 THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
      UPDATE public.invitations SET revoked_at=written_at,version=version+1 WHERE id=invitation.id;
      -- Pending cancellation does not claim accepted membership or reveal blocking.
      INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
        VALUES(target_budget,actor,invitation.recipient_id,'revoke',NULL,NULL,written_at);
      IF EXISTS(SELECT 1 FROM public.notifications WHERE invitation_id=invitation.id
        AND recipient_id=invitation.recipient_id AND budget_id=target_budget AND kind='budget-invite'
        AND actioned_at IS NULL AND version=9007199254740991) THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
      UPDATE public.notifications SET actioned_at=written_at,updated_at=written_at,version=version+1
        WHERE invitation_id=invitation.id AND recipient_id=invitation.recipient_id
          AND budget_id=target_budget AND kind='budget-invite' AND actioned_at IS NULL;
      UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_cancelled',updated_at=written_at
        FROM public.notifications n WHERE d.notification_id=n.id AND d.recipient_id=n.recipient_id
          AND n.invitation_id=invitation.id AND n.recipient_id=invitation.recipient_id
          AND n.budget_id=target_budget AND n.kind='budget-invite' AND d.state='pending';
      IF invitation.recipient_id IS NOT NULL THEN audience:=array_append(audience,invitation.recipient_id);END IF;
    END LOOP;
  END IF;
  IF changed THEN
    UPDATE public.budgets SET sharing_mode=target_mode,version=next_version,updated_at=written_at WHERE id=target_budget;
  END IF;
  revision:=eb_private.fn_record_budget_change(target_budget,next_version,'upsert',mutation_request_id,audience);
  FOR selected IN SELECT user_id,version FROM public.user_settings WHERE user_id=ANY(selected_users) ORDER BY user_id LOOP
    SELECT s.revision INTO STRICT personal_revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=selected.user_id;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',selected.user_id,personal_revision,2,'settings',selected.user_id,selected.version,'invalidate',mutation_request_id,written_at);
  END LOOP;
  result:=jsonb_build_object('command','budget-sharing-mode.set','requestId',mutation_request_id,
    'budgetId',target_budget,'actorId',actor,'previousMode',current_budget.sharing_mode,'mode',target_mode,
    'budgetVersion',next_version,'removedMembers',removed_members,'cancelledInvitations',cancelled_invitations,
    'committedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'budget-sharing-mode.set',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_sharing_mode_set(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_sharing_mode_set(jsonb) TO authenticated;
