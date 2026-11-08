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
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { requireBackupHousekeeping } from "../../packages/core/src/backup-maintenance.js";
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
const command = (limitRows = 256) =>
  `public.fn_backup_housekeeping(${json({ limitRows })})`;
const idle = { state: "idle" };
describe("automatic bounded backup housekeeping selection", () => {
  let database: DisposableDatabase;
  const sql = (query: string) => database.sql("\\set QUIET on\n" + query);
  const value = async (query: string): Promise<unknown> =>
    JSON.parse((await sql(query)).split("\n").at(-1) ?? "");
  const sweep = async (limitRows = 256) =>
    requireBackupHousekeeping(
      { limitRows },
      await value(
        `BEGIN;SET LOCAL ROLE service_role;SELECT ${command(limitRows)};COMMIT;`,
      ),
    );
  const capture = async (target = job, lease = token) =>
    z
      .object({ generationId: z.uuid() })
      .parse(
        await value(
          `SELECT eb_private.fn_backup_snapshot_capture('${target}','${lease}',1);`,
        ),
      ).generationId;
  const ready = async (target = job, lease = token) => {
    const generationId = await capture(target, lease);
    await sql(
      (completeSnapshotData + completeSnapshotCatalogs)
        .replaceAll(job, target)
        .replaceAll(token, lease),
    );
    expect(
      await value(
        `SELECT public.fn_backup_worker(${json({ operation: "image-prepare", jobId: target, claimToken: lease, claimFence: 1 })});`,
      ),
    ).toMatchObject({ state: "images-complete", generationId });
    expect(
      await value(
        `SELECT public.fn_backup_job(${json({ operation: "next", jobId: target, claimToken: lease, claimFence: 1 })});`,
      ),
    ).toMatchObject({ state: "complete", generationId });
    return generationId;
  };
  const additional = async (n: number) => {
    const target = id(n),
      lease = id(n + 1);
    await sql(
      `INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at) SELECT '${target}',actor_id,scope_kind,scope_id,kind,'synthetic-housekeeping-${n}',input_revision,'running',1,1,'${lease}',clock_timestamp(),clock_timestamp()+interval '3 minutes' FROM public.jobs WHERE id='${job}';INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${target}',1,1);`,
    );
    return { target, lease };
  };
  const generations = async (count = 3) => {
    const ids = [await ready()];
    for (let n = 1; n < count; n++) {
      const next = await additional(130 + n * 2);
      ids.push(await ready(next.target, next.lease));
    }
    return ids;
  };
  const hold = async (generationId: string) => {
    const result = await value(
      `BEGIN;${claims(1)}SELECT public.fn_backup_download(${json({ operation: "begin", requestId: id(90), budgetId: budget, generationId })});COMMIT;`,
    );
    expect(result).toMatchObject({ state: "download-ready" });
  };
  const state = () =>
    value(
      `SELECT jsonb_build_object('generations',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.backup_generations g),'rows',(SELECT jsonb_agg(to_jsonb(r) ORDER BY generation_id,ordinal) FROM eb_private.backup_snapshot_rows r),'purges',(SELECT jsonb_agg(to_jsonb(p) ORDER BY generation_id) FROM eb_private.backup_snapshot_purges p),'downloads',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM eb_private.backup_downloads d),'retirements',(SELECT jsonb_agg(to_jsonb(r) ORDER BY generation_id) FROM eb_private.backup_retirements r),'cleanup',(SELECT jsonb_agg(to_jsonb(c) ORDER BY generation_id,object_id) FROM eb_private.backup_object_cleanup c));`,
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
      `${seed}UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';`,
    );
  });
  afterEach(async () => {
    await sql(
      `DELETE FROM public.object_pins WHERE kind='download';DELETE FROM eb_private.backup_downloads;DELETE FROM eb_private.backup_retirements;DELETE FROM public.backup_current;DELETE FROM public.backup_generations;DELETE FROM eb_private.backup_object_cleanup;DELETE FROM public.job_attempts;DELETE FROM public.jobs;DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;DELETE FROM public.accounts;UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("returns idle receipts without selecting active unpublished work", async () => {
    await capture();
    const before = await state();
    expect(await sweep()).toEqual({
      state: "housekeeping",
      expired: { state: "downloads-expired", releasedCount: 0 },
      purge: idle,
      retirement: idle,
      discard: idle,
    });
    expect(await state()).toEqual(before);
  });
  it("drains published plaintext within the per-invocation bound and leaves current recovery intact", async () => {
    await sql(
      `INSERT INTO public.accounts(id,budget_id,name,balance,type,last_modified_by) SELECT ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${budget}','Synthetic '||n,0,'checking','${id(1)}' FROM generate_series(1,500) n;`,
    );
    const generationId = await ready();
    const result = await sweep();
    expect(result.purge).toMatchObject({
      state: "snapshot-purged",
      generationId,
      deletedRows: 256,
      purgedRows: 256,
      complete: false,
    });
    const final = await sweep();
    expect(final.purge).toMatchObject({
      state: "snapshot-purged",
      generationId,
      complete: true,
    });
    if (final.purge.state !== "snapshot-purged")
      throw new Error("Expected final staging receipt");
    expect(final.purge.deletedRows + 256).toBe(final.purge.rowCount);
    expect((await sweep()).purge).toEqual(idle);
    expect(
      await value(`SELECT to_jsonb(generation_id) FROM public.backup_current;`),
    ).toBe(generationId);
  });
  it("retires only the oldest verified generation while preserving the newest pair", async () => {
    const ids = await generations();
    let completed = false;
    for (let n = 0; n < 12; n++) {
      const result = await sweep(1);
      if (result.retirement.state === "generation-unlinked") {
        expect(result.retirement.generationId).toBe(ids[0]);
        completed = true;
        break;
      }
    }
    expect(completed).toBe(true);
    expect(
      await value(
        "SELECT jsonb_agg(id ORDER BY created_at,id) FROM public.backup_generations;",
      ),
    ).toEqual(ids.slice(1));
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_object_cleanup;",
      ),
    ).toBeGreaterThan(0);
  });
  it("filters blocked oldest work before selection so a held generation cannot starve later eligible work", async () => {
    const ids = await generations(4);
    await hold(ids[0]!);
    for (let n = 0; n < 4; n++) await sweep();
    expect(
      await value(
        `SELECT to_jsonb(EXISTS(SELECT 1 FROM public.backup_generations WHERE id='${ids[0]}'));`,
      ),
    ).toBe(true);
    expect(
      await value(
        `SELECT to_jsonb(EXISTS(SELECT 1 FROM public.backup_generations WHERE id='${ids[1]}'));`,
      ),
    ).toBe(false);
    expect(
      await value(
        `SELECT count(*)::integer FROM public.object_pins p JOIN eb_private.backup_downloads d ON d.id=p.download_id JOIN public.backup_generations g ON g.id=d.held_generation_id WHERE p.kind='download' AND d.held_generation_id='${ids[0]}' AND p.object_id=g.manifest_object_id;`,
      ),
    ).toBe(1);
  });
  it("expires a held download before selecting newly eligible retirement work", async () => {
    const ids = await generations();
    await hold(ids[0]!);
    await sql(
      `UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '3 minutes',expires_at=clock_timestamp()-interval '1 minute';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;`,
    );
    const result = await sweep();
    expect(result.expired).toEqual({
      state: "downloads-expired",
      releasedCount: 1,
    });
    expect(result.retirement).toMatchObject({
      state: "retirement-progress",
      generationId: ids[0],
    });
  });
  for (const terminal of ["failed", "cancelled"])
    it(`discards ${terminal} unpublished work even after owner revocation`, async () => {
      const generationId = await capture();
      await sql(
        `UPDATE public.jobs SET state='${terminal}',finished_at=clock_timestamp(),lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,cancel_requested_at=${terminal === "cancelled" ? "clock_timestamp()" : "NULL"},version=version+1 WHERE id='${job}';UPDATE public.job_attempts SET outcome='${terminal === "failed" ? "permanent-error" : "cancelled"}',finished_at=clock_timestamp() WHERE job_id='${job}';UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      );
      const first = await sweep(1);
      expect(first.discard).toMatchObject({
        state: "discard-progress",
        generationId,
        phase: "staging",
        removedCount: 1,
      });
      let completed = false;
      for (let n = 0; n < 10; n++) {
        const result = await sweep();
        if (result.discard.state === "generation-unlinked") {
          completed = true;
          break;
        }
      }
      expect(completed).toBe(true);
    });
  it("rolls back expiry and all selected metadata when retirement persistence fails", async () => {
    const ids = await generations();
    await hold(ids[0]!);
    await sql(
      `UPDATE eb_private.backup_downloads SET created_at=clock_timestamp()-interval '3 minutes',expires_at=clock_timestamp()-interval '1 minute';UPDATE public.object_pins p SET created_at=d.created_at,expires_at=d.expires_at FROM eb_private.backup_downloads d WHERE p.download_id=d.id;`,
    );
    const before = await state();
    await sql(
      `CREATE FUNCTION eb_private.synthetic_housekeeping_fail() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'Synthetic housekeeping failure' USING ERRCODE='P0001';END $f$;CREATE TRIGGER synthetic_housekeeping_fail BEFORE INSERT ON eb_private.backup_object_cleanup FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_housekeeping_fail();`,
    );
    try {
      await sql(
        refuse(
          `PERFORM ${command()}`,
          "P0001",
          "Synthetic housekeeping failure",
        ),
      );
      expect(await state()).toEqual(before);
    } finally {
      await sql(
        "DROP TRIGGER synthetic_housekeeping_fail ON eb_private.backup_object_cleanup;DROP FUNCTION eb_private.synthetic_housekeeping_fail();",
      );
    }
  });
  it("rejects malformed or authority-bearing inputs before any mutation", async () => {
    for (const input of [
      null,
      {},
      [],
      { limitRows: 0 },
      { limitRows: 257 },
      { limitRows: 1.5 },
      { limitRows: 1, generationId: id(99) },
    ])
      await sql(
        refuse(
          `PERFORM public.fn_backup_housekeeping(${json(input)})`,
          "22023",
          "EB_INVALID_INPUT",
        ),
      );
  });

  it("denies browser execution and direct access to private eligibility helpers", async () => {
    const denied = (statement: string) =>
      `DO $assert$ BEGIN BEGIN ${statement};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected privilege refusal';END $assert$;`;
    for (const role of ["anon", "authenticated"])
      await sql(`SET ROLE ${role};${denied(`PERFORM ${command()}`)}`);
    for (const role of ["anon", "authenticated", "service_role"])
      for (const name of [
        "fn_backup_discard_allowed",
        "fn_backup_snapshot_purge_allowed",
      ])
        await sql(
          `SET ROLE ${role};${denied(`PERFORM eb_private.${name}('${id(99)}')`)}`,
        );
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes duplicate sweeps at ${isolation}`, async () => {
      await ready();
      const outputs = await synchronizedSql(
        database,
        isolation,
        [0, 1].map(() => ({
          prepare: "",
          run: `SET LOCAL ROLE service_role;DO $race$ BEGIN PERFORM set_config('synthetic.housekeeping',${command(1)}::text,true);EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.housekeeping','{"state":"retry"}',true);END $race$;SELECT current_setting('synthetic.housekeeping')`,
        })),
      );
      const receipts = outputs.map((output) => JSON.parse(output) as unknown);
      const completed = receipts
        .filter(
          (receipt) =>
            z.object({ state: z.string() }).parse(receipt).state !== "retry",
        )
        .map((receipt) => requireBackupHousekeeping({ limitRows: 1 }, receipt));
      expect(completed.length).toBeGreaterThanOrEqual(1);
      for (const result of completed)
        expect(result.purge).toMatchObject({
          state: "snapshot-purged",
          deletedRows: 1,
        });
      expect(
        await value(
          "SELECT sum(purged_rows)::integer FROM eb_private.backup_snapshot_purges;",
        ),
      ).toBe(completed.length);
      const alreadyComplete = completed.some(
        (result) =>
          result.purge.state === "snapshot-purged" && result.purge.complete,
      );
      const next = await sweep();
      if (alreadyComplete) expect(next.purge).toEqual(idle);
      else
        expect(next.purge).toMatchObject({
          state: "snapshot-purged",
          complete: true,
        });
      expect(
        await value(
          `SELECT jsonb_build_object('complete',p.complete,'countsMatch',p.purged_rows=s.row_count,'remaining',(SELECT count(*)::integer FROM eb_private.backup_snapshot_rows)) FROM eb_private.backup_snapshot_purges p JOIN eb_private.backup_snapshots s USING(generation_id);`,
        ),
      ).toEqual({ complete: true, countsMatch: true, remaining: 0 });
    });
});
