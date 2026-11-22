import { budget, id } from "./mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";
export const financial =
  seed +
  schedules +
  dependencies +
  relations +
  `
 INSERT INTO public.shopping_lists(budget_id,name) VALUES('${budget}','Synthetic shopping');
 INSERT INTO public.recipes(budget_id,title) VALUES('${budget}','Synthetic recipe');
 INSERT INTO public.bank_connections(budget_id,owner_user_id) VALUES('${budget}','${id(1)}');`;
// Resource fixtures are catalog metadata only; this read does not claim byte recovery.
export const resourceSeed = `
 INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) VALUES
 ('${id(400)}','${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,CURRENT_TIMESTAMP),
 ('${id(401)}','${budget}','image','confirmed','image/png',repeat('b',64),100,5,5,CURRENT_TIMESTAMP),
 ('${id(402)}','${budget}','archive-part','confirmed','application/octet-stream',repeat('c',64),100,NULL,NULL,CURRENT_TIMESTAMP),
 ('${id(403)}','${budget}','image','pending','image/png',repeat('d',64),100,5,5,NULL);
 INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,format_version,schema_checksum,key_fingerprint)
 VALUES('${id(410)}','${id(4)}','${budget}','budget','logical',1,repeat('a',64),repeat('b',64));
 INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,state,format_version,schema_checksum,key_fingerprint,manifest_object_id,manifest_sha256,verified_at,published_at)
 VALUES('${id(411)}','${id(4)}','${budget}','budget','logical','published',1,repeat('a',64),repeat('b',64),'${id(402)}',repeat('c',64),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
 INSERT INTO public.object_pins(object_id,kind,generation_id) VALUES('${id(400)}','backup','${id(411)}');
 INSERT INTO public.object_pins(object_id,kind,download_id,created_at,expires_at) VALUES
 ('${id(400)}','download','${id(420)}',CURRENT_TIMESTAMP-interval '1 day',CURRENT_TIMESTAMP+interval '1 day'),
 ('${id(401)}','download','${id(421)}',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP-interval '1 day');
 INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,finished_at)
 VALUES
 ('${id(430)}','${id(1)}','budget','${budget}','search.reindex','synthetic-queued',0,'queued',NULL),
 ('${id(431)}','${id(1)}','budget','${budget}','backup.generate','synthetic-uncertain',0,'uncertain',NULL),
 ('${id(432)}','${id(1)}','budget','${budget}','search.reindex','synthetic-finished',0,'succeeded',CURRENT_TIMESTAMP),
 ('${id(433)}','${id(1)}','budget','${budget}','search.reindex','synthetic-retry',0,'retry-wait',NULL);
 INSERT INTO public.job_schedules(actor_id,scope_kind,scope_id,job_kind,key,cadence,interval_seconds,timezone,next_run_at,enabled)
 VALUES('${id(1)}','budget','${budget}','backup.generate','synthetic-enabled','interval',3600,'UTC',CURRENT_TIMESTAMP,true),
 ('${id(1)}','budget','${budget}','backup.generate','synthetic-disabled','interval',3600,'UTC',CURRENT_TIMESTAMP,false);`;
export const affected = {
  accounts: 4,
  categories: 2,
  flows: 6,
  schedules: 6,
  occurrenceChanges: 3,
  history: 2,
  transactions: 2,
  receipts: 1,
  shoppingLists: 1,
  recipes: 1,
  bankConnections: 1,
  bankTransactions: 1,
};
export const resourceCounts = {
  files: 4,
  pinnedImages: 1,
  backupGenerations: 2,
  publishedBackups: 1,
  activeJobs: 2,
  uncertainJobs: 1,
  enabledJobSchedules: 1,
};
