-- Durable metadata work units. Public job registration and publication remain separate gates.
CREATE TABLE eb_private.backup_catalog_progress (
  generation_id uuid PRIMARY KEY REFERENCES eb_private.backup_snapshots(generation_id) ON DELETE CASCADE,
  page_count public.positive_integer NOT NULL,
  next_position public.nonnegative_integer,
  next_link jsonb,
  CHECK (next_position IS NULL OR next_position<=page_count),
  CHECK ((next_link IS NULL)=(next_position IS NOT NULL AND next_position=page_count)),
  CHECK (next_link IS NULL OR jsonb_typeof(next_link)='object')
);
CREATE TABLE eb_private.backup_catalog_objects (
  id uuid PRIMARY KEY,
  generation_id uuid NOT NULL REFERENCES eb_private.backup_catalog_progress(generation_id) ON DELETE CASCADE,
  position public.nonnegative_integer NOT NULL,
  state text NOT NULL DEFAULT 'prepared' CHECK(state IN ('prepared','reserved','verified','abandoned')),
  plaintext text,
  plaintext_bytes public.positive_integer NOT NULL CHECK(plaintext_bytes<=262144),
  plaintext_sha256 text NOT NULL CHECK(plaintext_sha256 ~ '^[a-f0-9]{64}$'),
  ciphertext_bytes bigint CHECK(ciphertext_bytes BETWEEN 201 AND 4195512),
  ciphertext_sha256 text CHECK(ciphertext_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
  verified_at timestamptz,
  CHECK ((plaintext IS NOT NULL)=(state IN ('prepared','reserved'))),
  CHECK (plaintext IS NULL OR octet_length(plaintext)=plaintext_bytes),
  CHECK ((ciphertext_bytes IS NULL)=(ciphertext_sha256 IS NULL)),
  CHECK (state NOT IN ('reserved','verified') OR ciphertext_bytes IS NOT NULL),
  CHECK (state<>'prepared' OR ciphertext_bytes IS NULL),
  CHECK ((state='verified')=(verified_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_backup_catalog_objects_position ON eb_private.backup_catalog_objects(generation_id,position) WHERE state<>'abandoned';
CREATE UNIQUE INDEX idx_backup_catalog_objects_pending ON eb_private.backup_catalog_objects(generation_id) WHERE state IN ('prepared','reserved');
CREATE INDEX idx_backup_snapshot_rows_entity_ordinal ON eb_private.backup_snapshot_rows(generation_id,entity,ordinal);
ALTER TABLE eb_private.backup_catalog_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE eb_private.backup_catalog_objects ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION eb_private.fn_backup_catalog_reply(object_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('state','catalog-'||o.state,'id',o.id,'generationId',o.generation_id,
    'position',o.position,'recipient',s.recovery_material->>'recipient','plaintextBytes',o.plaintext_bytes,
    'plaintextSha256',o.plaintext_sha256,'ciphertextBytes',o.ciphertext_bytes,'ciphertextSha256',o.ciphertext_sha256,
    'bytes',CASE WHEN o.state='prepared' THEN replace(encode(convert_to(o.plaintext,'UTF8'),'base64'),E'\n','') ELSE NULL END)
  FROM eb_private.backup_catalog_objects o JOIN eb_private.backup_snapshots s ON s.generation_id=o.generation_id WHERE o.id=object_id
$function$;

CREATE FUNCTION eb_private.fn_backup_catalog_prepare(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; upload eb_private.backup_upload_progress%ROWTYPE;
  progress eb_private.backup_catalog_progress%ROWTYPE; pending uuid; object_id uuid; body jsonb; payload text; result jsonb;
  total_entries bigint; page_count_value bigint; first_entry bigint; first_image_ordinal bigint; entries jsonb; counts jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=(authority->>'generationId')::uuid;
  SELECT * INTO upload FROM eb_private.backup_upload_progress WHERE generation_id=snapshot.generation_id FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND OR upload.cursor_row IS NOT NULL OR upload.completed_rows<>snapshot.row_count
    OR upload.completed_bytes<>snapshot.byte_count OR upload.part_count<1
    OR EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE generation_id=snapshot.generation_id AND state='reserved') THEN
    RETURN jsonb_build_object('state','data-required'); END IF;
  total_entries:=upload.part_count+snapshot.image_count;
  IF total_entries>9007199254740991 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  page_count_value:=(total_entries+255)/256;
  BEGIN
    INSERT INTO eb_private.backup_catalog_progress(generation_id,page_count,next_position)
      VALUES(snapshot.generation_id,page_count_value,page_count_value) ON CONFLICT DO NOTHING;
    SELECT * INTO progress FROM eb_private.backup_catalog_progress WHERE generation_id=snapshot.generation_id FOR UPDATE;
    IF progress.page_count<>page_count_value THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
    IF progress.next_position IS NULL THEN
      result:=jsonb_build_object('state','catalog-complete','generationId',snapshot.generation_id,'root',progress.next_link);
    ELSE
      SELECT id INTO pending FROM eb_private.backup_catalog_objects WHERE generation_id=snapshot.generation_id AND state IN ('prepared','reserved');
      IF FOUND THEN result:=eb_private.fn_backup_catalog_reply(pending);
      ELSE
        object_id:=public.fn_uuid_v7();
        IF EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE id=object_id)
          OR EXISTS(SELECT 1 FROM public.file_objects WHERE id=object_id) THEN
          RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
        IF progress.next_position=0 THEN
          SELECT jsonb_object_agg(kind,COALESCE(found.rows,0)) INTO counts FROM unnest(ARRAY[
            'budget','budget-guard','account','category','flow','schedule','occurrence-change','history','schedule-position','transaction',
            'source-identity','bank-connection','bank-account','import-batch','bank-transaction','bank-sync-checkpoint','product-record',
            'product-pairing','product-name','package-read','receipt-batch','receipt','receipt-image','receipt-line','receipt-posting',
            'receipt-posting-line','receipt-match-dismissal','merchant-alias','product-mapping','receipt-sync-rule','receipt-sync-proposal',
            'shopping-list','shopping-item','recipe','recipe-ingredient','recipe-image','file-object','attribution','access-history'
          ]) kind LEFT JOIN (SELECT entity,count(*) AS rows FROM eb_private.backup_snapshot_rows
            WHERE generation_id=snapshot.generation_id GROUP BY entity) found ON found.entity=kind;
          body:=jsonb_build_object('format','essential-budget-hosted-v1','contentVersion',1,'scope','budget',
            'generationId',snapshot.generation_id,'sourceId',snapshot.budget_id,'sourceRevision',snapshot.source_revision,
            'capturedAt',to_char(snapshot.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'currencyLocked',snapshot.currency_locked,'key',jsonb_build_object('keyId',snapshot.recovery_material->'keyId',
              'recipient',snapshot.recovery_material->'recipient','identitySha256',snapshot.recovery_material->'identitySha256'),
            'firstPage',progress.next_link,'pageCount',progress.page_count,'dataPartCount',upload.part_count,'imageCount',snapshot.image_count,
            'rowCount',snapshot.row_count,'byteCount',snapshot.byte_count,'contents',counts);
        ELSE
          first_entry:=(progress.next_position-1)*256+1;
          SELECT min(ordinal) INTO first_image_ordinal FROM eb_private.backup_snapshot_rows
            WHERE generation_id=snapshot.generation_id AND entity='file-object';
          SELECT jsonb_agg(entry ORDER BY ordinal) INTO entries FROM (
            SELECT p.position AS ordinal,jsonb_build_object('kind','data','id',p.id,'entity',p.descriptor->'entity',
              'offset',p.descriptor->'offset','rows',p.descriptor->'rows','plaintextBytes',p.descriptor->'plaintextBytes',
              'plaintextSha256',p.descriptor->'plaintextSha256','ciphertextBytes',p.descriptor->'ciphertextBytes',
              'ciphertextSha256',p.descriptor->'ciphertextSha256') AS entry
            FROM eb_private.backup_upload_parts p WHERE p.generation_id=snapshot.generation_id AND p.state='verified'
              AND p.position BETWEEN first_entry AND first_entry+255
            UNION ALL
            SELECT upload.part_count+r.ordinal-first_image_ordinal+1,jsonb_build_object('kind','image-reference',
              'objectId',r.payload::jsonb->'id','metadata',jsonb_build_object('mimeType',r.payload::jsonb->'mime_type',
                'byteSize',(r.payload::jsonb->>'byte_size')::bigint,'sha256',r.payload::jsonb->'sha256',
                'width',r.payload::jsonb->'width','height',r.payload::jsonb->'height'))
            FROM eb_private.backup_snapshot_rows r WHERE r.generation_id=snapshot.generation_id AND r.entity='file-object'
              AND r.ordinal BETWEEN first_image_ordinal+greatest(0,first_entry-upload.part_count-1)
                AND first_image_ordinal+first_entry+254-upload.part_count
          ) ordered_entries;
          IF jsonb_array_length(entries) IS DISTINCT FROM least(256,total_entries-first_entry+1) THEN
            RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
          body:=jsonb_build_object('format','essential-budget-hosted-page-v1','generationId',snapshot.generation_id,
            'id',object_id,'position',progress.next_position,'nextPage',progress.next_link,'entries',entries);
        END IF;
        payload:=body::text;
        IF octet_length(payload) NOT BETWEEN 1 AND 262144 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        INSERT INTO eb_private.backup_catalog_objects(id,generation_id,position,plaintext,plaintext_bytes,plaintext_sha256)
          VALUES(object_id,snapshot.generation_id,progress.next_position,payload,octet_length(payload),
            encode(sha256(convert_to(payload,'UTF8')),'hex'));
        result:=eb_private.fn_backup_catalog_reply(object_id);
      END IF;
    END IF;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_catalog_reserve(target_job uuid,token uuid,fence_value bigint,object_id uuid,cipher_bytes bigint,cipher_sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; part eb_private.backup_catalog_objects%ROWTYPE; result jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO part FROM eb_private.backup_catalog_objects WHERE id=object_id AND generation_id=(authority->>'generationId')::uuid FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','catalog-missing'); END IF;
  IF cipher_bytes IS DISTINCT FROM 184+part.plaintext_bytes+16*((part.plaintext_bytes+65535)/65536)
    OR cipher_sha256 IS NULL OR cipher_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF part.state IN ('reserved','verified') AND (part.ciphertext_bytes IS DISTINCT FROM cipher_bytes OR part.ciphertext_sha256 IS DISTINCT FROM cipher_sha256) THEN
    RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
  BEGIN
    IF part.state='prepared' THEN
      UPDATE eb_private.backup_catalog_objects SET state='reserved',ciphertext_bytes=cipher_bytes,ciphertext_sha256=cipher_sha256 WHERE id=part.id;
    END IF;
    result:=eb_private.fn_backup_catalog_reply(part.id);
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_catalog_verify(target_job uuid,token uuid,fence_value bigint,object_id uuid,actual_bytes bigint,actual_sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; part eb_private.backup_catalog_objects%ROWTYPE; progress eb_private.backup_catalog_progress%ROWTYPE; result jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO part FROM eb_private.backup_catalog_objects WHERE id=object_id AND generation_id=(authority->>'generationId')::uuid FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','catalog-missing'); END IF;
  IF part.state IN ('reserved','verified') AND (actual_bytes IS DISTINCT FROM part.ciphertext_bytes OR actual_sha256 IS DISTINCT FROM part.ciphertext_sha256) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF part.state<>'reserved' THEN
    result:=eb_private.fn_backup_catalog_reply(part.id);
  ELSE
    SELECT * INTO progress FROM eb_private.backup_catalog_progress WHERE generation_id=part.generation_id FOR UPDATE;
    IF progress.next_position IS DISTINCT FROM part.position THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
  END IF;
  BEGIN
    IF part.state='reserved' THEN
      UPDATE eb_private.backup_catalog_objects SET state='verified',plaintext=NULL,verified_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=part.id;
      UPDATE eb_private.backup_catalog_progress SET next_position=CASE WHEN part.position=0 THEN NULL ELSE part.position-1 END,
        next_link=jsonb_build_object('id',part.id,'ciphertextBytes',part.ciphertext_bytes,'ciphertextSha256',part.ciphertext_sha256)
        WHERE generation_id=part.generation_id;
      result:=eb_private.fn_backup_catalog_reply(part.id);
    END IF;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_catalog_abandon(target_job uuid,token uuid,fence_value bigint,object_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; part eb_private.backup_catalog_objects%ROWTYPE; result jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO part FROM eb_private.backup_catalog_objects WHERE id=object_id AND generation_id=(authority->>'generationId')::uuid FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','catalog-missing'); END IF;
  BEGIN
    IF part.state IN ('prepared','reserved') THEN
      UPDATE eb_private.backup_catalog_objects SET state='abandoned',plaintext=NULL WHERE id=part.id;
    END IF;
    result:=eb_private.fn_backup_catalog_reply(part.id);
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;
REVOKE ALL ON TABLE eb_private.backup_catalog_progress,eb_private.backup_catalog_objects FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_catalog_reply(uuid),eb_private.fn_backup_catalog_prepare(uuid,uuid,bigint),
  eb_private.fn_backup_catalog_reserve(uuid,uuid,bigint,uuid,bigint,text),eb_private.fn_backup_catalog_verify(uuid,uuid,bigint,uuid,bigint,text),
  eb_private.fn_backup_catalog_abandon(uuid,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
