import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { synchronizedSql } from "./database-race.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  job,
  token,
  remember,
  refuse,
} from "./backup-snapshot-fixture.js";
import { createPortableCryptoFixture } from "../../packages/platform/tests/portable-crypto-fixture.js";
import { prepareSnapshotPart } from "../../packages/platform/src/server/backup-part-preparation.js";
import {
  createSnapshotUploadDescriptor,
  snapshotUploadDescriptorSchema,
} from "../../packages/core/src/backup-upload.js";

const partId = id(90);
const argumentsSql = `'${job}','${token}',1`;
const context = `eb_private.fn_backup_upload_context(${argumentsSql})`;
const descriptor = "current_setting('synthetic.upload')::jsonb";
const reserve = (value = descriptor) =>
  `eb_private.fn_backup_upload_reserve(${argumentsSql},${value})`;
const verify = (
  part = partId,
  size = `(${descriptor}->>'ciphertextBytes')::bigint`,
  hash = `${descriptor}->>'ciphertextSha256'`,
) =>
  `eb_private.fn_backup_upload_verify(${argumentsSql},'${part}',${size},${hash})`;
const abandon = (part = partId) =>
  `eb_private.fn_backup_upload_abandon(${argumentsSql},'${part}')`;
const rememberPart = `SELECT set_config('synthetic.upload',(SELECT jsonb_build_object('id','${partId}','generationId',p->'generationId',
  'entity',p->'entity','offset',p->'offset','rows',p->'rows','start',jsonb_build_object('row',1,'byte',0),'next',p->'next',
  'plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256','ciphertextBytes',184+(p->>'byteCount')::bigint+16*(((p->>'byteCount')::bigint+65535)/65536),
  'ciphertextSha256',repeat('a',64)) FROM (SELECT eb_private.fn_backup_snapshot_read(${argumentsSql},1,0,4194304) AS p) q)::text,true);`;
const counts = `SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_upload_progress),(SELECT count(*) FROM eb_private.backup_upload_parts));`;
const minimalContext = z.object({
  state: z.literal("upload-context"),
  generationId: z.string(),
  rowCount: z.number(),
  byteCount: z.number(),
  material: z.object({ recipient: z.string() }),
  cursor: z.object({ row: z.number(), byte: z.number() }).nullable(),
  offsets: z.record(z.string(), z.number()),
  partCount: z.number(),
  completedRows: z.number(),
  completedBytes: z.number(),
});

describe("durable private hosted upload receipts", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const parse = (value: string): unknown =>
    JSON.parse(value.split("\n").at(-1) ?? "");
  const run = (body: string) =>
    sql(`BEGIN; ${seed} ${remember} ${rememberPart} ${body} ROLLBACK;`).then(
      parse,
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

  it("returns captured metadata and initial progress without creating staging or changing pointers", async () => {
    const value = await run(
      `UPDATE eb_private.budget_recovery_keys SET recipient='age1${"p".repeat(58)}'; SELECT ${context};`,
    );
    expect(value).toMatchObject({
      state: "upload-context",
      sourceId: budget,
      rowCount: 2,
      imageCount: 0,
      contents: { budget: 1, "budget-guard": 1 },
      material: { recipient: "age1" + "q".repeat(58) },
      cursor: { row: 1, byte: 0 },
      partCount: 0,
      completedRows: 0,
      completedBytes: 0,
      pending: null,
      offsets: {},
    });
    expect(await run(`SELECT ${context}; ${counts}`)).toEqual([0, 0]);
  });
  it("reserves once, reconciles lost replies and refuses changed ciphertext for the same opaque ID", async () => {
    const result = await run(`SELECT ${reserve()}; SELECT ${reserve()};
      ${refuse(`PERFORM ${reserve(`${descriptor}||jsonb_build_object('ciphertextSha256',repeat('b',64))`)}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      SELECT jsonb_build_object('replay',${reserve()},'pending',${reserve(`${descriptor}||jsonb_build_object('id','${id(91)}')`)},'context',${context});`);
    expect(result).toMatchObject({
      replay: { state: "upload-reserved", position: 1 },
      pending: { state: "upload-pending", descriptor: { id: partId } },
      context: {
        cursor: { row: 1, byte: 0 },
        partCount: 0,
        completedRows: 0,
        pending: { position: 1, descriptor: { id: partId } },
      },
    });
  });
  it("advances only on exact verification and replays without double counting", async () => {
    const result =
      await run(`SELECT ${reserve()}; SELECT ${verify()}; SELECT ${verify()};
      SELECT jsonb_build_object('receipt',${reserve()},'context',${context},'abandonVerified',${abandon()},'current',(SELECT count(*) FROM public.backup_current));`);
    expect(result).toMatchObject({
      receipt: { state: "upload-verified", position: 1 },
      abandonVerified: { state: "upload-verified" },
      current: 0,
      context: {
        partCount: 1,
        completedRows: 1,
        cursor: { row: 2, byte: 0 },
        pending: null,
      },
    });
  });
  it("keeps abandoned objects addressable while retrying with a new immutable identity", async () => {
    const result =
      await run(`SELECT ${reserve()}; SELECT ${abandon()}; SELECT ${abandon()};
      SELECT ${reserve(`${descriptor}||jsonb_build_object('id','${id(91)}','ciphertextSha256',repeat('b',64))`)};
      SELECT jsonb_build_object('old',${reserve()},'late',${verify()},'context',${context},'objects',(SELECT count(*) FROM eb_private.backup_upload_parts));`);
    expect(result).toMatchObject({
      old: { state: "upload-abandoned" },
      late: { state: "upload-abandoned" },
      objects: 2,
      context: {
        partCount: 0,
        cursor: { row: 1, byte: 0 },
        pending: {
          position: 1,
          descriptor: { id: id(91), ciphertextSha256: "b".repeat(64) },
        },
      },
    });
  });
  it("validates strict descriptor shapes and exact own-format ciphertext sizes", async () => {
    const changes: unknown[] = [
      { id: "bad" },
      { generationId: "bad" },
      { entity: "attribution" },
      { entity: 1 },
      { offset: -1 },
      { offset: Number.MAX_SAFE_INTEGER },
      { rows: 2049 },
      { rows: "1" },
      { plaintextBytes: 0 },
      { plaintextBytes: 4194305 },
      { ciphertextBytes: 200 },
      { ciphertextBytes: 4195513 },
      { ciphertextBytes: 1234 },
      { plaintextSha256: "bad" },
      { ciphertextSha256: null },
      { start: { row: 0, byte: 0 } },
      { next: { row: 1, byte: -1 } },
      { extra: true },
    ];
    for (const change of changes)
      expect(
        await run(
          `${refuse(`PERFORM ${reserve(`${descriptor}||${json(change)}`)}`, "22023", "EB_INVALID_INPUT")} ${counts}`,
        ),
      ).toEqual([0, 0]);
    for (const value of ["NULL", "'null'::jsonb", "'{}'::jsonb"])
      expect(
        await run(
          `${refuse(`PERFORM ${reserve(value)}`, "22023", "EB_INVALID_INPUT")} ${counts}`,
        ),
      ).toEqual([0, 0]);
  });
  it("checks actual immutable source bytes and cursor continuity before recording a reservation", async () => {
    for (const change of [
      { generationId: id(99) },
      { entity: "account" },
      { offset: 1 },
      { rows: 2 },
      { next: null },
      { plaintextSha256: "b".repeat(64) },
    ])
      expect(
        await run(
          `${refuse(`PERFORM ${reserve(`${descriptor}||${json(change)}`)}`, "22023", "EB_INVALID_INPUT")} ${counts}`,
        ),
      ).toEqual([0, 0]);
    for (const start of [
      { row: 2, byte: 0 },
      { row: 1, byte: 1 },
    ])
      expect(
        await run(
          `${refuse(`PERFORM ${reserve(`${descriptor}||${json({ start })}`)}`, "55000", "EB_BACKUP_CURSOR_CONFLICT")} ${counts}`,
        ),
      ).toEqual([0, 0]);
  });
  it("refuses unverifiable storage receipts and never advances on missing parts", async () => {
    for (const [size, hash] of [
      ["NULL", "NULL"],
      ["1", `${descriptor}->>'ciphertextSha256'`],
      [`(${descriptor}->>'ciphertextBytes')::bigint`, "repeat('b',64)"],
    ])
      expect(
        await run(
          `SELECT ${reserve()}; ${refuse(`PERFORM ${verify(partId, size, hash)}`, "22023", "EB_INVALID_INPUT")} SELECT ${context};`,
        ),
      ).toMatchObject({
        partCount: 0,
        pending: { descriptor: { id: partId } },
      });
    expect(await run(`SELECT ${verify(id(99))};`)).toEqual({
      state: "upload-missing",
    });
    expect(await run(`SELECT ${abandon(id(99))};`)).toEqual({
      state: "upload-missing",
    });
  });
  it("requires current owner authority, membership, identity and cancellation state on every operation", async () => {
    for (const [change, state] of [
      [
        `UPDATE public.budget_access SET role='edit' WHERE user_id='${id(1)}' AND budget_id='${budget}'`,
        "denied",
      ],
      [
        `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
        "denied",
      ],
      [
        `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}'`,
        "denied",
      ],
      [
        `UPDATE public.jobs SET cancel_requested_at=clock_timestamp() WHERE id='${job}'`,
        "cancelled",
      ],
      [
        `UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 seconds',lease_expires_at=clock_timestamp()-interval '1 second' WHERE id='${job}'`,
        "lease-lost",
      ],
    ])
      for (const operation of [context, reserve(), verify(), abandon()])
        expect(
          await run(`SELECT ${reserve()}; ${change}; SELECT ${operation};`),
        ).toEqual({ state });
  });
  it("rejects old tokens and fences, missing captures and malformed attempts", async () => {
    for (const operation of [context, reserve(), verify(), abandon()]) {
      expect(
        await run(
          `SELECT ${operation.replace(argumentsSql, `'${job}','${id(99)}',1`)};`,
        ),
      ).toEqual({ state: "lease-lost" });
      expect(
        await run(
          `SELECT ${operation.replace(argumentsSql, `'${job}','${token}',2`)};`,
        ),
      ).toEqual({ state: "lease-lost" });
      expect(
        await run(
          `DELETE FROM public.backup_generations; SELECT ${operation};`,
        ),
      ).toEqual({ state: "capture-required" });
      expect(
        await run(
          `DELETE FROM public.job_attempts; ${refuse(`PERFORM ${operation}`, "22023", "EB_INVALID_INPUT")} ${counts}`,
        ),
      ).toEqual([0, 0]);
    }
  });
  it("preserves the heartbeat ordering invariant while testing expired leases", async () => {
    expect(
      await run(`DO $test$ DECLARE constraint_name text; BEGIN
      BEGIN UPDATE public.jobs SET lease_expires_at=heartbeat_at-interval '1 second';
      EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS constraint_name=CONSTRAINT_NAME;
        IF constraint_name='ck_jobs_lease' THEN RETURN; END IF; RAISE; END;
      RAISE EXCEPTION 'Expected lease ordering refusal'; END $test$; SELECT to_jsonb(true);`),
    ).toBe(true);
  });
  it("binds captured scope and actor, rejects malformed jobs and closes nonpending generations", async () => {
    for (const change of [
      `UPDATE public.jobs SET actor_id='${id(4)}'`,
      `UPDATE eb_private.backup_snapshots SET budget_id='${id(99)}'`,
    ])
      expect(
        await run(
          `${change}; ${refuse(`PERFORM ${context}`, "55000", "EB_SNAPSHOT_INVALID")} SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
    for (const change of [
      "UPDATE public.jobs SET kind='search.prepare'",
      "UPDATE public.jobs SET parameters='{\"unexpected\":true}'",
    ])
      expect(
        await run(
          `${change}; ${refuse(`PERFORM ${context}`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
    expect(
      await run(`INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at)
      VALUES('${id(95)}','${budget}','archive-part','confirmed','application/octet-stream',repeat('a',64),300,clock_timestamp());
      UPDATE public.backup_generations SET state='verified',verified_at=clock_timestamp(),manifest_object_id='${id(95)}',manifest_sha256=repeat('a',64);
      SELECT ${context};`),
    ).toEqual({ state: "generation-closed" });
  });
  for (const operation of ["reserve", "verify", "abandon"] as const)
    it(`rolls back ${operation} when the lease expires during durable writes`, async () => {
      const statement =
        operation === "reserve"
          ? reserve()
          : operation === "verify"
            ? verify()
            : abandon();
      const result =
        await run(`${operation === "reserve" ? "" : `SELECT ${reserve()};`}
        CREATE FUNCTION pg_temp.synthetic_upload_delay() RETURNS trigger LANGUAGE plpgsql AS $delay$
        BEGIN PERFORM pg_sleep(0.4); RETURN NEW; END $delay$;
        CREATE TRIGGER synthetic_upload_delay BEFORE ${operation === "reserve" ? "INSERT" : "UPDATE"} ON eb_private.backup_upload_parts
          FOR EACH ROW EXECUTE FUNCTION pg_temp.synthetic_upload_delay();
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SELECT set_config('synthetic.expired.result',${statement}::text,true);
        SELECT jsonb_build_object('result',current_setting('synthetic.expired.result')::jsonb,
          'progress',(SELECT count(*) FROM eb_private.backup_upload_progress),
          'parts',(SELECT count(*) FROM eb_private.backup_upload_parts),
          'states',(SELECT jsonb_agg(state) FROM eb_private.backup_upload_parts),
          'completed',(SELECT sum(completed_rows) FROM eb_private.backup_upload_progress));`);
      expect(result).toEqual({
        result: { state: "lease-lost" },
        progress: operation === "reserve" ? 0 : 1,
        parts: operation === "reserve" ? 0 : 1,
        states: operation === "reserve" ? null : ["reserved"],
        completed: operation === "reserve" ? null : 0,
      });
    });
  it("withholds captured metadata when authorization work outlives the lease", async () => {
    expect(
      await run(`CREATE OR REPLACE FUNCTION eb_private.fn_identity_active(target_user_id uuid) RETURNS boolean
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $delay$
      BEGIN PERFORM pg_sleep(0.4); RETURN EXISTS(SELECT 1 FROM public.users u JOIN auth.users a ON a.id=u.id WHERE u.id=target_user_id
        AND u.disabled_at IS NULL AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp())); END $delay$;
      UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds'; SELECT ${context};`),
    ).toEqual({ state: "lease-lost" });
  });
  it("keeps all upload operations and tables inaccessible to browser and service roles", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      for (const operation of [
        `PERFORM ${context}`,
        `PERFORM ${reserve()}`,
        `PERFORM ${verify()}`,
        `PERFORM ${abandon()}`,
        "PERFORM 1 FROM eb_private.backup_upload_parts",
        "DELETE FROM eb_private.backup_upload_progress",
      ])
        expect(
          await run(`SET LOCAL ROLE ${role}; DO $denied$ BEGIN BEGIN ${operation};
          EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Expected private upload refusal'; END $denied$;
          SELECT to_jsonb(true);`),
        ).toBe(true);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes competing opaque reservations at ${isolation}`, async () => {
      await sql(`BEGIN; ${seed} ${remember} ${rememberPart} COMMIT;`);
      try {
        const value = parse(
          await sql(`BEGIN; ${rememberPart} SELECT ${descriptor}; COMMIT;`),
        );
        const original = snapshotUploadDescriptorSchema.parse(value);
        const results = await synchronizedSql(
          database,
          isolation,
          [original, { ...original, id: id(91) }].map((value) => ({
            prepare: "",
            run: `DO $attempt$ BEGIN PERFORM set_config('synthetic.upload.race',${reserve(json(value))}::text,true);
          EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.upload.race','{"state":"retry"}',true); END $attempt$;
          SELECT current_setting('synthetic.upload.race')`,
          })),
        );
        const states = results.map(
          (value) =>
            z
              .object({
                state: z.enum(["upload-reserved", "upload-pending", "retry"]),
              })
              .parse(JSON.parse(value)).state,
        );
        expect(
          states.filter((state) => state === "upload-reserved"),
        ).toHaveLength(1);
        expect(
          parse(
            await sql(
              "SELECT to_jsonb(count(*)) FROM eb_private.backup_upload_parts;",
            ),
          ),
        ).toBe(1);
      } finally {
        await sql(
          "DELETE FROM public.backup_generations; DELETE FROM public.job_attempts; DELETE FROM public.jobs; DELETE FROM eb_private.budget_recovery_keys;",
        );
      }
    });
  it("rechecks expiry before returning replay, pending or missing-part metadata", async () => {
    for (const operation of [
      reserve(),
      reserve(`${descriptor}||jsonb_build_object('id','${id(91)}')`),
      verify(),
      abandon(),
      verify(id(99)),
      abandon(id(99)),
    ]) {
      expect(
        await run(`SELECT ${reserve()};
        ALTER FUNCTION eb_private.fn_backup_upload_authorize(uuid,uuid,bigint) RENAME TO synthetic_upload_authorize;
        CREATE FUNCTION eb_private.fn_backup_upload_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$
        DECLARE result jsonb; BEGIN result:=eb_private.synthetic_upload_authorize(target_job,token,fence_value);
          PERFORM pg_sleep(0.4); RETURN result; END $delay$;
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds'; SELECT ${operation};`),
      ).toEqual({ state: "lease-lost" });
    }
  });
  it("reserves eight full reader batches while leaving later records resumable", async () => {
    const result = await sql(`BEGIN; ${seed}
      INSERT INTO public.accounts(budget_id,name,balance,type) SELECT '${budget}','Synthetic bounded '||n,n,'checking' FROM generate_series(1,2050) n;
      ${remember}
      SELECT set_config('synthetic.upload',(SELECT jsonb_build_object('id','${partId}','generationId',generation_id,'entity','account','offset',0,'rows',2048,
        'start',jsonb_build_object('row',1,'byte',0),'next',jsonb_build_object('row',2049,'byte',0),'plaintextBytes',size,'plaintextSha256',hash,
        'ciphertextBytes',184+size+16*((size+65535)/65536),'ciphertextSha256',repeat('a',64)) FROM (
          SELECT generation_id,sum(byte_size)::bigint AS size,encode(sha256(convert_to(string_agg(payload,'' ORDER BY ordinal),'UTF8')),'hex') AS hash
          FROM eb_private.backup_snapshot_rows WHERE ordinal<=2048 GROUP BY generation_id) q)::text,true);
      SELECT ${reserve()}; SELECT ${verify()}; SELECT ${context}; ROLLBACK;`);
    expect(parse(result)).toMatchObject({
      partCount: 1,
      completedRows: 2048,
      cursor: { row: 2049, byte: 0 },
      rowCount: 2052,
      pending: null,
    });
  });
  it("resumes an oversized retained record through a zero-completion 4 MiB receipt", async () => {
    const result = await sql(`BEGIN; ${seed}
      INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
        VALUES('${budget}','synthetic-upload-large','manual','JPY',jsonb_build_object('value',repeat('x',5*1024*1024)));
      ${remember}
      DO $test$ DECLARE source jsonb; piece jsonb; receipt jsonb; reservation jsonb; amount bigint; found_fragment boolean:=false; count_parts integer:=0;
      BEGIN LOOP
        source:=${context}; EXIT WHEN source->'cursor'='null'::jsonb;
        piece:=eb_private.fn_backup_snapshot_read(${argumentsSql},(source->'cursor'->>'row')::bigint,(source->'cursor'->>'byte')::bigint,4194304);
        amount:=(piece->>'byteCount')::bigint;
        receipt:=jsonb_build_object('id',public.fn_uuid_v7(),'generationId',piece->'generationId','entity',piece->'entity','offset',piece->'offset','rows',piece->'rows',
          'start',source->'cursor','next',piece->'next','plaintextBytes',amount,'plaintextSha256',piece->'sha256',
          'ciphertextBytes',184+amount+16*((amount+65535)/65536),'ciphertextSha256',repeat('a',64));
        reservation:=eb_private.fn_backup_upload_reserve(${argumentsSql},receipt);
        IF reservation->>'state'<>'upload-reserved' THEN RAISE EXCEPTION 'Expected bounded reservation'; END IF;
        PERFORM eb_private.fn_backup_upload_verify(${argumentsSql},(receipt->>'id')::uuid,(receipt->>'ciphertextBytes')::bigint,receipt->>'ciphertextSha256');
        IF amount=4194304 AND piece->>'rows'='0' THEN found_fragment:=true; END IF;
        count_parts:=count_parts+1; IF count_parts>5 THEN RAISE EXCEPTION 'Unexpected continuation'; END IF;
      END LOOP;
      PERFORM set_config('synthetic.large.receipts',jsonb_build_object('fragment',found_fragment,'parts',count_parts,'source',source)::text,true);
      END $test$;
      SELECT current_setting('synthetic.large.receipts')::jsonb; ROLLBACK;`);
    expect(parse(result)).toMatchObject({
      fragment: true,
      parts: 4,
      source: { partCount: 4, completedRows: 3, rowCount: 3, cursor: null },
    });
  });
  it("composes actual captured context, bounded preparation, encrypted reservations and verified terminal progress", async () => {
    const crypto = await createPortableCryptoFixture();
    await sql(`BEGIN; ${seed} UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';
      UPDATE eb_private.budget_recovery_keys SET key_id=(${json(crypto.material)}->>'keyId')::uuid,
      recipient=${json(crypto.material)}->>'recipient',encrypted_identity=${json(crypto.material)}->>'encryptedIdentity';
      INSERT INTO public.accounts(budget_id,name,balance,type) SELECT '${budget}','Synthetic upload '||n,n,'checking' FROM generate_series(1,500) n;
      ${remember} COMMIT;`);
    try {
      let parts = 0;
      for (;;) {
        const source = minimalContext.parse(
          parse(await sql(`SELECT ${context};`)),
        );
        if (source.cursor === null) {
          expect(source).toMatchObject({
            partCount: 3,
            completedRows: 502,
            completedBytes: source.byteCount,
          });
          break;
        }
        const result = await prepareSnapshotPart(
          {
            claim: { jobId: job, claimToken: token, claimFence: 1 },
            snapshot: {
              generationId: source.generationId,
              recipient: source.material.recipient,
              rowCount: source.rowCount,
              cursor: source.cursor,
              offsets: source.offsets,
              limitBytes: 4194304,
            },
          },
          {
            read: async (request) =>
              parse(
                await sql(
                  `SELECT eb_private.fn_backup_snapshot_read(${argumentsSql},${request.cursor.row},${request.cursor.byte},${request.limitBytes});`,
                ),
              ),
          },
          new AbortController().signal,
        );
        if (result.state !== "prepared")
          throw new Error("Synthetic preparation failed");
        const value = createSnapshotUploadDescriptor(
          id(1000 + parts),
          result.assembly,
          result.encrypted,
        );
        expect(snapshotUploadDescriptorSchema.parse(value)).toEqual(value);
        expect(
          parse(await sql(`SELECT ${reserve(json(value))};`)),
        ).toMatchObject({
          state: "upload-reserved",
          descriptor: value,
          position: parts + 1,
        });
        const recovered = await crypto.recoverSummary(
          result.encrypted.ciphertext,
        );
        expect(recovered).toEqual({
          bytes: value.plaintextBytes,
          sha256: value.plaintextSha256,
        });
        expect(
          parse(
            await sql(
              `SELECT ${verify(value.id, String(result.encrypted.ciphertextBytes), `'${result.encrypted.ciphertextSha256}'`)};`,
            ),
          ),
        ).toMatchObject({ state: "upload-verified", position: parts + 1 });
        parts++;
        expect(parts).toBeLessThan(5);
      }
      expect(
        parse(
          await sql(
            "SELECT jsonb_build_object('current',(SELECT count(*) FROM public.backup_current),'states',(SELECT jsonb_agg(state) FROM public.backup_generations));",
          ),
        ),
      ).toEqual({ current: 0, states: ["pending"] });
    } finally {
      await sql(
        "DELETE FROM public.backup_generations; DELETE FROM public.job_attempts; DELETE FROM public.jobs; DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.accounts;",
      );
    }
  });
});
