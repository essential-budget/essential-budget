CREATE TABLE eb_private.portable_restore_actor_ids (
  stage_id uuid NOT NULL REFERENCES eb_private.portable_restore_sessions(id) ON DELETE RESTRICT,
  source_actor_id uuid NOT NULL,
  destination_id uuid NOT NULL,
  source_row boolean NOT NULL,
  PRIMARY KEY(stage_id,source_actor_id),
  UNIQUE(destination_id),
  CHECK(source_actor_id<>destination_id)
);
ALTER TABLE eb_private.portable_restore_actor_ids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE eb_private.portable_restore_actor_ids FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX idx_portable_restore_attribution_origin ON eb_private.portable_restore_rows
  (stage_id,(payload->>'source_budget_id'),(payload->>'source_actor_id')) WHERE entity='attribution';

CREATE FUNCTION eb_private.fn_portable_restore_actor_map(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; stage_id_value uuid; subject record; source_budget uuid; existing_id uuid; allocated uuid;
  prior eb_private.portable_restore_actor_ids%ROWTYPE; total public.nonnegative_integer; fresh public.nonnegative_integer;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  PERFORM eb_private.fn_portable_restore_map(target,chosen);
  FOR subject IN SELECT DISTINCT r.stage_id,(r.payload->>field.name)::uuid AS actor_id
    FROM eb_private.portable_restore_rows r
    JOIN jsonb_each(eb_private.fn_portable_row_profile()) profile ON profile.key=r.entity
    CROSS JOIN LATERAL jsonb_array_elements_text(profile.value->'attribution') field(name)
    WHERE r.stage_id=ANY(chosen) AND r.payload->>field.name IS NOT NULL ORDER BY r.stage_id,actor_id LOOP
    SELECT (manifest->>'sourceId')::uuid INTO source_budget FROM eb_private.portable_restore_sessions
      WHERE id=subject.stage_id AND manifest->>'scope'='budget';
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    SELECT destination_id INTO existing_id FROM eb_private.portable_restore_rows WHERE stage_id=subject.stage_id AND entity='attribution'
      AND payload->>'source_budget_id'=source_budget::text AND payload->>'source_actor_id'=subject.actor_id::text;
    SELECT * INTO prior FROM eb_private.portable_restore_actor_ids WHERE stage_id=subject.stage_id AND source_actor_id=subject.actor_id;
    IF FOUND THEN
      IF prior.source_row IS DISTINCT FROM (existing_id IS NOT NULL) OR (existing_id IS NOT NULL AND prior.destination_id<>existing_id) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      allocated:=prior.destination_id;
    ELSE
      allocated:=COALESCE(existing_id,public.fn_uuid_v7());
      INSERT INTO eb_private.portable_restore_actor_ids(stage_id,source_actor_id,destination_id,source_row)
        VALUES(subject.stage_id,subject.actor_id,allocated,existing_id IS NOT NULL);
    END IF;
    IF EXISTS(SELECT 1 FROM public.budget_attributions WHERE id=allocated)
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE destination_id=allocated
        AND (stage_id<>subject.stage_id OR entity<>'attribution' OR existing_id IS NULL))
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_historical_ids WHERE destination_id=allocated) THEN
      RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  END LOOP;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  SELECT count(*),count(*) FILTER(WHERE NOT source_row) INTO total,fresh FROM eb_private.portable_restore_actor_ids WHERE stage_id=ANY(chosen);
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'actors',total,'newActors',fresh);
EXCEPTION WHEN unique_violation OR check_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_actor_key(target uuid,source uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; stage_id_value uuid; result uuid;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT destination_id INTO result FROM eb_private.portable_restore_actor_ids WHERE stage_id=target AND source_actor_id=source;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_actor_map(uuid),eb_private.fn_portable_restore_actor_key(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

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
  FOREACH relation_name IN ARRAY ARRAY['portable_restore_actor_ids','portable_restore_historical_ids','portable_restore_receipts','portable_restore_fragments','portable_restore_rows','portable_restore_streams'] LOOP
    EXIT WHEN remaining=0;
    EXECUTE format('DELETE FROM eb_private.%I WHERE ctid IN (SELECT ctid FROM eb_private.%I WHERE stage_id=$1 LIMIT $2)',relation_name,relation_name) USING target,remaining;
    GET DIAGNOSTICS removed=ROW_COUNT;total:=total+removed;remaining:=remaining-removed;
  END LOOP;
  IF remaining>0 THEN DELETE FROM eb_private.portable_restore_sessions WHERE id=target;total:=total+1; END IF;
  IF NOT expired_only AND eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('state',CASE WHEN remaining>0 THEN 'absent' ELSE 'discarding' END,'removed',total);
END $function$;

-- Recheck collisions in either allocation order while preserving selected-row reuse.
CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_map(target uuid,selected uuid[]) RETURNS jsonb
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
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows r JOIN eb_private.portable_restore_actor_ids a
      ON a.destination_id=r.destination_id WHERE r.stage_id=ANY(chosen)
      AND NOT(a.stage_id=r.stage_id AND a.source_row AND r.entity='attribution' AND r.payload->>'source_actor_id'=a.source_actor_id::text))
    OR EXISTS(SELECT 1 FROM eb_private.portable_restore_rows r JOIN eb_private.portable_restore_historical_ids h
      ON h.destination_id=r.destination_id WHERE r.stage_id=ANY(chosen)
      AND NOT(h.stage_id=r.stage_id AND h.live_source AND h.entity=r.entity AND r.source_key=jsonb_build_array(h.source_id))) THEN
    RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  SELECT count(*),count(destination_id) INTO total,allocated FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen);
  IF total<>(validation->>'rows')::bigint THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'rows',total,'allocated',allocated);
EXCEPTION WHEN unique_violation OR check_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_history_map(target uuid) RETURNS jsonb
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
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_actor_ids WHERE destination_id=allocated)
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE destination_id=allocated
        AND (stage_id<>subject.stage_id OR entity<>subject.entity OR live_id IS NULL)) THEN
      RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  END LOOP;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  SELECT count(*),count(*) FILTER (WHERE NOT live_source) INTO total,inert FROM eb_private.portable_restore_historical_ids WHERE stage_id=ANY(chosen);
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'identities',total,'inert',inert);
EXCEPTION WHEN unique_violation OR check_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;
