import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  decodeSnapshotPart,
  snapshotPartSchema,
  type SnapshotCursor,
} from "../../packages/core/src/backup-snapshot.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { prepareSnapshotPart } from "../../packages/platform/src/server/backup-part-preparation.js";
import { createPortableCryptoFixture } from "../../packages/platform/tests/portable-crypto-fixture.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  accountSeed,
  job,
  token,
  seed,
  remember,
  refuse,
} from "./backup-snapshot-fixture.js";

const partSchema = snapshotPartSchema;
const read = (
  row: number | string = 1,
  byte: number | string = 0,
  limit: number | string = 4194304,
  lease = token,
  fence = 1,
) =>
  `eb_private.fn_backup_snapshot_read('${job}','${lease}',${fence},${row},${byte},${limit})`;
const digest = (expression: string) => `encode(sha256(${expression}),'hex')`;

describe("bounded immutable snapshot byte reads", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const parse = (value: string): unknown =>
    JSON.parse(value.split("\n").at(-1) ?? "");
  const run = (body: string) =>
    sql(`BEGIN; ${seed} ${body} ROLLBACK;`).then(parse);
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

  it("reconstructs exact scoped entity bytes with a 256-record work bound and complete cursors", async () => {
    const cryptoFixture = await createPortableCryptoFixture();
    await sql(`BEGIN; ${seed}
      UPDATE eb_private.budget_recovery_keys SET key_id=(${json(cryptoFixture.material)}->>'keyId')::uuid,
        recipient=${json(cryptoFixture.material)}->>'recipient',encrypted_identity=${json(cryptoFixture.material)}->>'encryptedIdentity';
      INSERT INTO public.accounts(budget_id,name,balance,type) SELECT '${budget}','Synthetic '||n,n,'checking' FROM generate_series(1,500) n;
      ${remember} COMMIT;`);
    try {
      const expected = z
        .record(
          z.string(),
          z.strictObject({
            rows: z.number(),
            bytes: z.number(),
            sha256: z.string(),
          }),
        )
        .parse(
          parse(
            await sql(`
        SELECT jsonb_object_agg(entity,jsonb_build_object('rows',rows,'bytes',bytes,'sha256',sha256)) FROM (
          SELECT entity,count(*) AS rows,sum(byte_size) AS bytes,${digest("convert_to(string_agg(payload,'' ORDER BY ordinal),'UTF8')")} AS sha256
          FROM eb_private.backup_snapshot_rows GROUP BY entity) q;`),
          ),
        );
      const hashes = new Map<string, ReturnType<typeof createHash>>();
      const counts = new Map<string, number>(),
        sizes = new Map<string, number>();
      let cursor: SnapshotCursor | null = { row: 1, byte: 0 };
      let generation: string | undefined;
      let parts = 0;
      while (cursor !== null) {
        const part = partSchema.parse(
          parse(await sql(`SELECT ${read(cursor.row, cursor.byte)};`)),
        );
        const bytes = Buffer.from(part.bytes, "base64");
        const verified = await decodeSnapshotPart(part, {
          generationId: generation ?? part.generationId,
          recipient: cryptoFixture.material.recipient,
          rowCount: 502,
          cursor,
          limitBytes: 4194304,
          offsets: Object.fromEntries(sizes),
        });
        expect(Buffer.from(verified.bytes).equals(bytes)).toBe(true);
        expect(
          await cryptoFixture.encryptAndRecover(verified.bytes),
        ).toMatchObject({ matches: true, plaintextSha256: part.sha256 });
        expect(bytes.toString("base64")).toBe(part.bytes);
        expect(bytes.byteLength).toBe(part.byteCount);
        expect(part.offset).toBe(sizes.get(part.entity) ?? 0);
        expect(part.rows).toBe(bytes.filter((byte) => byte === 10).length);
        expect(part.recipient).toBe(cryptoFixture.material.recipient);
        if (generation !== undefined)
          expect(part.generationId).toBe(generation);
        generation = part.generationId;
        if (parts === 0)
          expect(part).toMatchObject({
            entity: "account",
            rows: 256,
            next: { row: 257, byte: 0 },
          });
        const hash = hashes.get(part.entity) ?? createHash("sha256");
        hash.update(bytes);
        hashes.set(part.entity, hash);
        counts.set(part.entity, (counts.get(part.entity) ?? 0) + part.rows);
        sizes.set(part.entity, (sizes.get(part.entity) ?? 0) + bytes.length);
        cursor = part.next;
        parts++;
        expect(parts).toBeLessThan(10);
      }
      expect(parts).toBe(4);
      for (const [entity, value] of Object.entries(expected))
        expect({
          rows: counts.get(entity),
          bytes: sizes.get(entity),
          sha256: hashes.get(entity)?.digest("hex"),
        }).toEqual(value);
      // The production coordinator merges same-entity reads, then rereads lookahead.
      cursor = { row: 1, byte: 0 };
      const offsets: Partial<Record<keyof typeof expected, number>> = {};
      let preparedCount = 0,
        reads = 0;
      const signal = new AbortController().signal;
      while (cursor !== null) {
        const result = await prepareSnapshotPart(
          {
            claim: { jobId: job, claimToken: token, claimFence: 1 },
            snapshot: {
              generationId: generation,
              recipient: cryptoFixture.material.recipient,
              rowCount: 502,
              cursor,
              limitBytes: 4194304,
              offsets,
            },
          },
          {
            read: async (request) => {
              reads++;
              return parse(
                await sql(
                  `SELECT ${read(request.cursor.row, request.cursor.byte, request.limitBytes, request.claimToken, request.claimFence)};`,
                ),
              );
            },
          },
          signal,
        );
        if (result.state !== "prepared" || result.assembly.entity === null)
          throw new Error("Synthetic preparation did not complete");
        const expectedPart = expected[result.assembly.entity]!;
        expect({
          rows: result.assembly.rows,
          bytes: result.encrypted.plaintextBytes,
          sha256: result.encrypted.plaintextSha256,
        }).toEqual(expectedPart);
        expect(
          await cryptoFixture.recoverSummary(result.encrypted.ciphertext),
        ).toEqual({ bytes: expectedPart.bytes, sha256: expectedPart.sha256 });
        offsets[result.assembly.entity] = result.assembly.bytes;
        cursor = result.assembly.next;
        preparedCount++;
        expect(preparedCount).toBeLessThan(5);
      }
      expect(preparedCount).toBe(3);
      expect(reads).toBe(6);
    } finally {
      await sql(
        "DELETE FROM public.backup_generations; DELETE FROM public.job_attempts; DELETE FROM public.jobs; DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.accounts;",
      );
    }
  });

  it("reads a record over 4 MiB in exact resumable fragments without imposing a row quota", async () => {
    const result = z
      .strictObject({
        first: z.record(z.string(), z.unknown()),
        second: z.record(z.string(), z.unknown()),
        matches: z.boolean(),
      })
      .parse(
        await run(`
      INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
        VALUES('${budget}','synthetic-large','manual','JPY',jsonb_build_object('value',repeat('x',5*1024*1024)));
      ${remember}
      DO $test$ DECLARE position bigint; first jsonb; second jsonb; original bytea; combined bytea; BEGIN
        SELECT ordinal,convert_to(payload,'UTF8') INTO position,original FROM eb_private.backup_snapshot_rows WHERE entity='import-batch';
        first:=eb_private.fn_backup_snapshot_read('${job}','${token}',1,position,0,4194304);
        second:=eb_private.fn_backup_snapshot_read('${job}','${token}',1,(first->'next'->>'row')::bigint,(first->'next'->>'byte')::bigint,4194304);
        combined:=decode(first->>'bytes','base64')||decode(second->>'bytes','base64');
        PERFORM set_config('synthetic.large',jsonb_build_object('first',first-'bytes','second',second-'bytes','matches',sha256(combined)=sha256(original))::text,true);
      END $test$;
      SELECT current_setting('synthetic.large')::jsonb;`),
      );
    expect(result.first).toMatchObject({
      state: "snapshot-part",
      entity: "import-batch",
      offset: 0,
      rows: 0,
      byteCount: 4194304,
      next: { byte: 4194304 },
    });
    expect(result.second).toMatchObject({
      state: "snapshot-part",
      entity: "import-batch",
      offset: 4194304,
      rows: 1,
      next: null,
    });
    expect(result.matches).toBe(true);
  });

  it("preserves multibyte UTF-8 when a byte boundary splits a character", async () => {
    expect(
      await run(`${accountSeed} UPDATE public.accounts SET description='prefix 🥑 suffix' WHERE id='${account}'; ${remember}
      DO $test$ DECLARE original bytea; boundary integer; first jsonb; second jsonb; BEGIN
        SELECT convert_to(payload,'UTF8') INTO original FROM eb_private.backup_snapshot_rows WHERE entity='account';
        boundary:=position(convert_to('🥑','UTF8') IN original);
        first:=${read(1, 0, "boundary")}; second:=${read(1, "boundary")};
        PERFORM set_config('synthetic.utf8',jsonb_build_array(first->'rows',second->'rows',
          get_byte(decode(first->>'bytes','base64'),boundary-1),get_byte(decode(second->>'bytes','base64'),0),
          decode(first->>'bytes','base64')||decode(second->>'bytes','base64')=original)::text,true);
      END $test$; SELECT current_setting('synthetic.utf8')::jsonb;`),
    ).toEqual([0, 1, 240, 159, true]);
  });

  it("returns immutable rows and the captured recipient after live edits, deletion and key changes", async () => {
    const result = partSchema.parse(
      await run(`${accountSeed} ${remember}
      UPDATE public.accounts SET name='Later name',balance=0 WHERE id='${account}'; DELETE FROM public.accounts WHERE id='${account}';
      UPDATE eb_private.budget_recovery_keys SET recipient='age1${"p".repeat(58)}'; SELECT ${read()};`),
    );
    expect(
      JSON.parse(Buffer.from(result.bytes, "base64").toString("utf8")),
    ).toMatchObject({ name: "Synthetic exact", balance: "9007199254740991" });
    expect(result.recipient).toBe("age1" + "q".repeat(58));
  });

  it("rejects malformed limits and cursors, including a row-end byte offset", async () => {
    for (const [row, byte, limit] of [
      [0, 0, 10],
      [1, -1, 10],
      [1, 0, 0],
      [1, 0, 4194305],
      ["NULL", 0, 10],
      [1, "NULL", 10],
      [1, 0, "NULL"],
      [9007199254740992, 0, 10],
      [1, 9007199254740992, 10],
      [99, 0, 10],
      [
        1,
        "(SELECT byte_size FROM eb_private.backup_snapshot_rows WHERE ordinal=1)",
        10,
      ],
    ])
      expect(
        await run(
          `${remember} ${refuse(`PERFORM ${read(row, byte, limit)}`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
  });
  it("requires capture and handles cancellation without returning plaintext", async () => {
    expect(await run(`SELECT ${read()};`)).toEqual({
      state: "capture-required",
    });
    expect(
      await run(
        `${remember} UPDATE public.jobs SET cancel_requested_at=clock_timestamp(); SELECT ${read()};`,
      ),
    ).toEqual({ state: "cancelled" });
  });
  it("rejects stale tokens, fences and expired leases", async () => {
    expect(
      await run(
        `${remember} SELECT jsonb_build_array(${read(1, 0, 10, id(99))},${read(1, 0, 10, token, 2)});`,
      ),
    ).toEqual([{ state: "lease-lost" }, { state: "lease-lost" }]);
    expect(
      await run(
        `${remember} UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute'; SELECT ${read()};`,
      ),
    ).toEqual({ state: "lease-lost" });
  });
  it("withholds bytes if the lease expires after the initial fence check", async () => {
    expect(
      await run(`${remember}
      CREATE OR REPLACE FUNCTION eb_private.fn_identity_active(target_user_id uuid) RETURNS boolean
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $delay$
      BEGIN PERFORM set_config('synthetic.reader.delayed','true',true); PERFORM pg_sleep(0.8);
        RETURN EXISTS(SELECT 1 FROM public.users u JOIN auth.users a ON a.id=u.id WHERE u.id=target_user_id
          AND u.disabled_at IS NULL AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp()));
      END $delay$;
      UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '400 milliseconds';
      SELECT set_config('synthetic.reader.delayed','false',true);
      SELECT set_config('synthetic.reader.result',${read()}::text,true);
      SELECT jsonb_build_array(current_setting('synthetic.reader.result')::jsonb,current_setting('synthetic.reader.delayed')::boolean);`),
    ).toEqual([{ state: "lease-lost" }, true]);
  });
  for (const change of [
    `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}'`,
    `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}'`,
    `UPDATE public.jobs SET actor_id='${id(5)}'`,
  ])
    it(`rechecks current read authority: ${change.split(" ")[1]}`, async () => {
      expect(await run(`${remember} ${change}; SELECT ${read()};`)).toEqual({
        state: "denied",
      });
    });
  it("rejects mismatched attempts, kind and parameters", async () => {
    for (const change of [
      "DELETE FROM public.job_attempts",
      "UPDATE public.jobs SET kind='search.prepare'",
      "UPDATE public.jobs SET parameters='{\"unexpected\":true}'",
    ])
      expect(
        await run(
          `${remember} ${change}; ${refuse(`PERFORM ${read()}`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(true);`,
        ),
      ).toBe(true);
  });
  it("binds the captured actor and budget to the durable job", async () => {
    expect(
      await run(`${remember} UPDATE public.jobs SET actor_id='${id(4)}';
      ${refuse(`PERFORM ${read()}`, "55000", "EB_SNAPSHOT_INVALID")} SELECT to_jsonb(true);`),
    ).toBe(true);
    expect(
      await run(`${remember} INSERT INTO public.budgets(id,name,currency) VALUES('${id(91)}','Other owned','JPY');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(91)}','${id(1)}','owner');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${id(91)}');
      UPDATE public.jobs SET scope_id='${id(91)}';
      ${refuse(`PERFORM ${read()}`, "55000", "EB_SNAPSHOT_INVALID")} SELECT to_jsonb(true);`),
    ).toBe(true);
  });
  it("keeps the reader inaccessible to client and service roles", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await run(`${remember} SET LOCAL ROLE ${role};
        DO $denied$ BEGIN BEGIN PERFORM ${read()}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Expected private reader refusal'; END $denied$;
        SELECT to_jsonb(true);`),
      ).toBe(true);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const)
    it(`serializes current owner reads against revocation at ${isolation}`, async () => {
      await sql(`BEGIN; ${seed} ${remember} COMMIT;`);
      try {
        const results = await synchronizedSql(database, isolation, [
          {
            prepare: "",
            run: `DO $attempt$ BEGIN PERFORM set_config('synthetic.reader.race',${read()}::text,true);
            EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.reader.race','{"state":"retry"}',true); END $attempt$;
            SELECT current_setting('synthetic.reader.race')`,
          },
          {
            prepare: "",
            run: `DO $attempt$ BEGIN UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}';
            EXCEPTION WHEN serialization_failure THEN NULL; END $attempt$; SELECT 'revocation-attempt'`,
          },
        ]);
        const observed = z
          .object({ state: z.enum(["snapshot-part", "denied", "retry"]) })
          .parse(JSON.parse(results[0] ?? ""));
        expect(observed.state).toBeDefined();
        await sql(
          `UPDATE public.budget_access SET role='view' WHERE user_id='${id(1)}';`,
        );
        expect(parse(await sql(`SELECT ${read()};`))).toEqual({
          state: "denied",
        });
      } finally {
        await sql(`DELETE FROM public.backup_generations; DELETE FROM public.job_attempts; DELETE FROM public.jobs; DELETE FROM eb_private.budget_recovery_keys;
          UPDATE public.budget_access SET role='owner' WHERE user_id='${id(1)}';`);
      }
    });
});
