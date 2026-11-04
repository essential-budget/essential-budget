-- Private committed restore orchestration. Public submission and durable worker
-- authority are separate boundaries and receive no grant from this migration.
CREATE TABLE eb_private.portable_restore_publications (
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL,
  request_id uuid NOT NULL,
  target_stage_id uuid NOT NULL UNIQUE,
  selected_stage_ids uuid[] NOT NULL CHECK(cardinality(selected_stage_ids)>0 AND array_position(selected_stage_ids,NULL) IS NULL),
  request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(actor_id,request_id)
);
ALTER TABLE eb_private.portable_restore_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eb_private.portable_restore_publications FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_portable_restore_publish(request jsonb) RETURNS jsonb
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
  actor:=eb_private.fn_require_mutation_actor();
  SELECT instance_id INTO instance FROM eb_private.identity_state WHERE singleton;
  target:=(request->>'stageId')::uuid;request_id_value:=(request->>'requestId')::uuid;
  normalized:=request||jsonb_build_object('requestId',request_id_value,'stageId',target);
  SELECT * INTO prior FROM eb_private.portable_restore_publications p
    WHERE p.actor_id=actor AND p.request_id=request_id_value FOR UPDATE;
  IF FOUND THEN
    IF prior.instance_id<>instance THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF prior.request IS DISTINCT FROM normalized THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    IF eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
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
  IF eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor OR instance IS DISTINCT FROM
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
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_publish(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing delivery/cursor contract with the new identifier kind.
CREATE OR REPLACE FUNCTION eb_private.fn_change_message(kind text, target uuid, revision_value bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  WITH hints AS (
    SELECT entity_kind,entity_id,operation,entity_version,revision,request_id,ordinal
    FROM public.scope_changes WHERE scope_kind=kind AND scope_id=target AND revision=revision_value
    ORDER BY ordinal LIMIT 201
  ), body AS (
    SELECT count(*) BETWEEN 1 AND 200 AND COALESCE(bool_and(entity_kind IN
      ('budget','account','category','flow','occurrence-change','transaction','history','job','recovery-key','restore')),false) AS detailed,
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
      ('budget','account','category','flow','occurrence-change','transaction','history','job','recovery-key','restore')) THEN reason:='unknown-protocol';
    ELSIF (SELECT count(DISTINCT h->'scopeRevision') FROM jsonb_array_elements(hints) h)<>current_value-after_value THEN reason:='revision-gap';
    END IF;
  END IF;
  IF reason IS NOT NULL THEN RETURN result||jsonb_build_object('state','resync','reason',reason); END IF;
  RETURN result||jsonb_build_object('state','changes','changes',hints);
END $function$;
