-- Acknowledged hints have a bounded lifetime. Pending delivery and mutation
-- receipts are never pruned. The floor and deletions commit in one transaction.
CREATE FUNCTION public.fn_changes_prune(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE scope public.scope_revisions%ROWTYPE; delivery public.change_delivery%ROWTYPE;
  cutoff timestamptz:=clock_timestamp()-interval '7 days'; removed integer:=0;
  revisions integer:=0; count_value integer; floor_value bigint;
BEGIN
  IF request IS NULL OR request<>'{}'::jsonb THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  -- Only a scope whose oldest remaining revision is eligible can make progress.
  -- Lock the scope before its delivery rows, matching mutation lock order.
  SELECT s.* INTO scope FROM public.scope_revisions s WHERE
    (SELECT d.delivered_at<cutoff FROM public.change_delivery d
      WHERE d.scope_kind=s.kind AND d.scope_id=s.id ORDER BY d.revision LIMIT 1)
    ORDER BY s.updated_at,s.kind,s.id FOR UPDATE OF s SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('revisions',0,'changes',0); END IF;
  floor_value:=scope.minimum_retained_revision;
  WHILE revisions<100 AND removed<1000 LOOP
    SELECT * INTO delivery FROM public.change_delivery d
      WHERE d.scope_kind=scope.kind AND d.scope_id=scope.id ORDER BY d.revision LIMIT 1 FOR UPDATE;
    EXIT WHEN NOT FOUND OR delivery.delivered_at IS NULL OR delivery.delivered_at>=cutoff;
    DELETE FROM public.scope_changes c WHERE (c.scope_kind,c.scope_id,c.revision,c.ordinal) IN (
      SELECT scope_kind,scope_id,revision,ordinal FROM public.scope_changes
      WHERE scope_kind=scope.kind AND scope_id=scope.id AND revision=delivery.revision
      ORDER BY ordinal LIMIT (1000-removed));
    GET DIAGNOSTICS count_value=ROW_COUNT;
    removed:=removed+count_value;
    floor_value:=greatest(floor_value,delivery.revision);
    -- A large revision may take several calls. Advancing the floor immediately
    -- prevents any reader from mistaking its remaining fragment for a full delta.
    IF EXISTS(SELECT 1 FROM public.scope_changes WHERE scope_kind=scope.kind
      AND scope_id=scope.id AND revision=delivery.revision) THEN EXIT; END IF;
    DELETE FROM public.change_delivery WHERE scope_kind=scope.kind AND scope_id=scope.id AND revision=delivery.revision;
    revisions:=revisions+1;
  END LOOP;
  UPDATE public.scope_revisions SET minimum_retained_revision=floor_value
    WHERE kind=scope.kind AND id=scope.id;
  RETURN jsonb_build_object('revisions',revisions,'changes',removed);
END $function$;

-- Every cursor read rechecks current identity and resource authorization. STABLE
-- keeps authorization, floor, current revision and hints on one statement snapshot.
CREATE FUNCTION public.fn_changes_read(request jsonb) RETURNS jsonb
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
      ('budget','account','category','flow','occurrence-change','transaction','history','job')) THEN reason:='unknown-protocol';
    ELSIF (SELECT count(DISTINCT h->'scopeRevision') FROM jsonb_array_elements(hints) h)<>current_value-after_value THEN reason:='revision-gap';
    END IF;
  END IF;
  IF reason IS NOT NULL THEN RETURN result||jsonb_build_object('state','resync','reason',reason); END IF;
  RETURN result||jsonb_build_object('state','changes','changes',hints);
END $function$;

REVOKE ALL ON FUNCTION public.fn_changes_prune(jsonb),public.fn_changes_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_changes_prune(jsonb),public.fn_changes_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='hosted') THEN
    GRANT EXECUTE ON FUNCTION public.fn_changes_prune(jsonb) TO service_role;
    GRANT EXECUTE ON FUNCTION public.fn_changes_read(jsonb) TO authenticated;
  ELSE
    GRANT EXECUTE ON FUNCTION public.fn_changes_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;
