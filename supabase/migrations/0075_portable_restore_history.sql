-- Every mapped read authorizes the complete immutable selection in stable order.
CREATE FUNCTION eb_private.fn_portable_restore_selection(target uuid) RETURNS uuid[]
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; chosen uuid[]; stage_id_value uuid;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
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

CREATE TABLE eb_private.portable_restore_historical_ids (
  stage_id uuid NOT NULL REFERENCES eb_private.portable_restore_sessions(id) ON DELETE RESTRICT,
  entity text NOT NULL CHECK(entity IN ('schedule','account','category','flow')),
  source_id uuid NOT NULL,
  destination_id uuid NOT NULL,
  live_source boolean NOT NULL,
  PRIMARY KEY(stage_id,entity,source_id),
  UNIQUE(destination_id),
  CHECK(source_id<>destination_id)
);
ALTER TABLE eb_private.portable_restore_historical_ids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE eb_private.portable_restore_historical_ids FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_portable_restore_history_map(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; stage_id_value uuid; subject record; live_id uuid; allocated uuid; profile jsonb; collision boolean;
  prior eb_private.portable_restore_historical_ids%ROWTYPE; total public.nonnegative_integer; inert public.nonnegative_integer;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  PERFORM eb_private.fn_portable_restore_map(target,chosen);
  FOR subject IN SELECT DISTINCT stage_id,entity,source_id::uuid FROM (
    SELECT stage_id,'schedule'::text AS entity,payload->>'schedule_id' AS source_id
      FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen)
        AND entity IN ('history','transaction','receipt','receipt-posting')
    UNION ALL
    SELECT r.stage_id,component.entity,component.source_id FROM eb_private.portable_restore_rows r
      CROSS JOIN LATERAL (VALUES
        ('account',(r.payload->>'account_snapshot')::jsonb->>'id'),
        ('account',(r.payload->>'transfer_snapshot')::jsonb->>'id'),
        ('category',(r.payload->>'category_snapshot')::jsonb->>'id'),
        ('category',(r.payload->>'category_snapshot')::jsonb->'parent'->>'id'),
        ('flow',(r.payload->>'schedule_snapshot')::jsonb->>'flowId')
      ) component(entity,source_id) WHERE r.stage_id=ANY(chosen) AND r.entity='history'
    ) identities WHERE source_id IS NOT NULL ORDER BY stage_id,entity,source_id LOOP
    profile:=eb_private.fn_portable_row_profile()->subject.entity;
    SELECT destination_id INTO live_id FROM eb_private.portable_restore_rows WHERE stage_id=subject.stage_id
      AND entity=subject.entity AND source_key=jsonb_build_array(subject.source_id);
    SELECT * INTO prior FROM eb_private.portable_restore_historical_ids WHERE stage_id=subject.stage_id
      AND entity=subject.entity AND source_id=subject.source_id;
    IF FOUND THEN
      IF prior.live_source IS DISTINCT FROM (live_id IS NOT NULL) OR (live_id IS NOT NULL AND prior.destination_id<>live_id) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      allocated:=prior.destination_id;
    ELSE
      allocated:=COALESCE(live_id,public.fn_uuid_v7());
      INSERT INTO eb_private.portable_restore_historical_ids(stage_id,entity,source_id,destination_id,live_source)
        VALUES(subject.stage_id,subject.entity,subject.source_id,allocated,live_id IS NOT NULL);
    END IF;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I.%I WHERE id=$1)',profile->>'schema',profile->>'table') INTO collision USING allocated;
    IF collision
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE destination_id=allocated
        AND (stage_id<>subject.stage_id OR entity<>subject.entity OR live_id IS NULL)) THEN
      RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  END LOOP;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  SELECT count(*),count(*) FILTER (WHERE NOT live_source) INTO total,inert FROM eb_private.portable_restore_historical_ids WHERE stage_id=ANY(chosen);
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'identities',total,'inert',inert);
EXCEPTION WHEN unique_violation OR check_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_history_key(target uuid,kind text,source uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; stage_id_value uuid; result uuid;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT destination_id INTO result FROM eb_private.portable_restore_historical_ids WHERE stage_id=target AND entity=kind AND source_id=source;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_purge(target uuid,expired_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE; relation_name text; remaining integer:=256; removed integer; total integer:=0;
BEGIN
  IF target IS NULL OR expired_only IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF NOT expired_only THEN actor:=eb_private.fn_require_mutation_actor(); END IF;
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','absent','removed',0); END IF;
  IF expired_only THEN
    IF stage.expires_at>clock_timestamp() AND stage.state<>'discarding' THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  ELSIF stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  UPDATE eb_private.portable_restore_sessions SET state='discarding' WHERE id=target;
  FOREACH relation_name IN ARRAY ARRAY['portable_restore_historical_ids','portable_restore_receipts','portable_restore_fragments','portable_restore_rows','portable_restore_streams'] LOOP
    EXIT WHEN remaining=0;
    EXECUTE format('DELETE FROM eb_private.%I WHERE ctid IN (SELECT ctid FROM eb_private.%I WHERE stage_id=$1 LIMIT $2)',relation_name,relation_name) USING target,remaining;
    GET DIAGNOSTICS removed=ROW_COUNT;total:=total+removed;remaining:=remaining-removed;
  END LOOP;
  IF remaining>0 THEN DELETE FROM eb_private.portable_restore_sessions WHERE id=target;total:=total+1; END IF;
  IF NOT expired_only AND eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('state',CASE WHEN remaining>0 THEN 'absent' ELSE 'discarding' END,'removed',total);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_selection(uuid),eb_private.fn_portable_restore_history_map(uuid),
  eb_private.fn_portable_restore_history_key(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
