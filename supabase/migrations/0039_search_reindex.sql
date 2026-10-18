-- A requested dictionary belongs to a resource scope, independently of UI language.
CREATE TABLE eb_private.search_reindex_targets (
  scope_kind text NOT NULL,
  scope_id uuid NOT NULL,
  resource text NOT NULL,
  language text NOT NULL CONSTRAINT ck_search_reindex_language CHECK(language IN ('english','spanish','simple')),
  generation public.positive_integer NOT NULL,
  job_id uuid NOT NULL CONSTRAINT fk_search_reindex_job REFERENCES public.jobs(id) ON DELETE RESTRICT,
  after_id uuid,
  completed boolean NOT NULL DEFAULT false,
  CONSTRAINT idx_search_reindex_targets_pk PRIMARY KEY(scope_kind,scope_id,resource),
  CONSTRAINT fk_search_reindex_scope FOREIGN KEY(scope_kind,scope_id) REFERENCES public.scope_revisions(kind,id) ON DELETE RESTRICT,
  CONSTRAINT ck_search_reindex_resource CHECK((scope_kind='personal' AND resource IN ('user_themes','icon_sets')) OR
    (scope_kind='budget' AND resource IN ('history','receipts','receipt_lines','recipes','recipe_ingredients')))
);
-- Existing scope/id unique indexes cover five families. Add only the two
-- missing scope/id indexes for bounded UUID cursor pages.
CREATE INDEX idx_receipt_lines_search_reindex ON public.receipt_lines(budget_id,id);
CREATE INDEX idx_recipe_ingredients_search_reindex ON public.recipe_ingredients(budget_id,id);

CREATE UNIQUE INDEX idx_jobs_search_request ON public.jobs(actor_id,idempotency_key) WHERE kind='search.reindex';

CREATE FUNCTION eb_private.fn_search_scope_allowed(actor uuid,scope_kind text,scope_id uuid,resource text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT COALESCE(eb_private.fn_identity_active(actor)
    AND EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor)
    AND CASE
      WHEN scope_kind='personal' AND resource IN ('user_themes','icon_sets') THEN scope_id=actor
      WHEN scope_kind='budget' AND resource IN ('history','receipts','receipt_lines','recipes','recipe_ingredients') THEN
        EXISTS(SELECT 1 FROM public.budgets b JOIN public.budget_access a ON a.budget_id=b.id
          WHERE b.id=scope_id AND a.user_id=actor AND a.role='owner')
      ELSE false END,false);
$function$;

CREATE FUNCTION eb_private.fn_search_reindex_request(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; scope jsonb; kind text; target uuid; resource_name text; language_name text;
  request_id_value uuid; prior public.jobs%ROWTYPE; generation_value bigint; job_id_value uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','scope','resource','language'])
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR jsonb_typeof(request->'resource') IS DISTINCT FROM 'string'
    OR jsonb_typeof(request->'language') IS DISTINCT FROM 'string'
    OR length(request->>'language') NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  request_id_value:=(request->>'requestId')::uuid;
  resource_name:=request->>'resource';
  language_name:=eb_private.fn_search_language(request->>'language');
  scope:=request->'scope'; kind:=scope->>'kind';
  IF kind='personal' AND eb_private.fn_json_object_shape(scope,ARRAY['kind']) THEN target:=actor;
  ELSIF kind='budget' AND eb_private.fn_json_object_shape(scope,ARRAY['kind','budgetId'])
    AND eb_private.fn_json_uuid_valid(scope->'budgetId') THEN target:=(scope->>'budgetId')::uuid;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF NOT eb_private.fn_search_scope_allowed(actor,kind,target,resource_name) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  SELECT j.* INTO prior FROM public.jobs j WHERE j.actor_id=actor AND j.kind='search.reindex'
    AND j.idempotency_key=request_id_value::text;
  IF FOUND THEN
    IF prior.scope_kind<>kind OR prior.scope_id<>target OR
      prior.parameters<>jsonb_build_object('resource',resource_name,'language',language_name) THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    job_id_value:=prior.id; generation_value:=prior.input_revision;
  ELSE
    SELECT generation INTO generation_value FROM eb_private.search_reindex_targets
      WHERE scope_kind=kind AND scope_id=target AND resource=resource_name FOR UPDATE;
    generation_value:=COALESCE(generation_value,0)+1;
    IF generation_value>9007199254740991 THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003'; END IF;
    INSERT INTO public.jobs(actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,parameters)
      VALUES(actor,kind,target,'search.reindex',request_id_value::text,generation_value,
        jsonb_build_object('resource',resource_name,'language',language_name)) RETURNING id INTO job_id_value;
    INSERT INTO eb_private.search_reindex_targets(scope_kind,scope_id,resource,language,generation,job_id)
      VALUES(kind,target,resource_name,language_name,generation_value,job_id_value)
      ON CONFLICT(scope_kind,scope_id,resource) DO UPDATE SET language=EXCLUDED.language,
        generation=EXCLUDED.generation,job_id=EXCLUDED.job_id,after_id=NULL,completed=false;
  END IF;
  RETURN jsonb_build_object('jobId',job_id_value,'generation',generation_value,'resource',resource_name,
    'language',language_name,'requestId',request_id_value);
END $function$;

-- Acquire the established identity lock before row locks, including direct
-- privileged fixture writes. All authorized mutation/lifecycle paths use this
-- order. It prevents an older-language insert from committing after completion.
CREATE FUNCTION eb_private.fn_search_target_language() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE kind text; target uuid; desired text;
BEGIN
  IF TG_TABLE_NAME IN ('user_themes','icon_sets') THEN kind:='personal'; target:=NEW.owner_user_id;
  ELSIF TG_TABLE_NAME IN ('history','receipts','receipt_lines','recipes','recipe_ingredients') THEN kind:='budget'; target:=NEW.budget_id;
  ELSE RAISE EXCEPTION 'EB_SEARCH_RESOURCE' USING ERRCODE='22023'; END IF;
  SELECT language INTO desired FROM eb_private.search_reindex_targets
    WHERE scope_kind=kind AND scope_id=target AND resource=TG_TABLE_NAME;
  IF FOUND THEN NEW.search_language:=desired; END IF;
  RETURN NEW;
END $function$;
DO $triggers$ DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['history','user_themes','icon_sets','receipts','receipt_lines','recipes','recipe_ingredients'] LOOP
    IF target<>'receipts' THEN
      EXECUTE format('CREATE TRIGGER tr_search_write_lock BEFORE INSERT OR UPDATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement()',target);
    END IF; -- Receipts already have the file-reference statement lock.
    EXECUTE format('CREATE TRIGGER tr_search_00_language BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION eb_private.fn_search_target_language()',target);
  END LOOP;
END $triggers$;

CREATE FUNCTION eb_private.fn_search_reindex_batch(target_job_id uuid,claim_token uuid,claim_fence bigint,batch_size integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; profile eb_private.search_reindex_targets%ROWTYPE;
  resource_name text; language_name text; scope_column text; processed bigint; last_id uuid; complete boolean;
BEGIN
  IF target_job_id IS NULL OR claim_token IS NULL OR claim_fence IS NULL OR claim_fence NOT BETWEEN 1 AND 9007199254740991
    OR batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job_id FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM claim_token
    OR job.fence<>claim_fence OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF job.cancel_requested_at IS NOT NULL THEN RETURN jsonb_build_object('state','cancelled'); END IF;
  IF job.kind<>'search.reindex' OR job.input_revision<1
    OR NOT eb_private.fn_json_object_shape(job.parameters,ARRAY['resource','language'])
    OR jsonb_typeof(job.parameters->'resource') IS DISTINCT FROM 'string'
    OR jsonb_typeof(job.parameters->'language') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  resource_name:=job.parameters->>'resource'; language_name:=job.parameters->>'language';
  IF language_name<>eb_private.fn_search_language(language_name) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF NOT eb_private.fn_search_scope_allowed(job.actor_id,job.scope_kind,job.scope_id,resource_name) THEN
    RETURN jsonb_build_object('state','denied'); END IF;
  SELECT * INTO profile FROM eb_private.search_reindex_targets
    WHERE scope_kind=job.scope_kind AND scope_id=job.scope_id AND resource=resource_name FOR UPDATE;
  IF NOT FOUND OR profile.job_id<>job.id OR profile.generation<>job.input_revision OR profile.language<>language_name THEN
    RETURN jsonb_build_object('state','superseded'); END IF;
  IF job.lease_expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF profile.completed THEN RETURN jsonb_build_object('state','complete','processed',0,'done',job.progress_done); END IF;
  scope_column:=CASE job.scope_kind WHEN 'personal' THEN 'owner_user_id' ELSE 'budget_id' END;
  BEGIN
    EXECUTE format('WITH selected AS MATERIALIZED (SELECT id FROM public.%I WHERE %I=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3 FOR UPDATE),
      written AS (UPDATE public.%I t SET search_language=$4 FROM selected s WHERE t.id=s.id RETURNING t.id)
      SELECT count(*),(array_agg(id ORDER BY id DESC))[1] FROM written',resource_name,scope_column,resource_name)
      INTO processed,last_id USING job.scope_id,profile.after_id,batch_size,language_name;
    IF job.lease_expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'Search claim expired during batch' USING ERRCODE='PBR01'; END IF;
    complete:=processed<batch_size;
    UPDATE eb_private.search_reindex_targets SET after_id=COALESCE(last_id,after_id),completed=complete
      WHERE scope_kind=job.scope_kind AND scope_id=job.scope_id AND resource=resource_name;
    UPDATE public.jobs SET progress_done=progress_done+processed,
      progress_total=CASE WHEN complete THEN progress_done+processed ELSE NULL END,
      version=version+1,updated_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=job.id;
    IF job.lease_expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'Search claim expired during batch' USING ERRCODE='PBR01'; END IF;
  EXCEPTION WHEN SQLSTATE 'PBR01' THEN
    RETURN jsonb_build_object('state','lease-lost');
  END;
  RETURN jsonb_build_object('state',CASE WHEN complete THEN 'complete' ELSE 'progress' END,
    'processed',processed,'done',job.progress_done+processed);
END $function$;

ALTER TABLE eb_private.search_reindex_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE eb_private.search_reindex_targets FROM PUBLIC;
REVOKE ALL ON FUNCTION eb_private.fn_search_scope_allowed(uuid,text,uuid,text),
  eb_private.fn_search_reindex_request(jsonb),
  eb_private.fn_search_target_language(),eb_private.fn_search_reindex_batch(uuid,uuid,bigint,integer) FROM PUBLIC;
DO $private_privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON TABLE eb_private.search_reindex_targets FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_search_scope_allowed(uuid,text,uuid,text),eb_private.fn_search_reindex_request(jsonb),eb_private.fn_search_target_language(),eb_private.fn_search_reindex_batch(uuid,uuid,bigint,integer) FROM %I',role_name);
  END LOOP;
END $private_privileges$;
