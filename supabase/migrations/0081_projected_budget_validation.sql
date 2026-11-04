-- One private row provider also supplies synthesized inert actors to publication.
CREATE FUNCTION eb_private.fn_portable_restore_projected_budget_rows(target uuid)
RETURNS SETOF jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;stage eb_private.portable_restore_sessions%ROWTYPE;
  rows_total bigint;rows_projected bigint;expected_total numeric;destination_budget uuid;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  IF stage.manifest->>'scope'<>'budget' THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT count(*),count(r.projected_payload) INTO rows_total,rows_projected FROM eb_private.portable_restore_rows r WHERE r.stage_id=target;
  SELECT sum((v.value#>>'{}')::numeric) INTO expected_total FROM jsonb_each(stage.manifest->'contents') v;
  IF rows_total<>expected_total OR rows_total<>rows_projected OR rows_total<>stage.projection_offset THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT r.destination_id INTO destination_budget FROM eb_private.portable_restore_rows r WHERE r.stage_id=target AND r.entity='budget';
  IF destination_budget IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  RETURN QUERY SELECT jsonb_build_object('kind',r.entity,'recordKey',r.projected_key,'payload',r.projected_payload)
    FROM eb_private.portable_restore_rows r WHERE r.stage_id=target
    UNION ALL SELECT jsonb_build_object('kind','attribution','recordKey',jsonb_build_array(a.destination_id),'payload',
      jsonb_build_object('id',a.destination_id,'budget_id',destination_budget,
      'source_budget_id',(stage.manifest->>'sourceId')::uuid,'source_actor_id',a.source_actor_id))
      FROM eb_private.portable_restore_actor_ids a WHERE a.stage_id=target AND NOT a.source_row;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
END $function$;

-- Native CHECKs, domains, unique keys and all projected FK edges are verified here.
-- Live financial triggers and verified image publication remain separate obligations.
CREATE FUNCTION eb_private.fn_portable_restore_validate_projected_budget(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;actor uuid;source_rows bigint;generated_actors bigint;row_value record;group_value record;
  all_rows_name text;native_name text;definition jsonb;columns text;projection text;unchanged text;inserted bigint;
  reference jsonb;source_column text;target_column text;target_definition jsonb;key_value jsonb;position_value integer;
  ignored boolean;matches bigint;collision boolean;edges public.nonnegative_integer:=0;entities integer:=0;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  IF NOT eb_private.fn_backup_snapshot_schema_valid() THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT actor_id INTO actor FROM eb_private.portable_restore_sessions WHERE id=target;
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows r WHERE r.stage_id=target AND
    (r.projected_payload IS DISTINCT FROM eb_private.fn_portable_restore_project_budget_row(target,r.entity,r.source_key)
      OR r.projected_key IS DISTINCT FROM eb_private.fn_portable_restore_key(target,r.entity,r.source_key))) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  all_rows_name:='portable_projected_'||replace(public.fn_uuid_v7()::text,'-','');
  EXECUTE format('CREATE TEMP TABLE pg_temp.%I(kind text NOT NULL,record_key jsonb NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(kind,record_key)) ON COMMIT DROP',all_rows_name);
  EXECUTE format('INSERT INTO pg_temp.%I SELECT r.value->>''kind'',r.value->''recordKey'',r.value->''payload'' FROM eb_private.fn_portable_restore_projected_budget_rows($1) r(value)',all_rows_name) USING target;
  EXECUTE format('CREATE INDEX ON pg_temp.%I ((payload->>''gtin'')) WHERE kind=''product-record''',all_rows_name);
  SELECT count(*) INTO source_rows FROM eb_private.portable_restore_rows WHERE stage_id=target;
  SELECT count(*) INTO generated_actors FROM eb_private.portable_restore_actor_ids WHERE stage_id=target AND NOT source_row;
  FOR group_value IN EXECUTE format('SELECT kind,count(*) AS rows FROM pg_temp.%I GROUP BY kind ORDER BY kind',all_rows_name) LOOP
    definition:=eb_private.fn_portable_row_profile()->group_value.kind;
    IF definition IS NULL OR definition->>'scope' NOT IN ('budget','dual') THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    IF definition->'key'='["id"]'::jsonb THEN
      EXECUTE format('SELECT EXISTS(SELECT 1 FROM pg_temp.%I s JOIN %I.%I d ON d.id=(s.payload->>''id'')::uuid WHERE s.kind=$1)',
        all_rows_name,definition->>'schema',definition->>'table') INTO collision USING group_value.kind;
      IF collision THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
    END IF;
    native_name:='portable_native_'||replace(public.fn_uuid_v7()::text,'-','');
    EXECUTE format('CREATE TEMP TABLE pg_temp.%I (LIKE %I.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING INDEXES) ON COMMIT DROP',
      native_name,definition->>'schema',definition->>'table');
    SELECT string_agg(format('%I',key),',' ORDER BY key),
      string_agg(CASE WHEN value#>>'{}' IN ('jsonb','jsonb?') THEN format('(s.payload->>%L)::jsonb',key) ELSE format('r.%I',key) END,',' ORDER BY key),
      string_agg(CASE rtrim(value#>>'{}','?')
        WHEN 'jsonb' THEN 'true'
        WHEN 'numeric' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::numeric',key,key)
        WHEN 'int8' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',key,key)
        WHEN 'timestamptz' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::timestamptz',key,key)
        WHEN 'date' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::date',key,key)
        ELSE format('COALESCE(to_jsonb(r.%I),''null''::jsonb) IS NOT DISTINCT FROM s.payload->%L',key,key) END,' AND ' ORDER BY key)
      INTO columns,projection,unchanged FROM jsonb_each(definition->'columns');
    EXECUTE format('INSERT INTO pg_temp.%I (%s) SELECT %s FROM pg_temp.%I s CROSS JOIN LATERAL jsonb_populate_record(NULL::%I.%I,s.payload) r WHERE s.kind=$1 AND %s',
      native_name,columns,projection,all_rows_name,definition->>'schema',definition->>'table',unchanged) USING group_value.kind;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    IF inserted<>group_value.rows THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    EXECUTE format('DROP TABLE pg_temp.%I',native_name);entities:=entities+1;
  END LOOP;
  FOR row_value IN EXECUTE format('SELECT kind,record_key,payload FROM pg_temp.%I ORDER BY kind,record_key',all_rows_name) LOOP
    PERFORM eb_private.fn_portable_row_validate(row_value.kind,'budget',row_value.payload::text);
    FOR reference IN SELECT value FROM jsonb_array_elements(eb_private.fn_portable_reference_profile()) WHERE value->>'source'=row_value.kind LOOP
      ignored:=false;
      FOR source_column IN SELECT jsonb_array_elements_text(reference->'sourceColumns') LOOP
        IF NOT row_value.payload ? source_column THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
        IF row_value.payload->source_column='null'::jsonb THEN ignored:=true;END IF;
      END LOOP;
      IF ignored THEN CONTINUE;END IF;
      IF reference->>'mode'='ownership' THEN
        IF row_value.payload->>(reference->'sourceColumns'->>0)<>actor::text THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      ELSIF reference->>'mode'='currency' THEN
        IF NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=row_value.payload->>'currency') THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      ELSIF reference->>'mode'='retained' THEN
        target_definition:=eb_private.fn_portable_row_profile()->(reference->>'target');key_value:='[]'::jsonb;
        FOR target_column IN SELECT jsonb_array_elements_text(target_definition->'key') LOOP
          SELECT ordinality::integer-1 INTO position_value FROM jsonb_array_elements_text(reference->'targetColumns') WITH ORDINALITY k(name,ordinality) WHERE k.name=target_column;
          IF position_value IS NULL THEN key_value:=NULL;EXIT;END IF;
          key_value:=key_value||jsonb_build_array(row_value.payload->(reference->'sourceColumns'->>position_value));
        END LOOP;
        IF key_value IS NULL AND (reference->>'target'<>'product-record' OR row_value.kind<>'product-pairing') THEN
          RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
        EXECUTE format('SELECT count(*) FROM pg_temp.%I c WHERE c.kind=$1 AND
          (($2 IS NOT NULL AND c.record_key=$2) OR ($2 IS NULL AND c.payload->>''gtin''=$3->>''gtin'')) AND
          NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text($4->''targetColumns'') WITH ORDINALITY k(name,ordinality)
            WHERE c.payload->>k.name IS DISTINCT FROM $3->>($4->''sourceColumns''->>(k.ordinality::integer-1)))',all_rows_name)
          INTO matches USING reference->>'target',key_value,row_value.payload,reference;
        IF matches<>1 THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
      ELSE RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      edges:=edges+1;
    END LOOP;
  END LOOP;
  EXECUTE format('DROP TABLE pg_temp.%I',all_rows_name);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN jsonb_build_object('stageId',target,'sourceRows',source_rows,'generatedAttributions',generated_actors,'entities',entities,'references',edges);
EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_projected_budget_rows(uuid),eb_private.fn_portable_restore_validate_projected_budget(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
