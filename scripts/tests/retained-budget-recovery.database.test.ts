import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget, claims } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  image,
  imageSeed,
  completeSnapshotData,
  completeSnapshotCatalogs,
  refuse,
} from "./backup-snapshot-fixture.js";
import {
  retainedBudgetsPageSchema,
  matchesRetainedBudgetsPage,
} from "../../packages/core/src/retained-budgets.js";
import { requireBackupDownloadLease } from "../../packages/core/src/backup-download-lease.js";
const query = { limit: 2, cursor: null };
const record = `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}';${claims()}RESET ROLE;SELECT eb_private.fn_record_budget_disposal('${budget}');`;
const dispose = record + `DELETE FROM public.budgets WHERE id='${budget}';`;
const protectedState = `jsonb_build_object(
 'headers',(SELECT jsonb_agg(to_jsonb(s) ORDER BY generation_id) FROM eb_private.backup_snapshots s),
 'generations',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.backup_generations g),
 'files',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f),
 'pins',(SELECT jsonb_agg(to_jsonb(p) ORDER BY object_id) FROM public.object_pins p WHERE kind='backup'),
 'current',(SELECT jsonb_agg(to_jsonb(c) ORDER BY scope,scope_id) FROM public.backup_current c),
 'publication',(SELECT jsonb_agg(to_jsonb(p) ORDER BY generation_id) FROM eb_private.backup_publications p))`;
describe("retained budget recovery identity, discovery and held access", () => {
  let database: DisposableDatabase;
  let generation: string;
  let root: string;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const value = async (body: string): Promise<unknown> =>
    JSON.parse((await sql(body)).split("\n").at(-1) ?? "");
  const begin = (requestId = id(90)) => ({
    operation: "begin",
    requestId,
    budgetId: budget,
    generationId: generation,
  });
  const hold = () =>
    `${claims()}SELECT set_config('synthetic.hold',public.fn_backup_download(${json(begin())})::text,true);RESET ROLE;`;
  const downloadId =
    "(current_setting('synthetic.hold')::jsonb->>'downloadId')::uuid";
  const inspect = `public.fn_backup_download(jsonb_build_object('operation','inspect','downloadId',${downloadId}))`;
  const allowed = () =>
    `public.fn_backup_object_read_allowed('${generation}/${root}.age')`;
  const imageAllowed = () =>
    `public.fn_backup_image_read_allowed(${json({ operation: "image", generationId: generation, objectId: image, metadata: { mimeType: "image/png", sha256: "a".repeat(64), byteSize: 100, width: 5, height: 5 } })})`;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(
      fixture +
        seed +
        imageSeed +
        `UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '5 minutes';
  SELECT public.fn_backup_worker(${json({ operation: "capture", jobId: job, claimToken: token, claimFence: 1 })});
  ${completeSnapshotData}${completeSnapshotCatalogs}
  DO $images$ DECLARE work jsonb;BEGIN LOOP
    work:=eb_private.fn_backup_image_prepare('${job}','${token}',1);
    EXIT WHEN work->>'state'='images-complete';
    IF work->>'state'<>'image-ready' THEN RAISE EXCEPTION 'Expected synthetic image work';END IF;
    PERFORM eb_private.fn_backup_image_verify('${job}','${token}',1,(work->>'position')::bigint,(work->>'objectId')::uuid,work->'metadata');
  END LOOP;PERFORM eb_private.fn_backup_publish('${job}','${token}',1);END $images$;
  UPDATE public.backup_generations SET owner_user_id='${id(4)}';`,
    );
    generation = String(
      await value(
        "SELECT to_jsonb(generation_id) FROM eb_private.backup_snapshots;",
      ),
    );
    root = String(
      await value(
        "SELECT to_jsonb(manifest_object_id) FROM public.backup_generations;",
      ),
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("preserves generation contents, images, pins and encrypted identities after the live parent disappears", async () => {
    const result =
      await value(`BEGIN;SELECT set_config('synthetic.before',(${protectedState})::text,true);${hold()}${dispose}
  SELECT jsonb_build_object('preserved',current_setting('synthetic.before')::jsonb=${protectedState},
  'liveKeyRemoved',NOT EXISTS(SELECT 1 FROM eb_private.budget_recovery_keys WHERE budget_id='${budget}'),
  'retainedOwner',(SELECT owner_user_id FROM eb_private.budget_disposals WHERE budget_id='${budget}'));
  ROLLBACK;`);
    expect(result).toEqual({
      preserved: true,
      liveKeyRemoved: true,
      retainedOwner: id(1),
    });
  });
  it("lets the deleting owner inspect and exactly replay a held download and authorize its captured bytes/images", async () => {
    const result = await value(`BEGIN;${hold()}${dispose}${claims()}
  SELECT jsonb_build_object('before',current_setting('synthetic.hold')::jsonb,'after',${inspect},
    'replay',public.fn_backup_download(${json(begin())}),'object',${allowed()},'image',${imageAllowed()});ROLLBACK;`);
    expect(result).toMatchObject({ object: true, image: true });
    if (
      typeof result !== "object" ||
      result === null ||
      !("before" in result) ||
      !("after" in result) ||
      !("replay" in result)
    )
      throw new Error("Expected held result");
    expect(result.after).toEqual(result.before);
    expect(result.replay).toEqual(result.before);
    expect(requireBackupDownloadLease(begin(), result.after).state).toBe(
      "download-ready",
    );
  });
  it("opens a new hold after deletion and still enforces expiry, release and exact request identity", async () => {
    const result = await value(`BEGIN;${dispose}${hold()}${claims()}
  ${refuse(`PERFORM public.fn_backup_download(${json({ ...begin(), generationId: id(999) })})`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
  SELECT jsonb_build_object('held',${inspect},'object',${allowed()});ROLLBACK;`);
    expect(result).toMatchObject({
      held: {
        state: "download-ready",
        generationId: generation,
        budgetId: budget,
      },
      object: true,
    });
    const released = await value(`BEGIN;${dispose}${hold()}${claims()}
  SELECT public.fn_backup_download(jsonb_build_object('operation','release','downloadId',${downloadId}));
  SELECT jsonb_build_object('object',${allowed()},'image',${imageAllowed()},'inspect',${inspect});ROLLBACK;`);
    expect(released).toMatchObject({
      object: false,
      image: false,
      inspect: { state: "download-ended" },
    });
    const expired = await value(`BEGIN;${dispose}${hold()}
  UPDATE eb_private.backup_downloads SET created_at=CURRENT_TIMESTAMP-interval '3 minutes',expires_at=CURRENT_TIMESTAMP-interval '1 minute';
  ${claims()}SELECT jsonb_build_object('object',${allowed()},'inspect',${inspect});ROLLBACK;`);
    expect(expired).toMatchObject({
      object: false,
      inspect: { state: "download-ended" },
    });
  });
  it("keeps existing export metadata and snapshot recovery material available after deletion", async () => {
    const result = await value(`BEGIN;${hold()}${claims()}
  SELECT set_config('synthetic.context',public.fn_backup_download_metadata(jsonb_build_object('operation','context','downloadId',${downloadId},'generationId','${generation}'))::text,true);
  RESET ROLE;${dispose}${claims()}
  SELECT to_jsonb(current_setting('synthetic.context')::jsonb=public.fn_backup_download_metadata(jsonb_build_object('operation','context','downloadId',${downloadId},'generationId','${generation}')));ROLLBACK;`);
    expect(result).toBe(true);
  });
  it.each([2, 4, 5, 6])(
    "does not grant former member, creator or administrator %s recovery authority",
    async (actor) => {
      await sql(`BEGIN;${dispose}${claims(actor)}
  ${refuse(`PERFORM public.fn_backup_read(${json({ generationId: generation })})`, "42501", "EB_DENIED")}
  ${refuse(`PERFORM public.fn_backup_download(${json(begin())})`, "42501", "EB_DENIED")}
  ROLLBACK;`);
      expect(
        await value(
          `BEGIN;${hold()}${dispose}${claims(actor)}SELECT jsonb_build_object('object',${allowed()},'image',${imageAllowed()},'page',public.fn_retained_budgets_read(${json(query)}));ROLLBACK;`,
        ),
      ).toEqual({
        object: false,
        image: false,
        page: { budgets: [], nextCursor: null },
      });
    },
  );
  it("lists and reads the retained generation and job through current deleting-owner authority", async () => {
    const result = await value(`BEGIN;${dispose}${claims()}
      SELECT jsonb_build_object('read',public.fn_backup_read(${json({ generationId: generation })}),
       'list',public.fn_backup_list(${json({ budgetId: budget, limit: 2, cursor: null })}),
       'jobs',public.fn_backup_jobs(${json({ budgetId: budget, limit: 2, cursor: null })}));ROLLBACK;`);
    expect(result).toMatchObject({
      read: {
        id: generation,
        scope: { kind: "budget", budgetId: budget },
        state: "published",
      },
      list: {
        budgetId: budget,
        currentGenerationId: generation,
        generations: [{ id: generation }],
        nextCursor: null,
      },
      jobs: {
        budgetId: budget,
        jobs: [{ job: { id: job }, generationId: generation }],
        nextCursor: null,
      },
    });
  });
  it("revokes a former creator's own existing hold while allowing its release", async () => {
    const oldHold = `${claims(4)}SELECT set_config('synthetic.hold',public.fn_backup_download(${json(begin(id(94)))})::text,true);RESET ROLE;`;
    const result = await value(`BEGIN;${oldHold}${dispose}${claims(4)}
      ${refuse(`PERFORM ${inspect}`, "42501", "EB_DENIED")}
      SELECT jsonb_build_object('object',${allowed()},'image',${imageAllowed()},
       'release',public.fn_backup_download(jsonb_build_object('operation','release','downloadId',${downloadId})));ROLLBACK;`);
    expect(result).toMatchObject({
      object: false,
      image: false,
      release: { state: "download-ended" },
    });
  });
  it("requires current membership and live session after disposal", async () => {
    for (const [setup, error] of [
      [
        `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
        "EB_MEMBERSHIP_REQUIRED",
      ],
      [
        `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
        "EB_UNAUTHENTICATED",
      ],
      [
        `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+interval '1 day' WHERE id='${id(1)}';`,
        "EB_UNAUTHENTICATED",
      ],
    ]) {
      expect(
        await value(`BEGIN;${hold()}${dispose}${setup}${claims()}
    SELECT jsonb_build_object('object',${allowed()},'image',${imageAllowed()});ROLLBACK;`),
      ).toEqual({ object: false, image: false });
      await sql(`BEGIN;${dispose}${setup}${claims()}
    ${refuse(`PERFORM public.fn_backup_read(${json({ generationId: generation })})`, "42501", error!)}
    ${refuse(`PERFORM public.fn_retained_budgets_read(${json(query)})`, "42501", error!)}ROLLBACK;`);
    }
  });
  it("requires live ownership for new backups and refuses retained fallback while a live parent exists", async () => {
    await sql(`BEGIN;${dispose}${claims()}
   ${refuse(`PERFORM public.fn_backup_create(${json({ requestId: id(95), scope: { kind: "budget", budgetId: budget }, kind: "logical" })})`, "42501", "EB_DENIED")}ROLLBACK;`);
    await sql(`BEGIN;${record}INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(4)}','owner');UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';
   ${claims()}${refuse(`PERFORM public.fn_backup_read(${json({ generationId: generation })})`, "42501", "EB_DENIED")}ROLLBACK;`);
    expect(
      await value(
        `BEGIN;${record}${claims()}SELECT public.fn_retained_budgets_read(${json(query)});ROLLBACK;`,
      ),
    ).toEqual({ budgets: [], nextCursor: null });
  });
  it("creates the private identity only for a current sole owner and rolls it back with its transaction", async () => {
    await sql(
      `BEGIN;${claims()}RESET ROLE;${refuse(`PERFORM eb_private.fn_record_budget_disposal('${budget}')`, "23514", "EB_BUDGET_HAS_COOWNERS")}ROLLBACK;`,
    );
    for (const actor of [2, 5, 6])
      await sql(
        `BEGIN;${claims(actor)}RESET ROLE;${refuse(`PERFORM eb_private.fn_record_budget_disposal('${budget}')`, "42501", "EB_DENIED")}ROLLBACK;`,
      );
    await sql(`BEGIN;${dispose}ROLLBACK;`);
    expect(
      await value(
        "SELECT to_jsonb(count(*)) FROM eb_private.budget_disposals;",
      ),
    ).toBe(0);
  });
  it("discovers retained publications with an exact bounded cursor and no actor identifiers", async () => {
    const setup = `${dispose}UPDATE eb_private.budget_disposals SET deleted_at='2026-11-13T12:00:00.000Z';
  ${[21, 22, 23, 24, 25, 26].map((n) => `INSERT INTO eb_private.budget_disposals(budget_id,owner_user_id,name,currency,version,deleted_at) VALUES('${id(n)}','${id(n === 23 ? 2 : 1)}','Synthetic retained ${n}','JPY',1,'2026-11-13T12:00:00.000Z');`).join("")}
  INSERT INTO public.budgets(id,name,currency) VALUES('${id(26)}','Synthetic live','JPY');
  ${[21, 22, 23, 25, 26]
    .map(
      (
        n,
      ) => `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at) VALUES('${id(n + 600)}','${id(n)}','archive-part','confirmed','application/octet-stream',repeat('b',64),100,CURRENT_TIMESTAMP);
  INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,state,format_version,schema_checksum,key_fingerprint,manifest_object_id,manifest_sha256,verified_at,published_at)
  VALUES('${id(n + 700)}','${id(1)}','${id(n)}','budget','logical','${n === 25 ? "verified" : "published"}',1,repeat('a',64),repeat('b',64),'${id(n + 600)}',repeat('b',64),CURRENT_TIMESTAMP,${n === 25 ? "NULL" : "CURRENT_TIMESTAMP"});`,
    )
    .join("")}`;
    const first = retainedBudgetsPageSchema.parse(
      await value(
        `BEGIN;${setup}${claims()}SELECT public.fn_retained_budgets_read(${json(query)});ROLLBACK;`,
      ),
    );
    expect(matchesRetainedBudgetsPage(query, first)).toBe(true);
    expect(first.budgets.map((b) => b.budgetId)).toEqual([id(22), id(21)]);
    expect(first.nextCursor).toEqual({
      budgetId: id(21),
      deletedAt: "2026-11-13T12:00:00.000Z",
    });
    const nextRequest = { ...query, cursor: first.nextCursor };
    const next = retainedBudgetsPageSchema.parse(
      await value(
        `BEGIN;${setup}${claims()}SELECT public.fn_retained_budgets_read(${json(nextRequest)});ROLLBACK;`,
      ),
    );
    expect(matchesRetainedBudgetsPage(nextRequest, next)).toBe(true);
    expect(next.budgets).toEqual([
      {
        budgetId: budget,
        name: "Synthetic original",
        currency: "JPY",
        deletedAt: "2026-11-13T12:00:00.000Z",
        publishedBackups: 1,
      },
    ]);
    expect(next.nextCursor).toBe(null);
  });
  it.each(
    [
      null,
      {},
      { limit: 0, cursor: null },
      { limit: 51, cursor: null },
      { ...query, userId: id(1) },
      {
        ...query,
        cursor: { budgetId: id(1), deletedAt: "2026-02-31T00:00:00.000Z" },
      },
      {
        ...query,
        cursor: { budgetId: id(1), deletedAt: "2026-11-13T00:00:00Z" },
      },
    ].map((request) => ({ request })),
  )("rejects malformed discovery input $request", async ({ request }) => {
    await sql(
      `BEGIN;${claims()}${refuse(`PERFORM public.fn_retained_budgets_read(${json(request)})`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
    );
  });
  it("keeps the marker and its authority helpers inaccessible to application and service roles", async () => {
    const result =
      await value(`SELECT jsonb_agg(jsonb_build_object('role',r,'table',has_table_privilege(r,'eb_private.budget_disposals','SELECT,INSERT,UPDATE,DELETE'),
   'record',has_function_privilege(r,'eb_private.fn_record_budget_disposal(uuid)','EXECUTE'),
   'allowed',has_function_privilege(r,'eb_private.fn_budget_recovery_allowed(uuid,uuid)','EXECUTE'),
   'owner',has_function_privilege(r,'eb_private.fn_require_budget_recovery_owner(uuid)','EXECUTE'),
   'discovery',has_function_privilege(r,'public.fn_retained_budgets_read(jsonb)','EXECUTE')) ORDER BY r)
   FROM unnest(ARRAY['anon','authenticated','service_role']) r;`);
    expect(result).toEqual(
      ["anon", "authenticated", "service_role"].map((role) => ({
        role,
        table: false,
        record: false,
        allowed: false,
        owner: false,
        discovery: role === "authenticated",
      })),
    );
  });
  it.each(["running", "queued", "retry-wait"])(
    "public deletion reconciles a %s published backup and preserves held recovery",
    async (state) => {
      const deleteCommand = {
        command: "budget.delete",
        requestId: id(790),
        budgetId: budget,
        expectedVersion: 1,
      };
      const publicDispose = `${claims()}
   SELECT set_config('synthetic.disposal_review',(public.fn_budget_deletion_read(${json({ budgetId: budget })})-ARRAY['budgetId','permission','version','ownerCount','affected','resources','blockers','name'])::text,true);
   SELECT public.fn_budget_mutate(${json(deleteCommand)}||jsonb_build_object('review',current_setting('synthetic.disposal_review')::jsonb));RESET ROLE;`;
      const result = await value(`BEGIN;
   DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}';
   ${state === "running" ? "" : `UPDATE public.jobs SET state='${state}',lease_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL WHERE id='${job}';`}
   SELECT set_config('synthetic.before',(${protectedState})::text,true);${hold()}${publicDispose}${claims()}
   SELECT set_config('synthetic.after_hold',(${inspect})::text,true);
   SELECT set_config('synthetic.byte_access',jsonb_build_object('object',${allowed()},'image',${imageAllowed()})::text,true);RESET ROLE;
   SELECT jsonb_build_object('preserved',current_setting('synthetic.before')::jsonb=${protectedState},
    'job',(SELECT state FROM public.jobs WHERE id='${job}'),
    'live',(SELECT count(*) FROM public.budgets WHERE id='${budget}'),
    'held',current_setting('synthetic.after_hold')::jsonb=current_setting('synthetic.hold')::jsonb,
    'bytes',current_setting('synthetic.byte_access')::jsonb,
    'imageIntent',(SELECT count(*) FROM public.pending_object_deletions WHERE object_id='${image}'));ROLLBACK;`);
      expect(result).toEqual({
        preserved: true,
        job: "succeeded",
        live: 0,
        held: true,
        bytes: { object: true, image: true },
        imageIntent: 1,
      });
    },
  );
  it("cancels unpublished capture and leaves its normal bounded discard path usable", async () => {
    const pendingJob = id(791),
      pendingToken = id(792);
    const result = await value(`BEGIN;
   DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}';
   INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
    VALUES('${pendingJob}','${id(1)}','budget','${budget}','backup.generate','synthetic-pending-disposal',0,'running',1,1,'${pendingToken}',clock_timestamp(),clock_timestamp()+interval '1 minute');
   INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${pendingJob}',1,1);
   SELECT set_config('synthetic.pending',eb_private.fn_backup_snapshot_capture('${pendingJob}','${pendingToken}',1)::text,true);
   ${claims()}
   SELECT public.fn_budget_mutate(${json({ command: "budget.delete", requestId: id(793), budgetId: budget, expectedVersion: 1 })}||jsonb_build_object('review',
    public.fn_budget_deletion_read(${json({ budgetId: budget })})-ARRAY['budgetId','permission','version','ownerCount','affected','resources','blockers','name']));RESET ROLE;
   DO $discard$ DECLARE response jsonb;target uuid:=(current_setting('synthetic.pending')::jsonb->>'generationId')::uuid;BEGIN
    FOR attempt IN 1..10 LOOP
     response:=public.fn_backup_discard(jsonb_build_object('generationId',target,'limitRows',256));
     EXIT WHEN response->>'state'='generation-unlinked';
     IF response->>'state'<>'discard-progress' THEN RAISE EXCEPTION 'Expected pending disposal cleanup';END IF;
    END LOOP;
    IF response->>'state'<>'generation-unlinked' THEN RAISE EXCEPTION 'Pending disposal cleanup exceeded test bound';END IF;
   END $discard$;
   SELECT jsonb_build_object('job',(SELECT state FROM public.jobs WHERE id='${pendingJob}'),
    'attempt',(SELECT outcome FROM public.job_attempts WHERE job_id='${pendingJob}'),
    'pendingGone',NOT EXISTS(SELECT 1 FROM public.backup_generations WHERE id=(current_setting('synthetic.pending')::jsonb->>'generationId')::uuid),
    'published',(SELECT state FROM public.backup_generations WHERE id='${generation}'),
    'image',(SELECT state FROM public.file_objects WHERE id='${image}'),
    'retainedPins',(SELECT count(*) FROM public.object_pins WHERE object_id='${image}' AND generation_id='${generation}'));ROLLBACK;`);
    expect(result).toEqual({
      job: "cancelled",
      attempt: "cancelled",
      pendingGone: true,
      published: "published",
      image: "confirmed",
      retainedPins: 1,
    });
  });
});
