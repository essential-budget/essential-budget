-- Retained immutable descriptors support export after plaintext snapshot cleanup.
CREATE INDEX idx_object_pins_backup_cursor ON public.object_pins(generation_id,object_id) WHERE kind='backup';

CREATE FUNCTION eb_private.fn_backup_export_context(generation uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_upload_progress%ROWTYPE;
  catalog eb_private.backup_catalog_progress%ROWTYPE; first_page eb_private.backup_catalog_objects%ROWTYPE;
  counts jsonb; rows_value numeric; bytes_value numeric; parts_value bigint; images_value bigint;
BEGIN
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=generation;
  SELECT * INTO progress FROM eb_private.backup_upload_progress WHERE generation_id=generation;
  SELECT * INTO catalog FROM eb_private.backup_catalog_progress WHERE generation_id=generation;
  SELECT * INTO first_page FROM eb_private.backup_catalog_objects WHERE generation_id=generation AND position=1 AND state='verified';
  IF snapshot.generation_id IS NULL OR progress.generation_id IS NULL OR catalog.generation_id IS NULL OR first_page.id IS NULL
    OR progress.cursor_row IS NOT NULL OR catalog.next_position IS NOT NULL THEN RETURN NULL;END IF;
  SELECT count(*),COALESCE(sum((descriptor->>'rows')::bigint),0),COALESCE(sum((descriptor->>'plaintextBytes')::bigint),0)
    INTO parts_value,rows_value,bytes_value FROM eb_private.backup_upload_parts WHERE generation_id=generation AND state='verified';
  SELECT count(*) INTO images_value FROM public.object_pins p JOIN public.file_objects f ON f.id=p.object_id
    WHERE p.generation_id=generation AND p.kind='backup' AND f.kind='image' AND f.state='confirmed' AND f.budget_id=snapshot.budget_id;
  IF parts_value<>progress.part_count OR parts_value<1 OR rows_value<>snapshot.row_count OR bytes_value<>snapshot.byte_count
    OR rows_value<>progress.completed_rows OR bytes_value<>progress.completed_bytes OR images_value<>snapshot.image_count
    OR parts_value+images_value>9007199254740991 OR catalog.page_count<>(parts_value+images_value+255)/256 THEN RETURN NULL;END IF;
  SELECT jsonb_object_agg(kind,COALESCE(found.rows,0)) INTO counts FROM unnest(ARRAY[
    'budget','budget-guard','account','category','flow','schedule','occurrence-change','history','schedule-position','transaction',
    'source-identity','bank-connection','bank-account','import-batch','bank-transaction','bank-sync-checkpoint','product-record',
    'product-pairing','product-name','package-read','receipt-batch','receipt','receipt-image','receipt-line','receipt-posting',
    'receipt-posting-line','receipt-match-dismissal','merchant-alias','product-mapping','receipt-sync-rule','receipt-sync-proposal',
    'shopping-list','shopping-item','recipe','recipe-ingredient','recipe-image','file-object','attribution','access-history'
  ]) kind LEFT JOIN (SELECT descriptor->>'entity' AS entity,sum((descriptor->>'rows')::bigint) AS rows
    FROM eb_private.backup_upload_parts WHERE generation_id=generation AND state='verified' GROUP BY descriptor->>'entity') found ON found.entity=kind;
  RETURN jsonb_build_object('format','essential-budget-hosted-v1','contentVersion',1,'scope','budget',
    'generationId',generation,'sourceId',snapshot.budget_id,'sourceRevision',snapshot.source_revision,
    'capturedAt',to_char(snapshot.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'currencyLocked',snapshot.currency_locked,'key',jsonb_build_object('keyId',snapshot.recovery_material->'keyId',
      'recipient',snapshot.recovery_material->'recipient','identitySha256',snapshot.recovery_material->'identitySha256'),
    'firstPage',jsonb_build_object('id',first_page.id,'ciphertextBytes',first_page.ciphertext_bytes,'ciphertextSha256',first_page.ciphertext_sha256),
    'pageCount',catalog.page_count,'dataPartCount',parts_value,'imageCount',snapshot.image_count,
    'rowCount',snapshot.row_count,'byteCount',snapshot.byte_count,'contents',counts);
END $function$;

CREATE FUNCTION eb_private.fn_backup_export_page(generation uuid,budget uuid,cursor_value jsonb,row_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE entries jsonb:='[]'::jsonb; data_entries jsonb; before_image uuid; before_position bigint; wanted integer:=row_limit+1;
  next_cursor jsonb; last_entry jsonb;
BEGIN
  IF cursor_value->>'kind'='image' THEN
    before_image:=(cursor_value->>'objectId')::uuid;
    IF NOT EXISTS(SELECT 1 FROM public.object_pins p JOIN public.file_objects f ON f.id=p.object_id
      WHERE p.kind='backup' AND p.generation_id=generation AND p.object_id=before_image AND f.kind='image' AND f.state='confirmed' AND f.budget_id=budget) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSIF cursor_value->>'kind'='data' THEN
    before_position:=(cursor_value->>'position')::numeric::bigint;
    IF NOT EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE generation_id=generation AND position=before_position AND state='verified') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  IF before_position IS NULL THEN
    SELECT COALESCE(jsonb_agg(entry ORDER BY object_id DESC),'[]'::jsonb) INTO entries FROM (
      SELECT p.object_id,jsonb_build_object('kind','image-reference','objectId',p.object_id,
        'metadata',jsonb_build_object('mimeType',f.mime_type,'byteSize',f.byte_size,'sha256',f.sha256,'width',f.width,'height',f.height)) AS entry
      FROM public.object_pins p JOIN public.file_objects f ON f.id=p.object_id
      WHERE p.kind='backup' AND p.generation_id=generation AND (before_image IS NULL OR p.object_id<before_image)
        AND f.kind='image' AND f.state='confirmed' AND f.budget_id=budget ORDER BY p.object_id DESC LIMIT wanted
    ) selected;
  END IF;
  wanted:=wanted-jsonb_array_length(entries);
  IF wanted>0 THEN
    SELECT COALESCE(jsonb_agg(entry ORDER BY position DESC),'[]'::jsonb) INTO data_entries FROM (
      SELECT p.position,(p.descriptor-'generationId'-'start'-'next')||jsonb_build_object('kind','data','position',p.position) AS entry
      FROM eb_private.backup_upload_parts p WHERE p.generation_id=generation AND p.state='verified'
        AND (before_position IS NULL OR p.position<before_position) ORDER BY p.position DESC LIMIT wanted
    ) selected;
    entries:=entries||data_entries;
  END IF;
  IF jsonb_array_length(entries)>row_limit THEN
    SELECT jsonb_agg(entry ORDER BY ordinal) INTO entries FROM jsonb_array_elements(entries) WITH ORDINALITY AS selected(entry,ordinal) WHERE ordinal<=row_limit;
    last_entry:=entries->(row_limit-1);
    next_cursor:=CASE WHEN last_entry->>'kind'='data' THEN jsonb_build_object('kind','data','position',last_entry->'position')
      ELSE jsonb_build_object('kind','image','objectId',last_entry->'objectId') END;
  END IF;
  RETURN jsonb_build_object('entries',entries,'next',next_cursor);
END $function$;

CREATE FUNCTION public.fn_backup_download_metadata(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text:=request->>'operation'; keys text[]; lease jsonb; final_lease jsonb; result jsonb; payload jsonb;
  target_download uuid; generation uuid; budget uuid; cursor_value jsonb; deadline timestamptz;
BEGIN
  keys:=CASE operation WHEN 'context' THEN ARRAY['operation','downloadId','generationId']
    WHEN 'page' THEN ARRAY['operation','downloadId','generationId','cursor','limit'] ELSE NULL END;
  IF keys IS NULL OR NOT eb_private.fn_json_object_shape(request,keys)
    OR NOT eb_private.fn_json_uuid_valid(request->'downloadId') OR NOT eb_private.fn_json_uuid_valid(request->'generationId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF operation='page' THEN
    IF NOT eb_private.fn_json_integer_valid(request->'limit',1,256) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    cursor_value:=request->'cursor';
    IF cursor_value IS DISTINCT FROM 'null'::jsonb THEN
      IF cursor_value->>'kind'='image' THEN
        IF NOT eb_private.fn_json_object_shape(cursor_value,ARRAY['kind','objectId']) OR NOT eb_private.fn_json_uuid_valid(cursor_value->'objectId') THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      ELSIF cursor_value->>'kind'='data' THEN
        IF NOT eb_private.fn_json_object_shape(cursor_value,ARRAY['kind','position']) OR NOT eb_private.fn_json_integer_valid(cursor_value->'position',1,9007199254740991) THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    END IF;
  END IF;
  target_download:=(request->>'downloadId')::uuid;
  lease:=public.fn_backup_download(jsonb_build_object('operation','inspect','downloadId',target_download));
  IF lease->>'state'<>'download-ready' THEN RETURN lease;END IF;
  generation:=(lease->>'generationId')::uuid;budget:=(lease->>'budgetId')::uuid;deadline:=(lease->>'expiresAt')::timestamptz;
  IF generation IS DISTINCT FROM (request->>'generationId')::uuid THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF operation='context' THEN
    payload:=eb_private.fn_backup_export_context(generation);
    IF payload IS NULL THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
    result:=jsonb_build_object('state','export-context','downloadId',target_download,'manifest',payload);
  ELSE
    payload:=eb_private.fn_backup_export_page(generation,budget,cursor_value,(request->>'limit')::numeric::integer);
    result:=jsonb_build_object('state','export-page','downloadId',target_download,'generationId',generation,'cursor',cursor_value)||payload;
  END IF;
  final_lease:=public.fn_backup_download(jsonb_build_object('operation','inspect','downloadId',target_download));
  IF final_lease->>'state'<>'download-ready' THEN RETURN final_lease;END IF;
  IF deadline<=clock_timestamp() THEN RETURN jsonb_build_object('state','download-ended','downloadId',target_download,'requestId',lease->'requestId');END IF;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_export_context(uuid),eb_private.fn_backup_export_page(uuid,uuid,jsonb,integer),public.fn_backup_download_metadata(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_download_metadata(jsonb) TO authenticated;
