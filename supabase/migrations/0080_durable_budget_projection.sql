-- Projected rows remain private and provisional until complete publication validation.
ALTER TABLE eb_private.portable_restore_rows ADD COLUMN projected_payload jsonb,ADD COLUMN projected_key jsonb,
  ADD CONSTRAINT ck_portable_restore_projected_pair CHECK(
    (projected_payload IS NULL AND projected_key IS NULL) OR
    (projected_payload IS NOT NULL AND projected_key IS NOT NULL AND jsonb_typeof(projected_payload)='object'
      AND jsonb_typeof(projected_key)='array' AND
      (destination_id IS NULL OR projected_payload->>'id' IS NOT DISTINCT FROM destination_id::text)));
CREATE UNIQUE INDEX idx_portable_restore_projected_key ON eb_private.portable_restore_rows(stage_id,entity,projected_key) WHERE projected_key IS NOT NULL;
CREATE INDEX idx_portable_restore_unprojected ON eb_private.portable_restore_rows(stage_id,entity,ordinal) WHERE projected_payload IS NULL;
ALTER TABLE eb_private.portable_restore_sessions ADD COLUMN projection_offset public.nonnegative_integer NOT NULL DEFAULT 0,
  ADD COLUMN projection_receipt jsonb;

CREATE FUNCTION eb_private.fn_portable_restore_project_budget_step(target uuid,expected_offset bigint) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;stage eb_private.portable_restore_sessions%ROWTYPE;row_value record;
  projected_row_value jsonb;key_value jsonb;result jsonb;rows_total public.nonnegative_integer;rows_projected public.nonnegative_integer;
  final_total public.nonnegative_integer;final_projected public.nonnegative_integer;processed bigint:=0;written integer;
BEGIN
  IF expected_offset IS NULL OR expected_offset<0 OR expected_offset>9007199254740991 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  IF stage.manifest->>'scope'<>'budget' THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT count(*),count(projected_payload) INTO rows_total,rows_projected FROM eb_private.portable_restore_rows WHERE stage_id=target;
  IF rows_projected<>stage.projection_offset THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF expected_offset>stage.projection_offset THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  IF expected_offset<stage.projection_offset THEN
    processed:=stage.projection_offset-expected_offset;
    IF processed>64 THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
    result:=jsonb_build_object('stageId',target,'offset',expected_offset,'nextOffset',stage.projection_offset,
      'processed',processed,'rows',rows_total,'state',CASE WHEN rows_projected=rows_total THEN 'projected' ELSE 'projecting' END);
    IF stage.projection_receipt IS DISTINCT FROM result THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  ELSE
    FOR row_value IN SELECT entity,source_key FROM eb_private.portable_restore_rows
      WHERE stage_id=target AND projected_payload IS NULL ORDER BY entity,ordinal LIMIT 64 LOOP
      projected_row_value:=eb_private.fn_portable_restore_project_budget_row(target,row_value.entity,row_value.source_key);
      key_value:=eb_private.fn_portable_restore_key(target,row_value.entity,row_value.source_key);
      UPDATE eb_private.portable_restore_rows SET projected_payload=projected_row_value,projected_key=key_value
        WHERE stage_id=target AND entity=row_value.entity AND source_key=row_value.source_key AND projected_payload IS NULL;
      GET DIAGNOSTICS written=ROW_COUNT;
      IF written<>1 THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
      processed:=processed+1;
    END LOOP;
    SELECT count(*),count(projected_payload) INTO final_total,final_projected FROM eb_private.portable_restore_rows WHERE stage_id=target;
    IF final_total<>rows_total OR final_projected<>rows_projected+processed THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=jsonb_build_object('stageId',target,'offset',expected_offset,'nextOffset',final_projected,
      'processed',processed,'rows',rows_total,'state',CASE WHEN final_projected=rows_total THEN 'projected' ELSE 'projecting' END);
    -- Completion reads leave the previous write receipt available for exact retry.
    IF processed>0 THEN UPDATE eb_private.portable_restore_sessions SET projection_offset=final_projected,projection_receipt=result WHERE id=target;END IF;
  END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_budget_step(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
