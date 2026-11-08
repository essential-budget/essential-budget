import { readFileSync } from "node:fs";
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
import {
  backupOperationReceiptSchema,
  backupGenerationSchema,
  backupGenerationPageSchema,
  backupJobPageSchema,
  matchesBackupGenerationPage,
  matchesBackupJobPage,
} from "../../packages/core/src/backups.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json, budget, claims } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  completeSnapshotData,
  completeSnapshotCatalogs,
  refuse,
} from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
const request = (requestId = id(90), budgetId = budget) => ({
  requestId,
  scope: { kind: "budget", budgetId },
  kind: "logical",
});
const command = (input: unknown = request()) =>
  `public.fn_backup_create(${json(input)})`;
const query = (cursor: unknown = null, limit = 50) => ({
  budgetId: budget,
  limit,
  cursor,
});
const denied = (statement: string) =>
  `DO $assert$ BEGIN BEGIN ${statement};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected privilege refusal';END $assert$;`;
describe("hosted owner backup creation and discovery", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const value = async (body: string): Promise<unknown> =>
    JSON.parse((await sql(body)).split("\n").at(-1) ?? "");
  const create = async (input: unknown = request(), actor = 1) =>
    backupOperationReceiptSchema.parse(
      await value(`BEGIN;${claims(actor)}SELECT ${command(input)};COMMIT;`),
    );
  const generations = async (input = query(), actor = 1) => {
    const result = backupGenerationPageSchema.parse(
      await value(
        `BEGIN;${claims(actor)}SELECT public.fn_backup_list(${json(input)});COMMIT;`,
      ),
    );
    expect(matchesBackupGenerationPage(input, result)).toBe(true);
    return result;
  };
  const jobs = async (input = query(), actor = 1) => {
    const result = backupJobPageSchema.parse(
      await value(
        `BEGIN;${claims(actor)}SELECT public.fn_backup_jobs(${json(input)});COMMIT;`,
      ),
    );
    expect(matchesBackupJobPage(input, result)).toBe(true);
    return result;
  };
  const ready = async (requestId = id(90), actor = 1) => {
    const receipt = await create(request(requestId), actor);
    await sql(
      `UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${token}',heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '3 minutes' WHERE id='${receipt.jobId}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${receipt.jobId}',1,1);`,
    );
    const lease = { jobId: receipt.jobId, claimToken: token, claimFence: 1 };
    const captured = z
      .object({ generationId: z.uuid() })
      .parse(
        await value(
          `SELECT public.fn_backup_worker(${json({ ...lease, operation: "capture" })});`,
        ),
      );
    await sql(
      (completeSnapshotData + completeSnapshotCatalogs).replaceAll(
        job,
        receipt.jobId,
      ),
    );
    expect(
      await value(
        `SELECT public.fn_backup_worker(${json({ ...lease, operation: "image-prepare" })});`,
      ),
    ).toMatchObject({ state: "images-complete" });
    expect(
      await value(
        `SELECT public.fn_backup_job(${json({ ...lease, operation: "next" })});`,
      ),
    ).toMatchObject({ state: "complete", generationId: captured.generationId });
    return { ...receipt, generationId: captured.generationId };
  };
  const counts = () =>
    value(
      `SELECT jsonb_build_object('jobs',(SELECT count(*)::integer FROM public.jobs),'receipts',(SELECT count(*)::integer FROM public.mutation_receipts),'events',(SELECT count(*)::integer FROM public.scope_changes),'delivery',(SELECT count(*)::integer FROM public.change_delivery),'snapshots',(SELECT count(*)::integer FROM eb_private.backup_snapshots));`,
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  beforeEach(async () => {
    await sql(
      seed + "DELETE FROM public.job_attempts;DELETE FROM public.jobs;",
    );
  });
  afterEach(async () => {
    await sql(
      `UPDATE auth.users SET banned_until=NULL;DELETE FROM eb_private.backup_downloads;DELETE FROM eb_private.backup_retirements;DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM eb_private.backup_object_cleanup;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM public.mutation_receipts;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id IN ('${id(1)}','${id(4)}');`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("enqueues one durable job, publishes its personal event and replays exactly without duplication", async () => {
    const before = await counts(),
      receipt = await create();
    const after = await counts();
    expect(receipt.requestId).toBe(id(90));
    expect(await create()).toEqual(receipt);
    expect(await counts()).toEqual(after);
    expect(after).not.toEqual(before);
    expect(
      await value(
        `SELECT jsonb_build_object('kind',kind,'scope',scope_kind,'scopeId',scope_id,'parameters',parameters,'state',state,'attempts',attempts) FROM public.jobs WHERE id='${receipt.jobId}';`,
      ),
    ).toEqual({
      kind: "backup.generate",
      scope: "budget",
      scopeId: budget,
      parameters: {},
      state: "queued",
      attempts: 0,
    });
    expect((await jobs()).jobs).toMatchObject([
      { generationId: null, job: { id: receipt.jobId, state: "queued" } },
    ]);
    expect((await generations()).generations).toEqual([]);
  });
  it("requires current approved ownership and recovery enrollment before new work", async () => {
    for (const [actor, code, message] of [
      [2, "42501", "EB_DENIED"],
      [3, "42501", "EB_MEMBERSHIP_REQUIRED"],
      [5, "42501", "EB_DENIED"],
      [6, "42501", "EB_DENIED"],
    ] as const)
      await sql(
        `BEGIN;${claims(actor)}${refuse(`PERFORM ${command()}`, code, message)}ROLLBACK;`,
      );
    await sql(
      `DELETE FROM eb_private.budget_recovery_keys;BEGIN;${claims()}${refuse(`PERFORM ${command()}`, "55000", "EB_RECOVERY_REQUIRED")}ROLLBACK;`,
    );
    expect(await value("SELECT count(*)::integer FROM public.jobs;")).toBe(0);
  });
  it("checks current owner and session identity even for a committed replay", async () => {
    await create();
    await sql(
      `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';BEGIN;${claims()}${refuse(`PERFORM ${command()}`, "42501", "EB_DENIED")}ROLLBACK;`,
    );
    await sql(
      `UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='${id(1)}';BEGIN;${claims()}${refuse(`PERFORM ${command()}`, "42501", "EB_UNAUTHENTICATED")}ROLLBACK;`,
    );
  });
  it("rejects invalid shapes and valid but unavailable native or personal operations", async () => {
    for (const input of [
      null,
      {},
      [],
      { ...request(), kind: null },
      { ...request(), kind: "unknown" },
      { ...request(), passphrase: "Synthetic forbidden secret" },
      { ...request(), scope: { kind: "budget", budgetId: "bad" } },
      {
        ...request(),
        scope: { kind: "budget", budgetId: budget, actorId: id(4) },
      },
    ])
      await sql(
        `BEGIN;${claims()}${refuse(`PERFORM ${command(input)}`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
      );
    for (const input of [
      { ...request(), kind: "full" },
      { ...request(), kind: "incremental" },
      { ...request(), scope: { kind: "personal-assets" } },
      { ...request(), scope: { kind: "local-instance" } },
    ])
      await sql(
        `BEGIN;${claims()}${refuse(`PERFORM ${command(input)}`, "55000", "EB_JOB_KIND_UNAVAILABLE")}ROLLBACK;`,
      );
  });
  it("refuses a reused request identity with a different authorized budget or command", async () => {
    await create();
    await sql(
      `BEGIN;INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic other','JPY');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');${claims()}${refuse(`PERFORM ${command(request(id(90), id(21)))}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}ROLLBACK;`,
    );
    await sql(
      `BEGIN;UPDATE public.mutation_receipts SET command='job.cancel' WHERE actor_id='${id(1)}' AND request_id='${id(90)}';${claims()}${refuse(`PERFORM ${command()}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}ROLLBACK;`,
    );
  });
  it("discovers other owners published recovery sets but keeps job details actor-private", async () => {
    const first = await ready();
    expect((await generations(query(), 4)).generations).toMatchObject([
      { id: first.generationId },
    ]);
    expect((await jobs(query(), 4)).jobs).toEqual([]);
    const own = await create(request(id(91)), 4);
    expect((await jobs(query(), 4)).jobs).toMatchObject([
      { job: { id: own.jobId }, generationId: null },
    ]);
    expect((await jobs()).jobs).toMatchObject([
      { job: { id: first.jobId }, generationId: first.generationId },
    ]);
    const read = backupGenerationSchema.parse(
      await value(
        `BEGIN;${claims(4)}SELECT public.fn_backup_read(${json({ generationId: first.generationId })});COMMIT;`,
      ),
    );
    expect(read.id).toBe(first.generationId);
    expect(read.state).toBe("published");
  });
  it("excludes retirement-marked generations while preserving their own job discovery", async () => {
    const first = await ready();
    await sql(
      `INSERT INTO eb_private.backup_retirements(generation_id,budget_id) VALUES('${first.generationId}','${budget}');`,
    );
    expect(await generations()).toEqual({
      budgetId: budget,
      currentGenerationId: null,
      generations: [],
      nextCursor: null,
    });
    expect((await jobs()).jobs).toHaveLength(1);
  });
  it("preserves failed job discovery after its uncaptured work has no generation", async () => {
    const first = await create();
    await sql(
      `UPDATE public.jobs SET state='failed',finished_at=clock_timestamp(),error_code='recovery_required',version=version+1 WHERE id='${first.jobId}';`,
    );
    expect((await jobs()).jobs).toMatchObject([
      {
        generationId: null,
        job: { state: "failed", error: { code: "recovery_required" } },
      },
    ]);
  });
  it("paginates own jobs with equal millisecond timestamps and binds the last-row cursor", async () => {
    for (let n = 90; n < 94; n++) await create(request(id(n)));
    await sql(
      `UPDATE public.jobs SET created_at='2026-11-01T00:00:00.000Z',updated_at='2026-11-01T00:00:00.000Z';`,
    );
    const first = await jobs(query(null, 2));
    expect(first.jobs).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await jobs(query(first.nextCursor, 2));
    expect(second.jobs).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.jobs, ...second.jobs].map((entry) => entry.job.id))
        .size,
    ).toBe(4);
  });
  it("paginates published generations with equal timestamps and current-pointer metadata", async () => {
    const ids = [];
    for (let n = 90; n < 93; n++) ids.push((await ready(id(n))).generationId);
    await sql(
      `UPDATE public.backup_generations SET created_at='2026-11-01T00:00:00.000Z';`,
    );
    const first = await generations(query(null, 2));
    expect(first.generations).toHaveLength(2);
    expect(first.currentGenerationId).toBe(ids[2]);
    const second = await generations(query(first.nextCursor, 2));
    expect(second.generations).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set(
        [...first.generations, ...second.generations].map((item) => item.id),
      ),
    ).toEqual(new Set(ids));
  });
  it("rejects unsafe cursor timestamps and bounds, and denies unrelated discovery or reads", async () => {
    for (const input of [
      null,
      {},
      { ...query(), limit: 0 },
      { ...query(), limit: 51 },
      {
        ...query(),
        cursor: { id: id(90), createdAt: "2026-02-30T00:00:00.000Z" },
      },
      {
        ...query(),
        cursor: { id: id(90), createdAt: "2026-11-01T24:00:00.000Z" },
      },
      { ...query(), cursor: { id: id(90), createdAt: "2026-11-01T00:00:00Z" } },
      { ...query(), cursor: { id: id(90), createdAt: now, extra: true } },
    ])
      for (const name of ["fn_backup_list", "fn_backup_jobs"])
        await sql(
          `BEGIN;${claims()}${refuse(`PERFORM public.${name}(${json(input)})`, "22023", "EB_INVALID_INPUT")}ROLLBACK;`,
        );
    for (const name of ["fn_backup_list", "fn_backup_jobs"])
      await sql(
        `BEGIN;${claims(2)}${refuse(`PERFORM public.${name}(${json(query())})`, "42501", "EB_DENIED")}ROLLBACK;`,
      );
    await sql(
      `BEGIN;${claims()}${refuse(`PERFORM public.fn_backup_read(${json({ generationId: id(99) })})`, "42501", "EB_DENIED")}ROLLBACK;`,
    );
  });
  for (const table of [
    "public.jobs",
    "public.scope_changes",
    "public.mutation_receipts",
  ])
    it(`rolls back creation when ${table} persistence fails`, async () => {
      const before = await counts();
      await sql(
        `CREATE FUNCTION eb_private.synthetic_management_fail() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'Synthetic backup management failure' USING ERRCODE='P0001';END $f$;CREATE TRIGGER synthetic_management_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_management_fail();`,
      );
      try {
        await sql(
          `BEGIN;${claims()}${refuse(`PERFORM ${command()}`, "P0001", "Synthetic backup management failure")}COMMIT;`,
        );
        expect(await counts()).toEqual(before);
      } finally {
        await sql(
          `DROP TRIGGER synthetic_management_fail ON ${table};DROP FUNCTION eb_private.synthetic_management_fail();`,
        );
      }
    });
  it("denies anonymous and service creation and every direct private helper", async () => {
    for (const role of ["anon", "service_role"])
      for (const name of [
        "fn_backup_create",
        "fn_backup_read",
        "fn_backup_list",
        "fn_backup_jobs",
      ])
        await sql(`SET ROLE ${role};${denied(`PERFORM public.${name}('{}')`)}`);
    for (const role of ["anon", "authenticated", "service_role"])
      for (const statement of [
        `PERFORM eb_private.fn_backup_require_owner('${budget}')`,
        `PERFORM eb_private.fn_backup_generation_json('${id(99)}')`,
        `PERFORM eb_private.fn_backup_page_input('{}')`,
      ])
        await sql(`SET ROLE ${role};${denied(statement)}`);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    for (const boundary of ["owner", "session"] as const)
      it(`orders ${isolation} creation against ${boundary} revocation`, async () => {
        const revoke =
          boundary === "owner"
            ? `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`
            : `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='${id(1)}';`;
        const message =
          boundary === "owner" ? "EB_DENIED" : "EB_UNAUTHENTICATED";
        const outputs = await synchronizedSql(database, isolation, [
          {
            prepare: "",
            run: `${claims()}DO $race$ BEGIN PERFORM set_config('synthetic.management',${command()}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.management','{"state":"retry"}',true);WHEN insufficient_privilege THEN IF SQLERRM<>'${message}' THEN RAISE;END IF;PERFORM set_config('synthetic.management','{"state":"denied"}',true);END $race$;SELECT current_setting('synthetic.management')`,
          },
          {
            prepare: "",
            run: `DO $race$ BEGIN ${revoke} PERFORM set_config('synthetic.management','{"state":"revoked"}',true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.management','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.management')`,
          },
        ]);
        const first: unknown = JSON.parse(outputs[0]!);
        expect(
          backupOperationReceiptSchema.safeParse(first).success ||
            z.object({ state: z.enum(["retry", "denied"]) }).safeParse(first)
              .success,
        ).toBe(true);
        expect(
          z
            .object({ state: z.enum(["retry", "revoked"]) })
            .safeParse(JSON.parse(outputs[1]!)).success,
        ).toBe(true);
        await sql(revoke);
        await sql(
          `BEGIN;${claims()}${refuse(`PERFORM ${command()}`, "42501", message)}ROLLBACK;`,
        );
        expect(
          await value("SELECT count(*)::integer FROM public.jobs;"),
        ).toBeLessThanOrEqual(1);
      });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`reconciles concurrent duplicate creation at ${isolation}`, async () => {
      const outputs = await synchronizedSql(
        database,
        isolation,
        [0, 1].map(() => ({
          prepare: "",
          run: `${claims()}DO $race$ BEGIN PERFORM set_config('synthetic.management',${command()}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.management','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.management')`,
        })),
      );
      const committed = outputs
        .map((output) => JSON.parse(output) as unknown)
        .filter(
          (output) =>
            !z.object({ state: z.literal("retry") }).safeParse(output).success,
        )
        .map((output) => backupOperationReceiptSchema.parse(output));
      expect(committed.length).toBeGreaterThanOrEqual(1);
      const replay = await create();
      for (const receipt of committed) expect(receipt).toEqual(replay);
      expect(await value("SELECT count(*)::integer FROM public.jobs;")).toBe(1);
      expect(
        await value("SELECT count(*)::integer FROM public.mutation_receipts;"),
      ).toBe(1);
    });
});
const now = "2026-11-01T00:00:00.000Z";
