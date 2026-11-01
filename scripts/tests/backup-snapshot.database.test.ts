import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const job = id(80),
  token = id(81),
  image = id(82),
  account = id(83);
const encryptedIdentity = Buffer.concat([
  Buffer.from(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`,
  ),
  Buffer.alloc(107, 7),
]).toString("base64");
const key = `INSERT INTO eb_private.budget_recovery_keys(budget_id,key_id,format,recipient,encrypted_identity)
  VALUES('${budget}','${id(84)}','essential-budget-recovery-key-v1','age1${"q".repeat(58)}','${encryptedIdentity}');`;
const seed = `${key}
  INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
    VALUES('${job}','${id(1)}','budget','${budget}','backup.generate','synthetic-snapshot',0,'running',1,1,'${token}',clock_timestamp(),clock_timestamp()+interval '1 minute');
  INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${job}',1,1);`;
const capture = (target = job, lease = token, fence = 1) =>
  `eb_private.fn_backup_snapshot_capture('${target}','${lease}',${fence})`;
const remember = `SELECT set_config('synthetic.snapshot',${capture()}::text,true);`;
const generation = `(current_setting('synthetic.snapshot')::jsonb->>'generationId')::uuid`;
const counts = `SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_snapshots),
  (SELECT count(*) FROM eb_private.backup_snapshot_rows),(SELECT count(*) FROM public.backup_generations),
  (SELECT count(*) FROM public.object_pins));`;
const refuse = (statement: string, code: string, message: string) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact snapshot refusal'; END $assert$;`;
const imageSeed = `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
  VALUES('${image}','${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,clock_timestamp());`;
const accountSeed = `INSERT INTO public.accounts(id,budget_id,name,balance,type,last_modified_by,created_at)
  VALUES('${account}','${budget}','Synthetic exact',9007199254740991,'checking','${id(4)}','2026-01-02T03:04:05.123456Z');`;

describe("closed hosted immutable backup snapshots", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (body: string): Promise<unknown> =>
    JSON.parse(
      (await sql(`BEGIN; ${seed} ${body} ROLLBACK;`)).split("\n").at(-1) ?? "",
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("captures immutable exact values, permanent currency lock, encrypted key and confirmed image pins", async () => {
    const result = z
      .object({
        receipt: z.object({
          state: z.literal("snapshot-ready"),
          rowCount: z.number(),
          byteCount: z.number(),
          imageCount: z.number(),
        }),
        account: z.record(z.string(), z.unknown()),
        guard: z.record(z.string(), z.unknown()),
        material: z.record(z.string(), z.unknown()),
        stable: z.boolean(),
        totals: z.boolean(),
        pins: z.number(),
      })
      .parse(
        await run(`${accountSeed} ${imageSeed} ${remember}
      UPDATE public.accounts SET name='Later edit',balance=0 WHERE id='${account}';
      DELETE FROM public.accounts WHERE id='${account}';
      UPDATE eb_private.budget_recovery_keys SET recipient='age1${"p".repeat(58)}' WHERE budget_id='${budget}';
      SELECT jsonb_build_object('receipt',current_setting('synthetic.snapshot')::jsonb,
        'account',(SELECT payload::jsonb FROM eb_private.backup_snapshot_rows WHERE entity='account'),
        'guard',(SELECT payload::jsonb FROM eb_private.backup_snapshot_rows WHERE entity='budget-guard'),
        'material',(SELECT recovery_material FROM eb_private.backup_snapshots),
        'stable',${capture()}=current_setting('synthetic.snapshot')::jsonb,
        'totals',(SELECT row_count=(SELECT count(*) FROM eb_private.backup_snapshot_rows) AND byte_count=(SELECT sum(octet_length(payload)) FROM eb_private.backup_snapshot_rows) FROM eb_private.backup_snapshots),
        'pins',(SELECT count(*) FROM public.object_pins WHERE generation_id=${generation}));`),
      );
    expect(result.receipt).toMatchObject({ rowCount: 4, imageCount: 1 });
    expect(result.receipt.byteCount).toBeGreaterThan(100);
    expect(result.account).toMatchObject({
      id: account,
      name: "Synthetic exact",
      balance: "9007199254740991",
      last_modified_by: id(4),
      created_at: "2026-01-02T03:04:05.123456Z",
    });
    expect(result.guard).toEqual({ budget_id: budget, currency_locked: true });
    expect(result.material).toMatchObject({
      recipient: "age1" + "q".repeat(58),
      encryptedIdentity,
    });
    expect([result.stable, result.totals, result.pins]).toEqual([
      true,
      true,
      1,
    ]);
  });

  it("retains the permanent lock after the last financial row was deleted before capture", async () => {
    expect(
      await run(`${accountSeed} DELETE FROM public.accounts WHERE id='${account}'; ${remember}
      SELECT jsonb_build_array((SELECT currency_locked FROM eb_private.backup_snapshots),
      (SELECT payload::jsonb->'currency_locked' FROM eb_private.backup_snapshot_rows WHERE entity='budget-guard'),
      (SELECT count(*) FROM eb_private.backup_snapshot_rows WHERE entity='account'));`),
    ).toEqual([true, true, 0]);
  });

  it("preserves nested exact numbers and omits credentials, grants, other scopes and unfinished images", async () => {
    const result = z
      .object({
        content: z.array(z.record(z.string(), z.unknown())),
        key: z.string(),
      })
      .parse(
        await run(`
      INSERT INTO public.bank_connections(id,budget_id,owner_user_id,secret_ref,state)
        VALUES('${id(87)}','${budget}','${id(1)}','${id(88)}','ready');
      INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
        VALUES('${budget}','synthetic-exact','manual','JPY','{"decimal":0.1234567890123456789,"wide":9007199254740993}');
      INSERT INTO public.budgets(id,name,currency) VALUES('${id(89)}','Other scope','JPY');
      INSERT INTO public.accounts(budget_id,name,balance,type) VALUES('${id(89)}','Other private row',5,'savings');
      INSERT INTO public.file_objects(budget_id,kind,mime_type,sha256,byte_size,width,height)
        VALUES('${budget}','image','image/png',repeat('a',64),100,5,5);
      INSERT INTO public.file_objects(owner_user_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
        VALUES('${id(1)}','image','confirmed','image/png',repeat('b',64),100,5,5,clock_timestamp());
      ${remember}
      SELECT jsonb_build_object('content',(SELECT jsonb_agg(jsonb_build_object('entity',entity,'payload',payload::jsonb)) FROM eb_private.backup_snapshot_rows),
        'key',(SELECT recovery_material->>'encryptedIdentity' FROM eb_private.backup_snapshots));`),
      );
    expect(result.key).toBe(encryptedIdentity);
    expect(result.content).toHaveLength(4);
    expect(result.content).toContainEqual({
      entity: "import-batch",
      payload: expect.objectContaining({
        options: '{"wide": 9007199254740993, "decimal": 0.1234567890123456789}',
      }),
    });
    const content = JSON.stringify(result.content);
    for (const absent of [
      "secret_ref",
      id(88),
      "Other private row",
      "file-object",
      "budget_access",
      encryptedIdentity,
    ])
      expect(content).not.toContain(absent);
  });

  it("captures a large synthetic inventory and a single row larger than the encrypted part target", async () => {
    const measured = z
      .object({
        state: z.literal("snapshot-ready"),
        rowCount: z.number(),
        byteCount: z.number(),
        imageCount: z.number(),
        elapsedMs: z.number(),
        largest: z.number(),
      })
      .parse(
        await run(`
      ${accountSeed}
      INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
        SELECT '${budget}','synthetic-'||n,'manual','JPY',jsonb_build_object('retained',repeat('y',CASE WHEN n=1 THEN 5*1024*1024 ELSE 1024 END)) FROM generate_series(1,10000) n;
      SELECT set_config('synthetic.started',clock_timestamp()::text,true); ${remember}
      SELECT current_setting('synthetic.snapshot')::jsonb||jsonb_build_object(
        'elapsedMs',extract(epoch FROM clock_timestamp()-current_setting('synthetic.started')::timestamptz)*1000,
        'largest',(SELECT max(byte_size) FROM eb_private.backup_snapshot_rows));`),
      );
    expect(measured.rowCount).toBe(10003);
    expect(measured.byteCount).toBeGreaterThan(15 * 1024 * 1024);
    expect(measured.largest).toBeGreaterThan(5 * 1024 * 1024);
    expect(measured.imageCount).toBe(0);
    expect(measured.elapsedMs).toBeLessThan(60000);
    console.info("Synthetic snapshot measurement", JSON.stringify(measured));
  });

  for (const actor of [2, 3, 5, 6])
    it(`denies actor ${actor}, including an instance administrator without budget ownership`, async () => {
      expect(
        await run(
          `UPDATE public.jobs SET actor_id='${id(actor)}'; SELECT ${capture()};`,
        ),
      ).toEqual({ state: "denied" });
    });
  for (const change of [
    `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}'`,
    `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}'`,
  ])
    it(`rechecks authority before returning an existing snapshot: ${change.split(" ")[1]}`, async () => {
      expect(await run(`${remember} ${change}; SELECT ${capture()};`)).toEqual({
        state: "denied",
      });
    });
  it("accepts another current owner", async () => {
    expect(
      await run(
        `UPDATE public.jobs SET actor_id='${id(4)}'; SELECT ${capture()};`,
      ),
    ).toMatchObject({ state: "snapshot-ready" });
  });

  it("rejects missing jobs, stale tokens, stale fences and expired leases without staging", async () => {
    expect(
      await run(
        `SELECT jsonb_build_array(${capture(id(99))},${capture(job, id(99))},${capture(job, token, 2)});`,
      ),
    ).toEqual(Array.from({ length: 3 }, () => ({ state: "lease-lost" })));
    expect(
      await run(`UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute';
      SELECT ${capture()}; ${counts}`),
    ).toEqual([0, 0, 0, 0]);
  });
  it("rejects unexpected kind, input and unmatched active attempt", async () => {
    for (const change of [
      "UPDATE public.jobs SET kind='search.prepare'",
      "UPDATE public.jobs SET parameters='{\"unexpected\":true}'",
      "DELETE FROM public.job_attempts",
    ])
      expect(
        await run(
          `${change}; ${refuse(`PERFORM ${capture()}`, "22023", "EB_INVALID_INPUT")} ${counts}`,
        ),
      ).toEqual([0, 0, 0, 0]);
  });
  it("returns explicit cancellation and missing recovery states without staging", async () => {
    expect(
      await run(
        `UPDATE public.jobs SET cancel_requested_at=clock_timestamp(); SELECT ${capture()};`,
      ),
    ).toEqual({ state: "cancelled" });
    expect(
      await run(
        `DELETE FROM eb_private.budget_recovery_keys; SELECT ${capture()};`,
      ),
    ).toEqual({ state: "recovery-required" });
  });

  it("refuses unsupported document dependencies instead of dropping them", async () => {
    expect(
      await run(`INSERT INTO public.file_objects(budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at)
      VALUES('${budget}','document','confirmed','application/pdf',repeat('a',64),100,clock_timestamp());
      SELECT ${capture()};`),
    ).toEqual({ state: "dependency-required" });
  });
  it("protects pinned images from retirement and leaves the previous current generation untouched", async () => {
    expect(
      await run(`${imageSeed}
      INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,format_version,schema_checksum,key_fingerprint)
        VALUES('${id(85)}','${id(1)}','${budget}','budget','logical',1,repeat('a',64),repeat('b',64));
      INSERT INTO public.backup_current(scope,scope_id,generation_id) VALUES('budget','${budget}','${id(85)}');
      ${remember} ${refuse(`UPDATE public.file_objects SET state='deleting' WHERE id='${image}'`, "P0001", "EB_FILE_IN_USE")}
      SELECT jsonb_build_array((SELECT generation_id FROM public.backup_current),
        (SELECT state FROM public.backup_generations WHERE id=${generation}),
        (SELECT count(*) FROM public.object_pins));`),
    ).toEqual([id(85), "pending", 1]);
  });
  it("reuses the original immutable capture after a valid replacement lease", async () => {
    expect(
      await run(`${remember}
      UPDATE public.jobs SET attempts=2,fence=2,lease_token='${id(86)}';
      INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${job}',2,2);
      SELECT jsonb_build_array(${capture()},${capture(job, id(86), 2)}=current_setting('synthetic.snapshot')::jsonb,
        (SELECT count(*) FROM eb_private.backup_snapshots));`),
    ).toEqual([{ state: "lease-lost" }, true, 1]);
  });

  it("fails closed on schema drift and rolls back all staging after a late expiry", async () => {
    for (const change of [
      "CREATE TABLE public.synthetic_empty()",
      "CREATE TABLE public.synthetic_partition(id uuid) PARTITION BY HASH(id)",
      "CREATE VIEW public.synthetic_view AS SELECT id FROM public.accounts",
    ])
      expect(
        await run(
          `${change}; ${refuse(`PERFORM ${capture()}`, "55000", "EB_SNAPSHOT_SCHEMA_CHANGED")} ${counts}`,
        ),
      ).toEqual([0, 0, 0, 0]);
    expect(
      await run(`ALTER TABLE public.accounts ADD COLUMN synthetic_secret text;
      ${refuse(`PERFORM ${capture()}`, "55000", "EB_SNAPSHOT_SCHEMA_CHANGED")} ${counts}`),
    ).toEqual([0, 0, 0, 0]);
    expect(
      await run(`${imageSeed}
      CREATE FUNCTION eb_private.synthetic_snapshot_delay() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN PERFORM pg_sleep(0.8); RETURN NEW; END $delay$;
      CREATE TRIGGER synthetic_snapshot_delay BEFORE INSERT ON eb_private.backup_snapshot_rows FOR EACH STATEMENT EXECUTE FUNCTION eb_private.synthetic_snapshot_delay();
      UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '400 milliseconds';
      SELECT set_config('synthetic.expired',${capture()}::text,true);
      SELECT jsonb_build_array(current_setting('synthetic.expired')::jsonb,
        (SELECT count(*) FROM eb_private.backup_snapshots),(SELECT count(*) FROM eb_private.backup_snapshot_rows),
        (SELECT count(*) FROM public.backup_generations),(SELECT count(*) FROM public.object_pins));`),
    ).toEqual([{ state: "lease-lost" }, 0, 0, 0, 0]);
  });
  it("denies raw tables and execution to every client and service role", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await run(`SELECT jsonb_build_array(has_table_privilege('${role}','eb_private.backup_snapshots','SELECT'),
        has_table_privilege('${role}','eb_private.backup_snapshot_rows','INSERT,UPDATE,DELETE'),
        has_function_privilege('${role}','eb_private.fn_backup_snapshot_capture(uuid,uuid,bigint)','EXECUTE'),
        has_function_privilege('${role}','eb_private.fn_backup_snapshot_schema_valid()','EXECUTE'));`),
      ).toEqual([false, false, false, false]);
  });

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    for (const operation of ["edit", "delete"] as const)
      it(`captures one coherent state during concurrent authorized ${operation} at ${isolation}`, async () => {
        await sql(`BEGIN; ${seed} ${accountSeed} COMMIT;`);
        try {
          const results = await synchronizedSql(database, isolation, [
            {
              prepare: "",
              run: `DO $attempt$ BEGIN PERFORM ${capture()}; EXCEPTION WHEN serialization_failure THEN NULL; END $attempt$; SELECT 'capture-attempt'`,
            },
            {
              prepare: "",
              run: `DO $attempt$ BEGIN PERFORM eb_private.fn_lock_identity(); ${operation === "edit" ? `UPDATE public.accounts SET name='Concurrent state',balance=12 WHERE id='${account}'` : `DELETE FROM public.accounts WHERE id='${account}'`}; UPDATE public.budgets SET name='Concurrent state' WHERE id='${budget}'; EXCEPTION WHEN serialization_failure THEN NULL; END $attempt$; SELECT 'edit-attempt'`,
            },
          ]);
          expect(results).toHaveLength(2);
          await sql(`SELECT ${capture()};`);
          const captured = JSON.parse(
            await sql(`SELECT jsonb_build_array(
          (SELECT payload::jsonb->>'name' FROM eb_private.backup_snapshot_rows WHERE entity='account'),
          (SELECT payload::jsonb->>'name' FROM eb_private.backup_snapshot_rows WHERE entity='budget'),
          (SELECT payload::jsonb->>'balance' FROM eb_private.backup_snapshot_rows WHERE entity='account'));`),
          );
          expect([
            ["Synthetic exact", "Synthetic original", "9007199254740991"],
            operation === "edit"
              ? ["Concurrent state", "Concurrent state", "12"]
              : [null, "Concurrent state", null],
          ]).toContainEqual(captured);
        } finally {
          await sql(
            `DELETE FROM public.backup_generations; DELETE FROM public.job_attempts; DELETE FROM public.jobs; DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.accounts; UPDATE public.budgets SET name='Synthetic original';`,
          );
        }
      });
});
