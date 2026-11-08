-- A complete selected graph includes personal dependencies and all chosen budgets.
CREATE FUNCTION eb_private.fn_portable_restore_projected_rows(target uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;stage eb_private.portable_restore_sessions%ROWTYPE;
  rows_total bigint;rows_projected bigint;expected_total numeric;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  IF stage.manifest->>'scope'='budget' THEN
    RETURN QUERY SELECT * FROM eb_private.fn_portable_restore_projected_budget_rows(target);
  ELSIF stage.manifest->>'scope'='personal-assets' THEN
    SELECT count(*),count(r.projected_payload) INTO rows_total,rows_projected FROM eb_private.portable_restore_rows r WHERE r.stage_id=target;
    SELECT sum((v.value#>>'{}')::numeric) INTO expected_total FROM jsonb_each(stage.manifest->'contents') v;
    IF rows_total<>expected_total OR rows_total<>rows_projected OR rows_total<>stage.projection_offset THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    RETURN QUERY SELECT jsonb_build_object('kind',r.entity,'recordKey',r.projected_key,'payload',r.projected_payload)
      FROM eb_private.portable_restore_rows r WHERE r.stage_id=target;
  ELSE RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_validate_projected_selection(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;actor uuid;source_rows bigint;generated_actors bigint;row_value record;group_value record;
  all_rows_name text;native_name text;definition jsonb;columns text;projection text;unchanged text;inserted bigint;
  reference jsonb;source_column text;target_column text;target_definition jsonb;key_value jsonb;position_value integer;
  ignored boolean;matches bigint;collision boolean;edges public.nonnegative_integer:=0;entities integer:=0;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  IF NOT eb_private.fn_backup_snapshot_schema_valid() THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT actor_id INTO actor FROM eb_private.portable_restore_sessions WHERE id=target;
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows r WHERE r.stage_id=ANY(chosen) AND
    (r.projected_payload IS DISTINCT FROM eb_private.fn_portable_restore_project_row(r.stage_id,r.entity,r.source_key)
      OR r.projected_key IS DISTINCT FROM eb_private.fn_portable_restore_key(r.stage_id,r.entity,r.source_key))) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  all_rows_name:='portable_projected_'||replace(public.fn_uuid_v7()::text,'-','');
  EXECUTE format('CREATE TEMP TABLE pg_temp.%I(stage_id uuid NOT NULL,scope text NOT NULL,kind text NOT NULL,record_key jsonb NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(kind,record_key)) ON COMMIT DROP',all_rows_name);
  FOREACH selected_id IN ARRAY chosen LOOP
    EXECUTE format('INSERT INTO pg_temp.%I SELECT $1,s.manifest->>''scope'',r.value->>''kind'',r.value->''recordKey'',r.value->''payload''
      FROM eb_private.portable_restore_sessions s CROSS JOIN LATERAL eb_private.fn_portable_restore_projected_rows(s.id) r(value) WHERE s.id=$1',all_rows_name) USING selected_id;
  END LOOP;
  EXECUTE format('CREATE INDEX ON pg_temp.%I ((payload->>''gtin'')) WHERE kind=''product-record''',all_rows_name);
  SELECT count(*) INTO source_rows FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen);
  SELECT count(*) INTO generated_actors FROM eb_private.portable_restore_actor_ids WHERE stage_id=ANY(chosen) AND NOT source_row;
  FOR group_value IN EXECUTE format('SELECT kind,count(*) AS rows FROM pg_temp.%I GROUP BY kind ORDER BY kind',all_rows_name) LOOP
    definition:=eb_private.fn_portable_row_profile()->group_value.kind;
    IF definition IS NULL OR definition->>'scope' NOT IN ('budget','personal','dual') THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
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
  FOR row_value IN EXECUTE format('SELECT scope,kind,record_key,payload FROM pg_temp.%I ORDER BY kind,record_key',all_rows_name) LOOP
    PERFORM eb_private.fn_portable_row_validate(row_value.kind,row_value.scope,row_value.payload::text);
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
      ELSIF reference->>'mode'='budget-selection' THEN
        IF row_value.payload->>(reference->'sourceColumns'->>1)<>actor::text THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
        EXECUTE format('SELECT count(*) FROM pg_temp.%I c WHERE c.kind=''budget'' AND c.record_key=jsonb_build_array($1)',all_rows_name)
          INTO matches USING row_value.payload->(reference->'sourceColumns'->>0);
        IF matches<>1 THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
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
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'sourceRows',source_rows,'generatedAttributions',generated_actors,'entities',entities,'references',edges);
EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_validate_projected_budget(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
BEGIN
  PERFORM eb_private.fn_portable_restore_selection(target);
  IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_sessions WHERE id=target AND manifest->>'scope'='budget') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  RETURN eb_private.fn_portable_restore_validate_projected_selection(target);
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_projected_rows(uuid),eb_private.fn_portable_restore_validate_projected_selection(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Select the reference whose corresponding parent column is the allocated ID.
CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_key(target uuid,kind text,original_key jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; chosen uuid[]; stage_id_value uuid; profile jsonb; row_value eb_private.portable_restore_rows%ROWTYPE;
  column_name text; reference jsonb; destination uuid; matches bigint; position_value integer; result jsonb:='[]'::jsonb;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT actor_id INTO actor FROM eb_private.portable_restore_sessions WHERE id=target;
  profile:=eb_private.fn_portable_row_profile()->kind;
  IF profile IS NULL OR original_key IS NULL OR jsonb_typeof(original_key)<>'array' THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  SELECT * INTO row_value FROM eb_private.portable_restore_rows WHERE stage_id=target AND entity=kind AND source_key=original_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF profile->'key'='["id"]'::jsonb THEN
    IF row_value.destination_id IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    result:=jsonb_build_array(row_value.destination_id);
  ELSE
    FOR column_name IN SELECT jsonb_array_elements_text(profile->'key') LOOP
      IF profile->'ownership' ? column_name THEN result:=result||jsonb_build_array(actor);
      ELSIF profile->'columns'->>column_name='uuid' THEN
        -- Non-owning UUID keys resolve through retained IDs or selected budgets.
        -- The exhaustive catalog control refuses an unsupported future key shape.
        SELECT value INTO reference FROM jsonb_array_elements(eb_private.fn_portable_reference_profile())
          WHERE value->>'source'=kind AND value->'sourceColumns' ? column_name
          AND ((value->>'mode'='retained' AND eb_private.fn_portable_row_profile()->(value->>'target')->'key'='["id"]'::jsonb
            AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(value->'sourceColumns') WITH ORDINALITY k(name,ordinality)
              WHERE k.name=column_name AND value->'targetColumns'->>(k.ordinality::integer-1)='id'))
            OR (value->>'mode'='budget-selection' AND value->'sourceColumns'->>0=column_name));
        IF reference IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
        IF reference->>'mode'='budget-selection' THEN
          SELECT count(*),(array_agg(candidate.destination_id))[1] INTO matches,destination FROM eb_private.portable_restore_rows candidate
            WHERE candidate.stage_id=ANY(chosen) AND candidate.entity='budget' AND candidate.source_key=jsonb_build_array(row_value.payload->column_name);
        ELSE
        SELECT ordinality::integer-1 INTO position_value FROM jsonb_array_elements_text(reference->'targetColumns') WITH ORDINALITY k(name,ordinality) WHERE k.name='id';
        IF reference->'sourceColumns'->>position_value IS DISTINCT FROM column_name THEN
          RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
        SELECT count(*),(array_agg(candidate.destination_id))[1] INTO matches,destination FROM eb_private.portable_restore_rows candidate
          WHERE candidate.stage_id=ANY(chosen) AND candidate.entity=reference->>'target'
          AND candidate.source_key=jsonb_build_array(row_value.payload->column_name)
          AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'targetColumns') WITH ORDINALITY k(name,ordinality)
            WHERE candidate.payload->>k.name IS DISTINCT FROM row_value.payload->>(reference->'sourceColumns'->>(k.ordinality::integer-1)));
        END IF;
        IF matches<>1 OR destination IS NULL THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
        result:=result||jsonb_build_array(destination);
      ELSE result:=result||jsonb_build_array(row_value.payload->column_name);
      END IF;
    END LOOP;
  END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  RETURN result;
END $function$;
