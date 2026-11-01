-- Only encrypted identities and public recipients cross the hosted boundary.
CREATE FUNCTION eb_private.fn_recovery_identity_valid(value text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE bytes bytea; header text;
BEGIN
  IF value IS NULL OR octet_length(value) NOT BETWEEN 244 AND 5464 THEN RETURN false; END IF;
  bytes:=decode(value,'base64');
  IF octet_length(bytes) NOT BETWEEN 183 AND 4096
    OR replace(encode(bytes,'base64'),E'\n','')<>value THEN RETURN false; END IF;
  header:=convert_from(substring(bytes FROM 1 FOR 150),'UTF8');
  RETURN header ~ E'^age-encryption[.]org/v1\n-> scrypt [A-Za-z0-9+/]{21}[AQgw] 18\n[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n--- [A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n$';
EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation OR character_not_in_repertoire OR untranslatable_character THEN RETURN false;
END $function$;

CREATE TABLE eb_private.budget_recovery_keys (
  budget_id uuid PRIMARY KEY REFERENCES public.budgets(id) ON DELETE CASCADE,
  key_id uuid NOT NULL UNIQUE,
  format text NOT NULL CHECK (format='essential-budget-recovery-key-v1'),
  recipient text NOT NULL CHECK (recipient ~ '^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$'),
  encrypted_identity text NOT NULL CHECK (eb_private.fn_recovery_identity_valid(encrypted_identity)),
  identity_sha256 text GENERATED ALWAYS AS (encode(sha256(decode(encrypted_identity,'base64')),'hex')) STORED NOT NULL,
  version public.positive_integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp())
);
ALTER TABLE eb_private.budget_recovery_keys ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_recovery_key_json(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('budgetId',budget_id,'keyId',key_id,'format',format,'recipient',recipient,
    'encryptedIdentity',encrypted_identity,'identitySha256',identity_sha256,'version',version,
    'createdAt',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  FROM eb_private.budget_recovery_keys WHERE budget_id=target;
$function$;

CREATE FUNCTION public.fn_recovery_key_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; material jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['budgetId']) OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501'; END IF;
  target:=(request->>'budgetId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
    WHERE a.budget_id=target AND a.user_id=actor AND a.role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  material:=eb_private.fn_recovery_key_json(target);
  IF material IS NULL THEN RETURN jsonb_build_object('state','missing','budgetId',target); END IF;
  RETURN jsonb_build_object('state','ready','key',material);
END $function$;

CREATE FUNCTION public.fn_recovery_key_enroll(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; key_value uuid; request_id_value uuid; material jsonb; normalized jsonb;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; result jsonb;
  owner_id uuid; revision_value bigint; actor_revision bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','expectedVersion','material'])
    OR request->'command' IS DISTINCT FROM '"recovery.enroll"'::jsonb
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',0,0)
    OR NOT eb_private.fn_json_object_shape(request->'material',ARRAY['format','keyId','recipient','encryptedIdentity','identitySha256']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  material:=request->'material';
  IF material->'format' IS DISTINCT FROM '"essential-budget-recovery-key-v1"'::jsonb
    OR NOT eb_private.fn_json_uuid_valid(material->'keyId')
    OR jsonb_typeof(material->'recipient') IS DISTINCT FROM 'string'
    OR material->>'recipient' !~ '^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$'
    OR jsonb_typeof(material->'encryptedIdentity') IS DISTINCT FROM 'string'
    OR NOT eb_private.fn_recovery_identity_valid(material->>'encryptedIdentity')
    OR jsonb_typeof(material->'identitySha256') IS DISTINCT FROM 'string'
    OR material->>'identitySha256' !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF encode(sha256(decode(material->>'encryptedIdentity','base64')),'hex')<>material->>'identitySha256' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_require_mutation_actor();
  target:=(request->>'budgetId')::uuid; key_value:=(material->>'keyId')::uuid; request_id_value:=(request->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
    WHERE a.budget_id=target AND a.user_id=actor AND a.role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  normalized:=jsonb_build_object('command','recovery.enroll','requestId',request_id_value,'budgetId',target,
    'expectedVersion',0,'material',jsonb_set(material,'{keyId}',to_jsonb(key_value)));
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'recovery.enroll' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  PERFORM 1 FROM public.budgets WHERE id=target FOR UPDATE;
  IF EXISTS(SELECT 1 FROM eb_private.budget_recovery_keys WHERE budget_id=target OR key_id=key_value) THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  INSERT INTO eb_private.budget_recovery_keys(budget_id,key_id,format,recipient,encrypted_identity)
    VALUES(target,key_value,material->>'format',material->>'recipient',material->>'encryptedIdentity');
  -- Only current owners receive identifier hints; access is rechecked by reads.
  FOR owner_id IN SELECT a.user_id FROM public.budget_access a JOIN public.instance_members m ON m.user_id=a.user_id
    WHERE a.budget_id=target AND a.role='owner' ORDER BY a.user_id LOOP
    INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal',owner_id,0) ON CONFLICT DO NOTHING;
    UPDATE public.scope_revisions SET revision=revision+1,updated_at=date_trunc('milliseconds',clock_timestamp())
      WHERE kind='personal' AND id=owner_id AND revision<9007199254740991 RETURNING revision INTO revision_value;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003'; END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id)
      VALUES('personal',owner_id,revision_value,1,'recovery-key',key_value,1,'upsert',request_id_value);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',owner_id,revision_value);
    IF owner_id=actor THEN actor_revision:=revision_value; END IF;
  END LOOP;
  result:=jsonb_build_object('command','recovery.enroll','requestId',request_id_value,
    'key',eb_private.fn_recovery_key_json(target)-'encryptedIdentity','scopeRevision',actor_revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'recovery.enroll',fingerprint,result,actor_revision);
  RETURN result;
END $function$;

REVOKE ALL ON TABLE eb_private.budget_recovery_keys FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_recovery_identity_valid(text),eb_private.fn_recovery_key_json(uuid),
  public.fn_recovery_key_read(jsonb),public.fn_recovery_key_enroll(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_recovery_key_read(jsonb),public.fn_recovery_key_enroll(jsonb) TO authenticated;

-- Preserve the existing delivery/cursor contract with the new identifier kind.
CREATE OR REPLACE FUNCTION eb_private.fn_change_message(kind text, target uuid, revision_value bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  WITH hints AS (
    SELECT entity_kind,entity_id,operation,entity_version,revision,request_id,ordinal
    FROM public.scope_changes WHERE scope_kind=kind AND scope_id=target AND revision=revision_value
    ORDER BY ordinal LIMIT 201
  ), body AS (
    SELECT count(*) BETWEEN 1 AND 200 AND COALESCE(bool_and(entity_kind IN
      ('budget','account','category','flow','occurrence-change','transaction','history','job','recovery-key')),false) AS detailed,
      COALESCE(jsonb_agg(jsonb_build_object('entityKind',entity_kind,'entityId',entity_id,
        'operation',operation,'entityVersion',entity_version,'scopeRevision',revision,'requestId',request_id)
        ORDER BY ordinal),'[]'::jsonb) AS changes FROM hints
  ) SELECT jsonb_build_object('topic','eb:v1:'||kind||':'||target::text,'private',true,
    'event',CASE WHEN detailed THEN 'change' ELSE 'reconcile' END,
    'payload',jsonb_build_object('protocolVersion',1,'scope',jsonb_build_object('kind',kind,'id',target)) ||
      CASE WHEN detailed THEN jsonb_build_object('changes',changes)
        ELSE jsonb_build_object('reason','queue-overflow') END) FROM body;
$function$;

-- Preserve the existing delivery/cursor contract with the new identifier kind.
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
      ('budget','account','category','flow','occurrence-change','transaction','history','job','recovery-key')) THEN reason:='unknown-protocol';
    ELSIF (SELECT count(DISTINCT h->'scopeRevision') FROM jsonb_array_elements(hints) h)<>current_value-after_value THEN reason:='revision-gap';
    END IF;
  END IF;
  IF reason IS NOT NULL THEN RETURN result||jsonb_build_object('state','resync','reason',reason); END IF;
  RETURN result||jsonb_build_object('state','changes','changes',hints);
END $function$;
