-- Rewrap an existing identity without changing its recipient or prior captures.
CREATE FUNCTION public.fn_recovery_key_rotate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;target uuid;key_value uuid;request_id_value uuid;expected_version bigint;
  material jsonb;normalized jsonb;fingerprint text;prior public.mutation_receipts%ROWTYPE;
  existing eb_private.budget_recovery_keys%ROWTYPE;result jsonb;
  owner_id uuid;revision_value bigint;actor_revision bigint;next_version bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','expectedVersion','material'])
    OR request->'command' IS DISTINCT FROM '"recovery.rotate"'::jsonb
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740990)
    OR NOT eb_private.fn_json_object_shape(request->'material',ARRAY['format','keyId','recipient','encryptedIdentity','identitySha256']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  material:=request->'material';
  IF material->'format' IS DISTINCT FROM '"essential-budget-recovery-key-v1"'::jsonb
    OR NOT eb_private.fn_json_uuid_valid(material->'keyId')
    OR jsonb_typeof(material->'recipient') IS DISTINCT FROM 'string'
    OR material->>'recipient' !~ '^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$'
    OR jsonb_typeof(material->'encryptedIdentity') IS DISTINCT FROM 'string'
    OR NOT eb_private.fn_recovery_identity_valid(material->>'encryptedIdentity')
    OR jsonb_typeof(material->'identitySha256') IS DISTINCT FROM 'string'
    OR material->>'identitySha256' !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF encode(sha256(decode(material->>'encryptedIdentity','base64')),'hex')<>material->>'identitySha256' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_require_mutation_actor();
  target:=(request->>'budgetId')::uuid;key_value:=(material->>'keyId')::uuid;
  request_id_value:=(request->>'requestId')::uuid;expected_version:=(request->>'expectedVersion')::numeric::bigint;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
    WHERE a.budget_id=target AND a.user_id=actor AND a.role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  normalized:=jsonb_build_object('command','recovery.rotate','requestId',request_id_value,'budgetId',target,
    'expectedVersion',expected_version,'material',jsonb_set(material,'{keyId}',to_jsonb(key_value)));
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'recovery.rotate' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  PERFORM 1 FROM public.budgets WHERE id=target FOR UPDATE;
  SELECT * INTO existing FROM eb_private.budget_recovery_keys WHERE budget_id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_REQUIRED' USING ERRCODE='55000';END IF;
  IF existing.version<>expected_version THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF existing.key_id<>key_value OR existing.recipient<>material->>'recipient'
    OR existing.identity_sha256=material->>'identitySha256' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  next_version:=expected_version+1;
  UPDATE eb_private.budget_recovery_keys SET encrypted_identity=material->>'encryptedIdentity',version=next_version
    WHERE budget_id=target;
  -- Existing generations own their captured key.age. Only future captures use this wrap.
  FOR owner_id IN SELECT a.user_id FROM public.budget_access a JOIN public.instance_members m ON m.user_id=a.user_id
    WHERE a.budget_id=target AND a.role='owner' ORDER BY a.user_id LOOP
    INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal',owner_id,0) ON CONFLICT DO NOTHING;
    UPDATE public.scope_revisions SET revision=revision+1,updated_at=date_trunc('milliseconds',clock_timestamp())
      WHERE kind='personal' AND id=owner_id AND revision<9007199254740991 RETURNING revision INTO revision_value;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id)
      VALUES('personal',owner_id,revision_value,1,'recovery-key',key_value,next_version,'upsert',request_id_value);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',owner_id,revision_value);
    IF owner_id=actor THEN actor_revision:=revision_value;END IF;
  END LOOP;
  IF eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  result:=jsonb_build_object('command','recovery.rotate','requestId',request_id_value,
    'key',eb_private.fn_recovery_key_json(target)-'encryptedIdentity','scopeRevision',actor_revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'recovery.rotate',fingerprint,result,actor_revision);
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.fn_recovery_key_rotate(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_recovery_key_rotate(jsonb) TO authenticated;
