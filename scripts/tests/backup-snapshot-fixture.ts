import { budget, id } from "./mutation-fixture.js";
export const job = id(80),
  token = id(81),
  image = id(82),
  account = id(83);
export const encryptedIdentity = Buffer.concat([
  Buffer.from(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`,
  ),
  Buffer.alloc(107, 7),
]).toString("base64");
const key = `INSERT INTO eb_private.budget_recovery_keys(budget_id,key_id,format,recipient,encrypted_identity)
  VALUES('${budget}','${id(84)}','essential-budget-recovery-key-v1','age1${"q".repeat(58)}','${encryptedIdentity}');`;
export const seed = `${key}
  INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
    VALUES('${job}','${id(1)}','budget','${budget}','backup.generate','synthetic-snapshot',0,'running',1,1,'${token}',clock_timestamp(),clock_timestamp()+interval '1 minute');
  INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${job}',1,1);`;
export const capture = (target = job, lease = token, fence = 1) =>
  `eb_private.fn_backup_snapshot_capture('${target}','${lease}',${fence})`;
export const remember = `SELECT set_config('synthetic.snapshot',${capture()}::text,true);`;
export const generation = `(current_setting('synthetic.snapshot')::jsonb->>'generationId')::uuid`;
export const counts = `SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_snapshots),
  (SELECT count(*) FROM eb_private.backup_snapshot_rows),(SELECT count(*) FROM public.backup_generations),
  (SELECT count(*) FROM public.object_pins));`;
export const refuse = (statement: string, code: string, message: string) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact snapshot refusal'; END $assert$;`;
export const imageSeed = `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
  VALUES('${image}','${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,clock_timestamp());`;
export const accountSeed = `INSERT INTO public.accounts(id,budget_id,name,balance,type,last_modified_by,created_at)
  VALUES('${account}','${budget}','Synthetic exact',9007199254740991,'checking','${id(4)}','2026-01-02T03:04:05.123456Z');`;

export const completeSnapshotData = `DO $drain$ DECLARE cursor_value jsonb:=jsonb_build_object('row',1,'byte',0); p jsonb; d jsonb; result jsonb;
BEGIN LOOP
  p:=eb_private.fn_backup_snapshot_read('${job}','${token}',1,(cursor_value->>'row')::bigint,(cursor_value->>'byte')::bigint,4194304);
  IF p->>'state'<>'snapshot-part' THEN RAISE EXCEPTION 'Synthetic source read failed'; END IF;
  d:=jsonb_build_object('id',public.fn_uuid_v7(),'generationId',p->'generationId','entity',p->'entity','offset',p->'offset',
    'rows',p->'rows','start',cursor_value,'next',p->'next','plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256',
    'ciphertextBytes',184+(p->>'byteCount')::bigint+16*(((p->>'byteCount')::bigint+65535)/65536),'ciphertextSha256',repeat('a',64));
  result:=eb_private.fn_backup_upload_reserve('${job}','${token}',1,d);
  IF result->>'state'<>'upload-reserved' THEN RAISE EXCEPTION 'Synthetic source reserve failed'; END IF;
  result:=eb_private.fn_backup_upload_verify('${job}','${token}',1,(d->>'id')::uuid,(d->>'ciphertextBytes')::bigint,d->>'ciphertextSha256');
  IF result->>'state'<>'upload-verified' THEN RAISE EXCEPTION 'Synthetic source verify failed'; END IF;
  EXIT WHEN p->'next'='null'::jsonb;cursor_value:=p->'next';
END LOOP;END $drain$;`;

export const completeSnapshotCatalogs = `DO $catalogs$ DECLARE part jsonb; bytes bigint; result jsonb;
BEGIN FOR i IN 1..5 LOOP
  part:=eb_private.fn_backup_catalog_prepare('${job}','${token}',1);
  IF part->>'state'='catalog-complete' THEN RETURN;END IF;
  IF part->>'state'<>'catalog-prepared' THEN RAISE EXCEPTION 'Expected catalog work';END IF;
  bytes:=184+(part->>'plaintextBytes')::bigint+16*(((part->>'plaintextBytes')::bigint+65535)/65536);
  result:=eb_private.fn_backup_catalog_reserve('${job}','${token}',1,(part->>'id')::uuid,bytes,repeat('b',64));
  result:=eb_private.fn_backup_catalog_verify('${job}','${token}',1,(part->>'id')::uuid,bytes,repeat('b',64));
  IF result->>'state'<>'catalog-verified' THEN RAISE EXCEPTION 'Expected catalog verification';END IF;
END LOOP;RAISE EXCEPTION 'Catalog work exceeded test bound';END $catalogs$;`;
