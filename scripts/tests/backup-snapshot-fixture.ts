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
