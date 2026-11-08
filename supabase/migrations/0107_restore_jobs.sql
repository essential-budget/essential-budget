-- Durable current-session restore admission and independent atomic SQL execution.

CREATE TABLE eb_private.portable_restore_job_requests (
  job_id uuid PRIMARY KEY REFERENCES public.jobs(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  session_id uuid NOT NULL,
  request_id uuid NOT NULL,
  target_stage_id uuid NOT NULL,
  selected_stage_ids uuid[] NOT NULL CHECK(cardinality(selected_stage_ids)>0 AND array_position(selected_stage_ids,NULL) IS NULL),
  request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_id,request_id)
);
CREATE TABLE eb_private.portable_restore_execution (
  transaction_id text PRIMARY KEY CHECK(transaction_id ~ '^[0-9]+$'),
  job_id uuid NOT NULL REFERENCES eb_private.portable_restore_job_requests(job_id) ON DELETE RESTRICT,
  claim_token uuid NOT NULL,
  claim_fence public.positive_integer NOT NULL
);
ALTER TABLE eb_private.portable_restore_job_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE eb_private.portable_restore_execution ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eb_private.portable_restore_job_requests,eb_private.portable_restore_execution FROM PUBLIC,anon,authenticated,service_role;

-- Captured session authority is independent of browser lifetime, but never of
-- current identity, membership, instance or the actual session's expiry.
CREATE FUNCTION eb_private.fn_restore_job_actor(target_job uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE admission eb_private.portable_restore_job_requests%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO admission FROM eb_private.portable_restore_job_requests WHERE job_id=target_job;
  IF NOT FOUND OR admission.expires_at<=clock_timestamp()
    OR admission.instance_id IS DISTINCT FROM (SELECT instance_id FROM eb_private.identity_state WHERE singleton)
    OR NOT eb_private.fn_identity_active(admission.actor_id)
    OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=admission.actor_id)
    OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=admission.session_id AND user_id=admission.actor_id
      AND (not_after IS NULL OR not_after>clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN admission.actor_id;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_restore_job_actor(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only the private runner inserts this transaction's execution context. Neither
-- a request parameter, caller GUC nor temporary object can provide worker identity.
CREATE FUNCTION eb_private.fn_portable_restore_actor(target uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE context eb_private.portable_restore_execution%ROWTYPE;
  admission eb_private.portable_restore_job_requests%ROWTYPE;job public.jobs%ROWTYPE;actor uuid;
BEGIN
  SELECT * INTO context FROM eb_private.portable_restore_execution WHERE transaction_id=pg_current_xact_id()::text;
  IF NOT FOUND THEN RETURN eb_private.fn_require_restore_actor();END IF;
  actor:=eb_private.fn_restore_job_actor(context.job_id);
  SELECT * INTO STRICT admission FROM eb_private.portable_restore_job_requests WHERE job_id=context.job_id;
  SELECT * INTO job FROM public.jobs WHERE id=admission.job_id FOR UPDATE;
  IF NOT FOUND OR job.kind<>'backup.restore' OR job.state<>'running' OR job.scope_kind<>'personal'
    OR job.scope_id<>actor OR job.actor_id<>actor OR job.cancel_requested_at IS NOT NULL
    OR job.lease_token IS DISTINCT FROM context.claim_token OR job.fence<>context.claim_fence
    OR job.lease_expires_at IS NULL OR job.lease_expires_at<=clock_timestamp()
    OR target IS NULL OR NOT(target=ANY(admission.selected_stage_ids)) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN actor;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_actor(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.fn_restore_commit(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;session_id_value uuid;target uuid;chosen uuid[];selected_id uuid;
  normalized jsonb;request_id_value uuid;fingerprint text;prior public.mutation_receipts%ROWTYPE;
  result jsonb;job_id_value uuid;revision_value bigint;deadline timestamptz;original_deadline timestamptz;configuration eb_private.hosted_dispatch%ROWTYPE;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','stageId','preferences'])
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'stageId') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  -- Match scheduler/configuration lock order before taking identity or job locks.
  PERFORM pg_advisory_xact_lock(hashtextextended('essential-budget:hosted-dispatch',0));
  actor:=eb_private.fn_require_restore_actor();
  SELECT instance_id INTO instance FROM eb_private.identity_state WHERE singleton;
  session_id_value:=(NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
  target:=(request->>'stageId')::uuid;request_id_value:=(request->>'requestId')::uuid;
  normalized:=request||jsonb_build_object('stageId',target,'requestId',request_id_value);
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'restore.commit' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_job_requests r WHERE r.actor_id=actor
      AND r.request_id=request_id_value AND r.instance_id=instance AND r.request=normalized) THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO configuration FROM eb_private.hosted_dispatch WHERE singleton;
  IF NOT FOUND OR NOT configuration.enabled THEN RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000';END IF;
  PERFORM eb_private.fn_hosted_dispatch_runtime();
  PERFORM eb_private.fn_hosted_dispatch_owned(configuration.cron_job_id);
  IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobid=configuration.cron_job_id AND active) THEN
    RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000';END IF;
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT min(expires_at) INTO original_deadline FROM eb_private.portable_restore_sessions WHERE id=ANY(chosen);
  PERFORM eb_private.fn_portable_restore_require_preferences(target,normalized->'preferences');
  PERFORM eb_private.fn_portable_restore_validate_projected_selection(target);
  PERFORM eb_private.fn_portable_restore_images_complete(target);
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_job_requests r JOIN public.jobs j ON j.id=r.job_id
    WHERE r.selected_stage_ids && chosen AND j.state IN ('queued','running','retry-wait','uncertain')) THEN
    RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  deadline:=clock_timestamp()+interval '1 hour';
  UPDATE eb_private.portable_restore_sessions SET expires_at=greatest(expires_at,deadline) WHERE id=ANY(chosen);
  SELECT revision INTO STRICT revision_value FROM public.scope_revisions WHERE kind='personal' AND id=actor;
  INSERT INTO public.jobs(actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,progress_total)
    VALUES(actor,'personal',actor,'backup.restore',request_id_value::text,revision_value,1) RETURNING id INTO job_id_value;
  INSERT INTO eb_private.portable_restore_job_requests(job_id,actor_id,instance_id,session_id,request_id,target_stage_id,selected_stage_ids,request,expires_at)
    VALUES(job_id_value,actor,instance,session_id_value,request_id_value,target,chosen,normalized,deadline);
  result:=jsonb_build_object('requestId',request_id_value,'jobId',job_id_value);
  SELECT revision INTO STRICT revision_value FROM public.scope_revisions WHERE kind='personal' AND id=actor;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'restore.commit',fingerprint,result,revision_value);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  IF original_deadline IS NULL OR original_deadline<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result;
END $function$;

CREATE FUNCTION public.fn_restore_result(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;admission eb_private.portable_restore_job_requests%ROWTYPE;publication jsonb;result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId']) OR NOT eb_private.fn_json_uuid_valid(request->'jobId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_require_restore_actor();
  SELECT r.* INTO admission FROM eb_private.portable_restore_job_requests r WHERE r.job_id=(fn_restore_result.request->>'jobId')::uuid AND r.actor_id=actor;
  IF NOT FOUND OR admission.instance_id IS DISTINCT FROM (SELECT instance_id FROM eb_private.identity_state WHERE singleton)
    OR NOT eb_private.fn_job_visible(admission.job_id,actor) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT p.result INTO publication FROM eb_private.portable_restore_publications p
    WHERE p.actor_id=actor AND p.request_id=admission.request_id AND p.instance_id=admission.instance_id AND p.request=admission.request;
  result:=jsonb_build_object('requestId',admission.request_id,'stageId',admission.target_stage_id,'job',eb_private.fn_job_json(admission.job_id),'publication',publication);
  IF eb_private.fn_require_restore_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.fn_restore_commit(jsonb),public.fn_restore_result(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_require(target uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE;
BEGIN
  actor:=eb_private.fn_portable_restore_actor(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND OR stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF stage.state='discarding' OR stage.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000'; END IF;
  RETURN actor;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_selection(target uuid) RETURNS uuid[]
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; chosen uuid[]; stage_id_value uuid;
BEGIN
  actor:=eb_private.fn_portable_restore_actor(target);
  SELECT mapping_selection INTO chosen FROM eb_private.portable_restore_sessions WHERE id=target AND actor_id=actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF chosen IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP
    PERFORM eb_private.fn_portable_restore_require(stage_id_value);
    IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_sessions WHERE id=stage_id_value
      AND state='rows-ready' AND mapping_selection=chosen) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  END LOOP;
  RETURN chosen;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_publish(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;target uuid;request_id_value uuid;chosen uuid[];selected_id uuid;
  normalized jsonb;prior eb_private.portable_restore_publications%ROWTYPE;review jsonb;images jsonb;graph jsonb;
  work_name text;kind text;definition jsonb;columns text;projection text;assignments text;key_match text;actual_values text;
  item record;payload_value jsonb;version_value bigint;written_at timestamptz;changed boolean;
  budget_ids uuid[];budget_value uuid;personal_revision bigint;result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','stageId','preferences'])
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'stageId') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  target:=(request->>'stageId')::uuid;
  actor:=eb_private.fn_portable_restore_actor(target);
  SELECT instance_id INTO instance FROM eb_private.identity_state WHERE singleton;
  request_id_value:=(request->>'requestId')::uuid;
  normalized:=request||jsonb_build_object('requestId',request_id_value,'stageId',target);
  SELECT * INTO prior FROM eb_private.portable_restore_publications p
    WHERE p.actor_id=actor AND p.request_id=request_id_value FOR UPDATE;
  IF FOUND THEN
    IF prior.instance_id<>instance THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF prior.request IS DISTINCT FROM normalized THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    IF eb_private.fn_portable_restore_actor(target) IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    RETURN prior.result;
  END IF;
  chosen:=eb_private.fn_portable_restore_selection(target);
  review:=eb_private.fn_portable_restore_require_preferences(target,normalized->'preferences');
  images:=eb_private.fn_portable_restore_images_complete(target);
  graph:=eb_private.fn_portable_restore_materialize_graph(target);
  written_at:=clock_timestamp();
  SELECT COALESCE(array_agg(destination_id ORDER BY destination_id),'{}'::uuid[]) INTO budget_ids
    FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen) AND entity='budget';
  FOREACH budget_value IN ARRAY budget_ids LOOP
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES(budget_value,actor,'owner');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget',budget_value);
  END LOOP;

  work_name:='portable_publish_'||replace(public.fn_uuid_v7()::text,'-','');
  EXECUTE format('CREATE TEMP TABLE pg_temp.%I(kind text NOT NULL,record_key jsonb NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(kind,record_key)) ON COMMIT DROP',work_name);
  EXECUTE format('INSERT INTO pg_temp.%I SELECT entity,projected_key,projected_payload FROM eb_private.portable_restore_rows
    WHERE stage_id=ANY($1) AND entity=ANY($2)',work_name) USING chosen,
    ARRAY['user-settings','user-budget-sort','notification','notification-preferences','notification-kind-preferences'];
  IF review->>'notifications'='use-backup' THEN
    DELETE FROM public.notification_kind_preferences WHERE user_id=actor;
    IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen) AND entity='notification-preferences') THEN
      -- A complete personal archive with no explicit row means native defaults.
      -- Keep a monotonic live version even when resetting an existing preference.
      SELECT version INTO version_value FROM public.notification_preferences WHERE user_id=actor;
      IF version_value=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
      INSERT INTO public.notification_preferences AS d(user_id,version,updated_at)
        VALUES(actor,COALESCE(version_value+1,1),written_at)
        ON CONFLICT(user_id) DO UPDATE SET push_enabled=EXCLUDED.push_enabled,delivery_hour=EXCLUDED.delivery_hour,
          timezone=EXCLUDED.timezone,digest_frequency=EXCLUDED.digest_frequency,digest_weekday=EXCLUDED.digest_weekday,
          include_past_due=EXCLUDED.include_past_due,version=EXCLUDED.version,updated_at=EXCLUDED.updated_at;
    END IF;
  END IF;
  FOREACH kind IN ARRAY ARRAY['user-budget-sort','notification','user-settings','notification-preferences','notification-kind-preferences'] LOOP
    IF kind='user-settings' AND review->>'settings'='keep-current' THEN CONTINUE;END IF;
    IF kind IN ('notification-preferences','notification-kind-preferences') AND review->>'notifications'='keep-current' THEN CONTINUE;END IF;
    definition:=eb_private.fn_portable_row_profile()->kind;
    SELECT string_agg(format('%I',key),',' ORDER BY key),
      string_agg(CASE WHEN value#>>'{}' IN ('jsonb','jsonb?') THEN format('($1->>%L)::jsonb',key) ELSE format('r.%I',key) END,',' ORDER BY key),
      string_agg(format('%I=EXCLUDED.%I',key,key),',' ORDER BY key) FILTER(WHERE key<>'user_id')
      INTO columns,projection,assignments FROM jsonb_each(definition->'columns');
    FOR item IN EXECUTE format('SELECT record_key,payload FROM pg_temp.%I WHERE kind=$1 ORDER BY record_key',work_name) USING kind LOOP
      payload_value:=item.payload;
      IF kind IN ('user-settings','notification-preferences') THEN
        EXECUTE format('SELECT version FROM %I.%I WHERE user_id=$1',definition->>'schema',definition->>'table') INTO version_value USING actor;
        IF version_value=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
        payload_value:=payload_value||jsonb_build_object('version',COALESCE(version_value+1,1)::text,
          'updated_at',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
        EXECUTE format('UPDATE pg_temp.%I SET payload=$1 WHERE kind=$2 AND record_key=$3',work_name) USING payload_value,kind,item.record_key;
      END IF;
      EXECUTE format('INSERT INTO %I.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::%I.%I,$1) r %s',
        definition->>'schema',definition->>'table',columns,projection,definition->>'schema',definition->>'table',
        CASE WHEN kind IN ('user-settings','notification-preferences') THEN 'ON CONFLICT(user_id) DO UPDATE SET '||assignments ELSE '' END) USING payload_value;
    END LOOP;
    -- Preserve exact retained values after native writes, including nested JSON
    -- precision. Only the explicitly fresh preference revision/time were replaced.
    SELECT string_agg(CASE WHEN definition->'columns'->>name='int8' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',name,name)
      ELSE format('to_jsonb(d.%I) IS NOT DISTINCT FROM s.payload->%L',name,name) END,' AND ')
      INTO key_match FROM jsonb_array_elements_text(definition->'key') k(name);
    SELECT string_agg(CASE rtrim(value#>>'{}','?')
      WHEN 'jsonb' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::jsonb',key,key)
      WHEN 'numeric' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::numeric',key,key)
      WHEN 'int8' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',key,key)
      WHEN 'date' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::date',key,key)
      WHEN 'timestamptz' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::timestamptz',key,key)
      ELSE format('COALESCE(to_jsonb(d.%I),''null''::jsonb) IS NOT DISTINCT FROM s.payload->%L',key,key) END,' AND ')
      INTO actual_values FROM jsonb_each(definition->'columns');
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM pg_temp.%I s WHERE s.kind=$1 AND NOT EXISTS(
      SELECT 1 FROM %I.%I d WHERE %s AND %s))',work_name,definition->>'schema',definition->>'table',key_match,actual_values)
      INTO changed USING kind;
    IF changed THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  END LOOP;
  INSERT INTO public.user_budget_sort(user_id,budget_id)
    SELECT actor,b FROM unnest(budget_ids) b ON CONFLICT(user_id,budget_id) DO NOTHING;
  EXECUTE format('DROP TABLE pg_temp.%I',work_name);
  SET CONSTRAINTS ALL IMMEDIATE;

  -- Rebuild operational revisions; archived revisions never authorize a write.
  FOREACH budget_value IN ARRAY budget_ids LOOP
    PERFORM eb_private.fn_record_budget_change(budget_value,(SELECT version FROM public.budgets WHERE id=budget_value),'upsert',request_id_value,ARRAY[actor]);
  END LOOP;
  INSERT INTO public.asset_revisions AS d(owner_user_id,kind,asset_id,revision,updated_at)
    SELECT DISTINCT actor,CASE entity WHEN 'user-theme' THEN 'theme-list' WHEN 'icon-set' THEN 'icon-list' ELSE 'icon-overrides' END,
      CASE WHEN entity='user-icon-override' THEN (projected_payload->>'icon_set_id')::uuid ELSE NULL END,1,written_at
    FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen) AND entity IN ('user-theme','icon-set','user-icon-override')
    ON CONFLICT ON CONSTRAINT idx_asset_revisions_scope DO UPDATE SET revision=d.revision+1,updated_at=EXCLUDED.updated_at;
  UPDATE public.scope_revisions s SET revision=s.revision+1,updated_at=written_at
    WHERE s.kind='personal' AND s.id=actor AND s.revision<9007199254740991 RETURNING s.revision INTO personal_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
    VALUES('personal',actor,personal_revision,1,'restore',target,1,'invalidate',request_id_value,written_at);
  INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',actor,personal_revision);

  result:=jsonb_build_object('state','published','requestId',request_id_value,'stageId',target,
    'selectedStages',cardinality(chosen),'sourceRows',graph->'sourceRows','budgets',to_jsonb(budget_ids),'images',images->'images',
    'preferences',jsonb_build_object('settings',review->'settings','notifications',review->'notifications'),'personalRevision',personal_revision);
  INSERT INTO eb_private.portable_restore_publications(actor_id,instance_id,request_id,target_stage_id,selected_stage_ids,request,result)
    VALUES(actor,instance,request_id_value,target,chosen,normalized,result);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  UPDATE eb_private.portable_restore_sessions SET state='discarding' WHERE id=ANY(chosen);
  IF eb_private.fn_portable_restore_actor(target) IS DISTINCT FROM actor OR instance IS DISTINCT FROM
    (SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF (SELECT count(*) FROM eb_private.portable_restore_sessions WHERE id=ANY(chosen) AND actor_id=actor AND instance_id=instance
      AND state='discarding' AND expires_at>clock_timestamp())<>cardinality(chosen) THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  IF (SELECT count(*) FROM eb_private.portable_restore_images WHERE stage_id=ANY(chosen))<>(images->>'images')::bigint
    OR EXISTS(SELECT 1 FROM eb_private.portable_restore_images i
      LEFT JOIN eb_private.portable_restore_rows r ON r.stage_id=i.stage_id AND r.entity='file-object' AND r.source_key=jsonb_build_array(i.source_id)
      LEFT JOIN public.file_objects f ON f.id=i.object_id
      WHERE i.stage_id=ANY(chosen) AND (i.verified_at IS NULL OR i.object_id IS DISTINCT FROM r.destination_id OR f.id IS NULL
        OR i.metadata IS DISTINCT FROM jsonb_build_object('mimeType',f.mime_type,'sha256',f.sha256,'byteSize',f.byte_size,'width',f.width,'height',f.height))) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_job_settle(target_job_id uuid, claim_token uuid,
  claim_fence bigint, next_state text, failure_code text, expired boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz:=clock_timestamp(); outcome_value text;
BEGIN
  IF next_state IS NULL OR next_state NOT IN ('succeeded','failed','cancelled','retry-wait','uncertain')
    OR (failure_code IS NOT NULL AND failure_code NOT IN ('denied','cancelled','conflict','retry_later','unexpected','invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input'))
    OR expired IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job_id FOR UPDATE;
  stamp:=clock_timestamp();
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM claim_token
    OR job.fence IS DISTINCT FROM claim_fence
    OR (expired AND job.lease_expires_at>stamp) OR (NOT expired AND job.lease_expires_at<=stamp) THEN RETURN false; END IF;
  IF failure_code IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input') AND job.kind NOT IN ('backup.generate','backup.restore') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF next_state='retry-wait' AND job.attempts>=job.max_attempts THEN next_state:='failed'; END IF;
  outcome_value:=CASE next_state WHEN 'succeeded' THEN 'succeeded' WHEN 'cancelled' THEN 'cancelled'
    WHEN 'retry-wait' THEN 'retryable-error' WHEN 'uncertain' THEN 'uncertain' ELSE 'permanent-error' END;
  UPDATE public.job_attempts SET outcome=outcome_value,error_code=failure_code,finished_at=stamp
    WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000'; END IF;
  UPDATE public.jobs SET state=next_state,error_code=failure_code,
    lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,
    next_run_at=CASE WHEN next_state='retry-wait' THEN stamp+make_interval(secs=>
      LEAST(300,2^LEAST(job.attempts,8)::integer)*(0.75+random()*0.5)) ELSE next_run_at END,
    cancel_requested_at=CASE WHEN next_state='cancelled' THEN COALESCE(cancel_requested_at,stamp) ELSE cancel_requested_at END,
    finished_at=CASE WHEN next_state IN ('succeeded','failed','cancelled') THEN stamp ELSE NULL END,
    version=version+1,updated_at=date_trunc('milliseconds',stamp)
    WHERE id=job.id AND state='running' AND lease_token=claim_token AND fence=claim_fence;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_job_json(target_job_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('id',j.id,'scope',jsonb_build_object('kind',j.scope_kind,'id',j.scope_id),
    'kind',j.kind,'state',j.state,'attempts',j.attempts,'maxAttempts',j.max_attempts,
    'nextRunAt',to_char(j.next_run_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'progressDone',j.progress_done,'progressTotal',j.progress_total,
    'cancelRequestedAt',to_char(j.cancel_requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'finishedAt',to_char(j.finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'createdAt',to_char(j.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(j.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'version',j.version,
    'error',CASE WHEN j.error_code IS NULL THEN NULL ELSE jsonb_build_object(
      'code',CASE WHEN j.error_code='conflict' THEN 'version_conflict' WHEN j.error_code IN ('denied','cancelled','retry_later') THEN j.error_code WHEN j.kind IN ('backup.generate','backup.restore') AND j.error_code IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input') THEN j.error_code ELSE 'capability_unavailable' END,
      'parameters','{}'::jsonb,'retryable',j.error_code='retry_later') END)
  FROM public.jobs j WHERE j.id=target_job_id;
$function$;

CREATE OR REPLACE FUNCTION public.fn_job_cancel(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; request_id_value uuid; expected bigint; job public.jobs%ROWTYPE;
  prior public.mutation_receipts%ROWTYPE; fingerprint text; result jsonb; revision_value bigint; stamp timestamptz;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId','requestId','expectedVersion'])
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity(); actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501'; END IF;
  target:=(request->>'jobId')::uuid; request_id_value:=(request->>'requestId')::uuid;
  expected:=(request->>'expectedVersion')::numeric::bigint;
  IF NOT eb_private.fn_job_visible(target,actor) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('jobId',target,'requestId',request_id_value,'expectedVersion',expected)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'job.cancel' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF job.version<>expected THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF job.kind NOT IN ('search.reindex','backup.generate','backup.restore') THEN RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  stamp:=clock_timestamp();
  IF job.state IN ('queued','retry-wait','running') AND job.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF job.kind='backup.generate' AND job.state IN ('running','queued','retry-wait') AND eb_private.fn_registered_job_preflight(target)='complete' THEN
    IF job.state='running' THEN
      IF NOT eb_private.fn_backup_job_reconcile(target,job.lease_token,job.fence,job.lease_expires_at<=clock_timestamp()) THEN
        RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    ELSE
      revision_value:=eb_private.fn_backup_job_progress(target);
      IF revision_value<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
      UPDATE public.jobs SET state='succeeded',error_code=NULL,progress_done=revision_value,progress_total=revision_value,
        finished_at=stamp,version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=target;
    END IF;
  ELSIF job.state='running' THEN
    IF NOT eb_private.fn_job_settle(target,job.lease_token,job.fence,'cancelled','cancelled',job.lease_expires_at<=clock_timestamp()) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  ELSIF job.state IN ('queued','retry-wait') THEN
    UPDATE public.jobs SET state='cancelled',cancel_requested_at=stamp,finished_at=stamp,error_code='cancelled',
      version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=target;
  ELSIF job.state='uncertain' THEN
    RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
  result:=jsonb_build_object('requestId',request_id_value,'job',eb_private.fn_job_json(target));
  SELECT revision INTO revision_value FROM public.scope_revisions WHERE kind='personal' AND id=actor;
  IF COALESCE(revision_value,0)=0 THEN revision_value:=eb_private.fn_publish_job_change(target); END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'job.cancel',fingerprint,result,revision_value);
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_restore_stage(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text;target uuid;actor uuid;chosen uuid[];selected_id uuid;result jsonb;
  stage eb_private.portable_restore_sessions%ROWTYPE;streams jsonb;validation jsonb;original_deadline timestamptz;
BEGIN
  operation:=request->>'operation';
  IF operation='begin' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','requestId','manifest']) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_begin(request-'operation');
    RETURN result||jsonb_build_object('operation',operation,'requestId',(request->>'requestId')::uuid);
  END IF;
  IF operation NOT IN ('append','finish','select','project','review','status','renew','discard') OR operation IS NULL
    OR NOT eb_private.fn_json_uuid_valid(request->'stageId') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  target:=(request->>'stageId')::uuid;
  IF operation='append' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId','entity','offset','payload'])
      OR jsonb_typeof(request->'entity') IS DISTINCT FROM 'string'
      OR NOT eb_private.fn_json_integer_valid(request->'offset',0,9007199254740991)
      OR jsonb_typeof(request->'payload') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_append(target,request->>'entity',(request->>'offset')::numeric::bigint,request->>'payload');
  ELSIF operation='select' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId','selectedStageIds'])
      OR jsonb_typeof(request->'selectedStageIds') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(request->'selectedStageIds') v WHERE NOT eb_private.fn_json_uuid_valid(v)) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    SELECT array_agg(v::uuid) INTO chosen FROM jsonb_array_elements_text(request->'selectedStageIds') v;
    result:=eb_private.fn_portable_restore_map(target,chosen);
    PERFORM eb_private.fn_portable_restore_history_map(target);
    PERFORM eb_private.fn_portable_restore_actor_map(target);
  ELSIF operation='project' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId','offset'])
      OR NOT eb_private.fn_json_integer_valid(request->'offset',0,9007199254740991) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_project_step(target,(request->>'offset')::numeric::bigint);
  ELSE
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId']) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    IF operation='finish' THEN
      result:=eb_private.fn_portable_restore_rows_finish(target);
    ELSIF operation='discard' THEN
      PERFORM eb_private.fn_lock_identity();
      IF EXISTS(SELECT 1 FROM eb_private.portable_restore_job_requests r JOIN public.jobs j ON j.id=r.job_id
        WHERE target=ANY(r.selected_stage_ids) AND j.state IN ('queued','running','retry-wait','uncertain')) THEN
        -- Check ownership before reporting that this stage belongs to active work.
        PERFORM eb_private.fn_portable_restore_require(target);
        RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
      -- The maintenance-only expired flag and image attestations never come from a client.
      result:=eb_private.fn_portable_restore_purge(target,false)||jsonb_build_object('stageId',target);
    ELSIF operation='review' THEN
      validation:=eb_private.fn_portable_restore_validate_financial(target);
      result:=jsonb_build_object('stageId',target,'state','reviewed','validation',validation,
        'images',eb_private.fn_portable_restore_images_complete(target),
        'preferences',eb_private.fn_portable_restore_preferences(target));
    ELSE
      actor:=eb_private.fn_portable_restore_require(target);
      SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
      IF operation='renew' THEN
        chosen:=COALESCE(stage.mapping_selection,ARRAY[target]);
        -- Check every old lease before extending any of them. Never revive expired work.
        FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
        SELECT min(expires_at) INTO original_deadline FROM eb_private.portable_restore_sessions WHERE id=ANY(chosen);
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=ANY(chosen);
        FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
        SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
      END IF;
      SELECT COALESCE(jsonb_agg(jsonb_build_object('entity',s.entity,'nextOffset',s.byte_count,'rows',s.row_count,
        'pendingBytes',s.pending_bytes) ORDER BY s.entity),'[]'::jsonb) INTO streams
        FROM eb_private.portable_restore_streams s WHERE s.stage_id=target;
      result:=jsonb_build_object('stageId',target,'state',stage.state,'sourceId',stage.manifest->'sourceId',
        'generationId',stage.manifest->'generationId','scope',stage.manifest->'scope',
        'expiresAt',to_char(stage.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'selectedStageIds',stage.mapping_selection,'projectionOffset',stage.projection_offset,'streams',streams);
      IF eb_private.fn_portable_restore_require(target) IS DISTINCT FROM actor THEN
        RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    END IF;
  END IF;
  IF operation='renew' AND (original_deadline IS NULL OR original_deadline<=clock_timestamp()) THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result||jsonb_build_object('operation',operation);
END $function$;

CREATE FUNCTION eb_private.fn_restore_job_tick() RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE;admission eb_private.portable_restore_job_requests%ROWTYPE;
  stamp timestamptz;claimed boolean;failure_code text;result jsonb;settled boolean;completed boolean:=false;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  stamp:=clock_timestamp();
  SELECT j.* INTO job FROM public.jobs j JOIN eb_private.portable_restore_job_requests r ON r.job_id=j.id
    WHERE j.kind='backup.restore' AND (j.state='running' OR (j.state IN ('queued','retry-wait') AND j.next_run_at<=stamp))
    ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','idle');END IF;
  SELECT * INTO STRICT admission FROM eb_private.portable_restore_job_requests WHERE job_id=job.id;
  stamp:=clock_timestamp();
  claimed:=job.state<>'running';
  IF admission.expires_at<=stamp OR (NOT claimed AND job.lease_expires_at<=stamp) THEN
    IF claimed THEN
      UPDATE public.jobs SET state='failed',error_code='invalid_input',finished_at=stamp,
        version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id;
    ELSE
      IF NOT eb_private.fn_job_settle(job.id,job.lease_token,job.fence,'failed','invalid_input',job.lease_expires_at<=clock_timestamp()) THEN
        RAISE EXCEPTION 'EB_JOB_LEASE_LOST' USING ERRCODE='55000';END IF;
    END IF;
    RETURN jsonb_build_object('state','settled','jobId',job.id,'jobState','failed');
  END IF;
  IF claimed THEN
    IF job.attempts>=job.max_attempts THEN
      UPDATE public.jobs SET state='failed',error_code='retry_later',finished_at=stamp,
        version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id;
      RETURN jsonb_build_object('state','settled','jobId',job.id,'jobState','failed');
    END IF;
    UPDATE public.jobs SET state='running',attempts=attempts+1,fence=fence+1,lease_token=gen_random_uuid(),
      heartbeat_at=stamp,lease_expires_at=admission.expires_at,error_code=NULL,
      version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id RETURNING * INTO job;
    INSERT INTO public.job_attempts(job_id,attempt,fence,started_at) VALUES(job.id,job.attempts,job.fence,stamp);
  END IF;
  INSERT INTO eb_private.portable_restore_execution(transaction_id,job_id,claim_token,claim_fence)
    VALUES(pg_current_xact_id()::text,job.id,job.lease_token,job.fence);
  BEGIN
    PERFORM eb_private.fn_portable_restore_actor(admission.target_stage_id);
    IF eb_private.fn_portable_restore_selection(admission.target_stage_id) IS DISTINCT FROM admission.selected_stage_ids THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF claimed THEN
      PERFORM eb_private.fn_portable_restore_require_preferences(admission.target_stage_id,admission.request->'preferences');
    ELSE
      result:=eb_private.fn_portable_restore_publish(admission.request);
      IF result->>'state' IS DISTINCT FROM 'published' THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
      UPDATE public.jobs SET progress_done=1,progress_total=1 WHERE id=job.id;
      PERFORM eb_private.fn_portable_restore_actor(admission.target_stage_id);
      IF NOT eb_private.fn_job_settle(job.id,job.lease_token,job.fence,'succeeded',NULL,false) THEN
        RAISE EXCEPTION 'EB_JOB_LEASE_LOST' USING ERRCODE='55000';END IF;
      -- Settlement and publication share this subtransaction. A deadline or
      -- session lost during settlement rolls both back before recording failure.
      PERFORM eb_private.fn_restore_job_actor(job.id);
      IF job.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_JOB_LEASE_LOST' USING ERRCODE='55000';END IF;
      completed:=true;
    END IF;
  EXCEPTION WHEN query_canceled THEN failure_code:='retry_later';
    WHEN OTHERS THEN
      failure_code:=CASE
        WHEN SQLSTATE='42501' THEN 'denied'
        WHEN SQLSTATE='P0001' AND SQLERRM='EB_VERSION_CONFLICT' THEN 'conflict'
        WHEN SQLSTATE='23503' THEN 'dependency_conflict'
        WHEN SQLSTATE IN ('22023','55000','23514','23505','22003') THEN 'invalid_input'
        ELSE 'unexpected' END;
  END;
  DELETE FROM eb_private.portable_restore_execution WHERE transaction_id=pg_current_xact_id()::text;
  IF failure_code IS NULL AND claimed THEN
    RETURN jsonb_build_object('state','claimed','jobId',job.id);
  END IF;
  IF completed THEN RETURN jsonb_build_object('state','settled','jobId',job.id,'jobState','succeeded');END IF;
  settled:=eb_private.fn_job_settle(job.id,job.lease_token,job.fence,'failed',failure_code,job.lease_expires_at<=clock_timestamp());
  IF NOT settled THEN RAISE EXCEPTION 'EB_JOB_LEASE_LOST' USING ERRCODE='55000';END IF;
  RETURN jsonb_build_object('state','settled','jobId',job.id,'jobState','failed');
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_restore_job_tick() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_hosted_dispatch_tick() RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE configuration eb_private.hosted_dispatch%ROWTYPE; response record;
  credential text; request_id bigint; outcome text; status integer; failure_count integer;
BEGIN
  -- This mutex is independent of identity and financial locks. pg_net sends only
  -- after commit; the transaction never waits for the outbound HTTP response.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('essential-budget:hosted-dispatch',0)) THEN RETURN 'busy'; END IF;
  SELECT * INTO configuration FROM eb_private.hosted_dispatch WHERE singleton FOR UPDATE;
  IF NOT FOUND OR NOT configuration.enabled THEN RETURN 'disabled'; END IF;
  PERFORM eb_private.fn_hosted_dispatch_runtime();
  PERFORM eb_private.fn_hosted_dispatch_owned(configuration.cron_job_id);
  IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobid=configuration.cron_job_id AND active) THEN RETURN 'disabled';END IF;
  -- Restore execution is local SQL. HTTP pending/backoff and browser closure do
  -- not prevent a previously admitted restore from making durable progress.
  PERFORM eb_private.fn_restore_job_tick();
  DELETE FROM cron.job_run_details WHERE runid IN (SELECT runid FROM cron.job_run_details
    WHERE jobid=configuration.cron_job_id AND end_time<clock_timestamp()-interval '7 days'
    ORDER BY end_time,runid LIMIT 100);
  IF configuration.pending_request_id IS NOT NULL THEN
    SELECT status_code,timed_out,error_msg IS NOT NULL AS errored INTO response
      FROM net._http_response WHERE id=configuration.pending_request_id;
    IF FOUND THEN
      status := CASE WHEN response.status_code BETWEEN 100 AND 599 THEN response.status_code END;
      outcome := CASE WHEN COALESCE(response.timed_out,false) OR response.errored THEN 'transport-error'
        WHEN status=200 THEN 'accepted' ELSE 'http-error' END;
    ELSIF configuration.pending_since>clock_timestamp()-interval '75 seconds' THEN RETURN 'pending';
    ELSE outcome := 'expired';
    END IF;
    -- Remove only this owned request if it never left the asynchronous queue.
    DELETE FROM net.http_request_queue WHERE id=configuration.pending_request_id;
    failure_count := CASE WHEN outcome='accepted' THEN 0 ELSE least(configuration.failures+1,6) END;
    UPDATE eb_private.hosted_dispatch SET pending_request_id=NULL,pending_since=NULL,
      last_outcome=outcome,last_status=status,failures=failure_count,
      next_run_at=clock_timestamp()+make_interval(secs=>CASE WHEN failure_count=0 THEN 0 ELSE least(300,5*(1<<failure_count)) END)
      WHERE singleton;
    -- HTTP acceptance never settles a job or acknowledges a change delivery.
    RETURN outcome;
  END IF;
  IF configuration.next_run_at>clock_timestamp() THEN RETURN 'backoff'; END IF;
  IF NOT eb_private.fn_secret_logging_safe() THEN
    UPDATE eb_private.hosted_dispatch SET last_outcome='logging-unsafe',last_status=NULL,
      next_run_at=clock_timestamp()+interval '5 minutes' WHERE singleton;
    RETURN 'logging-unsafe';
  END IF;
  BEGIN
    SELECT decrypted_secret INTO credential FROM vault.decrypted_secrets WHERE id=configuration.vault_id;
    IF credential IS NULL OR octet_length(credential)>512 OR credential !~ '^sb_secret_[A-Za-z0-9_-]{20,}$' THEN
      RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000'; END IF;
    -- pg_net follows redirects. The public API key may cross origins; the secret
    -- uses standard Authorization, which libcurl strips across origins. Basic
    -- avoids the gateway treating a modern service key as a bearer JWT.
    -- Automated setup must prove that behavior in the installed managed runtime.
    request_id := net.http_post(
      url=>'https://'||configuration.project_reference||'.supabase.co/functions/v1/eb-job-dispatch',
      body=>'{}'::jsonb,params=>'{}'::jsonb,
      headers=>jsonb_build_object('apikey',configuration.publishable_key,'Authorization','Basic '||replace(encode(convert_to('eb-job-dispatch:'||credential,'UTF8'),'base64'),chr(10),''),
        'Content-Type','application/json'),timeout_milliseconds=>65000);
    IF request_id IS NULL THEN RAISE EXCEPTION 'EB_DISPATCH_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  EXCEPTION WHEN OTHERS THEN
    failure_count := least(configuration.failures+1,6);
    UPDATE eb_private.hosted_dispatch SET failures=failure_count,last_outcome='transport-error',last_status=NULL,
      next_run_at=clock_timestamp()+make_interval(secs=>least(300,5*(1<<failure_count))) WHERE singleton;
    RETURN 'transport-error';
  END;
  UPDATE eb_private.hosted_dispatch SET pending_request_id=request_id,pending_since=clock_timestamp(),
    last_outcome='queued',last_status=NULL WHERE singleton;
  RETURN 'queued';
END $function$;

GRANT EXECUTE ON FUNCTION public.fn_restore_commit(jsonb),public.fn_restore_result(jsonb) TO authenticated;
