CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_native_rows(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE stage eb_private.portable_restore_sessions%ROWTYPE; stream record; profile jsonb;
  temporary_name text; columns text; projection text; unchanged text; inserted bigint; total public.nonnegative_integer:=0; entities integer:=0;
BEGIN
  PERFORM eb_private.fn_portable_restore_require(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  IF stage.state<>'rows-ready' THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOR stream IN SELECT entity,row_count FROM eb_private.portable_restore_streams WHERE stage_id=target ORDER BY entity LOOP
    profile:=eb_private.fn_portable_row_profile()->stream.entity;
    IF profile IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    temporary_name:='portable_check_'||replace(public.fn_uuid_v7()::text,'-','');
    EXECUTE format('CREATE TEMP TABLE pg_temp.%I (LIKE %I.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING INDEXES) ON COMMIT DROP',
      temporary_name,profile->>'schema',profile->>'table');
    -- Direct JSONB casts preserve JSON null as a value, distinct from SQL NULL.
    -- They also preserve nested numeric precision without a JavaScript conversion.
    SELECT string_agg(format('%I',key),',' ORDER BY key),
      string_agg(CASE WHEN value#>>'{}' IN ('jsonb','jsonb?') THEN format('(s.payload->>%L)::jsonb',key)
        ELSE format('r.%I',key) END,',' ORDER BY key),
      string_agg(CASE rtrim(value#>>'{}','?')
        WHEN 'jsonb' THEN 'true'
        WHEN 'numeric' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::numeric',key,key)
        WHEN 'int8' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',key,key)
        WHEN 'timestamptz' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::timestamptz',key,key)
        WHEN 'date' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::date',key,key)
        ELSE format('COALESCE(to_jsonb(r.%I),''null''::jsonb) IS NOT DISTINCT FROM s.payload->%L',key,key)
        END,' AND ' ORDER BY key) INTO columns,projection,unchanged FROM jsonb_each(profile->'columns');
    -- A ready source necessarily had a credential, which portable data excludes.
    -- A non-secret sentinel exists only in this disposable native check. It never
    -- enters source staging, a mapping, a live connection or an outbound request.
    IF stream.entity='bank-connection' THEN
      columns:=columns||',secret_ref';
      projection:=projection||',CASE WHEN r.state=''ready'' THEN ''00000000-0000-0000-0000-000000000000''::uuid ELSE NULL END';
    END IF;
    -- Typmods can round before CHECK/domain evaluation. Reject any value-changing
    -- conversion; the exact expected row count makes filtering an atomic refusal.
    EXECUTE format('INSERT INTO pg_temp.%I (%s) SELECT %s FROM eb_private.portable_restore_rows s
      CROSS JOIN LATERAL jsonb_populate_record(NULL::%I.%I,s.payload) r WHERE s.stage_id=$1 AND s.entity=$2 AND %s',
      temporary_name,columns,projection,profile->>'schema',profile->>'table',unchanged) USING target,stream.entity;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    IF inserted<>stream.row_count THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    total:=total+inserted;entities:=entities+1;
    EXECUTE format('DROP TABLE pg_temp.%I',temporary_name);
    PERFORM eb_private.fn_portable_restore_require(target);
  END LOOP;
  RETURN jsonb_build_object('stageId',target,'rows',total,'entities',entities);
EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;


-- Mapping stays inside the existing isolated stage and its bounded purge lifecycle.
ALTER TABLE eb_private.portable_restore_sessions ADD COLUMN mapping_selection uuid[];
ALTER TABLE eb_private.portable_restore_sessions ADD CONSTRAINT portable_restore_mapping_selection_valid
  CHECK (mapping_selection IS NULL OR (array_ndims(mapping_selection)=1 AND cardinality(mapping_selection)>0
    AND array_position(mapping_selection,NULL) IS NULL AND id=ANY(mapping_selection)));
ALTER TABLE eb_private.portable_restore_rows ADD COLUMN destination_id uuid;
ALTER TABLE eb_private.portable_restore_rows ADD CONSTRAINT portable_restore_destination_distinct
  CHECK (destination_id IS NULL OR (payload ? 'id' AND destination_id::text<>payload->>'id'));
CREATE UNIQUE INDEX idx_portable_restore_destination ON eb_private.portable_restore_rows(destination_id) WHERE destination_id IS NOT NULL;

CREATE FUNCTION eb_private.fn_portable_restore_map(target uuid,selected uuid[]) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; stage_id_value uuid; profile record; validation jsonb; collision boolean;
  allocated public.nonnegative_integer; total public.nonnegative_integer;
BEGIN
  -- Validation takes the same stable stage locks used for allocation and replay.
  validation:=eb_private.fn_portable_restore_validate(target,selected);
  SELECT array_agg(item ORDER BY item) INTO chosen FROM unnest(selected) item;
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_sessions WHERE id=ANY(chosen)
    AND mapping_selection IS NOT NULL AND mapping_selection IS DISTINCT FROM chosen) THEN
    RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  UPDATE eb_private.portable_restore_sessions SET mapping_selection=chosen WHERE id=ANY(chosen) AND mapping_selection IS NULL;
  FOR profile IN SELECT key AS entity,value AS definition FROM jsonb_each(eb_private.fn_portable_row_profile()) WHERE value->'key'='["id"]'::jsonb LOOP
    UPDATE eb_private.portable_restore_rows SET destination_id=public.fn_uuid_v7()
      WHERE stage_id=ANY(chosen) AND entity=profile.entity AND destination_id IS NULL;
    -- New identities must not alias an existing destination. Publication must
    -- recheck this under its final transaction; this is no reservation of live IDs.
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM eb_private.portable_restore_rows s JOIN %I.%I d ON d.id=s.destination_id
      WHERE s.stage_id=ANY($1) AND s.entity=$2)',profile.definition->>'schema',profile.definition->>'table')
      INTO collision USING chosen,profile.entity;
    IF collision THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  END LOOP;
  SELECT count(*),count(destination_id) INTO total,allocated FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen);
  IF total<>(validation->>'rows')::bigint THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'rows',total,'allocated',allocated);
EXCEPTION WHEN unique_violation OR check_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_key(target uuid,kind text,original_key jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; chosen uuid[]; stage_id_value uuid; profile jsonb; row_value eb_private.portable_restore_rows%ROWTYPE;
  column_name text; reference jsonb; destination uuid; matches bigint; position_value integer; result jsonb:='[]'::jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  -- Read only the selection before taking stable locks. Every member, including
  -- the requested source, is authorized before any mapped value is returned.
  SELECT mapping_selection INTO chosen FROM eb_private.portable_restore_sessions WHERE id=target AND actor_id=actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF chosen IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP
    PERFORM eb_private.fn_portable_restore_require(stage_id_value);
    IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_sessions WHERE id=stage_id_value
      AND state='rows-ready' AND mapping_selection=chosen) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  END LOOP;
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
          AND ((value->>'mode'='retained' AND eb_private.fn_portable_row_profile()->(value->>'target')->'key'='["id"]'::jsonb)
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

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_map(uuid,uuid[]),eb_private.fn_portable_restore_key(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
