import { synchronizedSql } from "./database-race.js";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { seed, job, token, refuse } from "./backup-snapshot-fixture.js";
import {
  hostedCatalogPageSchema,
  hostedCatalogManifestSchema,
} from "../../packages/core/src/backup-catalog.js";
import { createPortableCryptoFixture } from "../../packages/platform/tests/portable-crypto-fixture.js";
import { encryptPortableBytes } from "../../packages/platform/src/portable-encryption.js";
const args = `'${job}','${token}',1`;
const prepare = `eb_private.fn_backup_catalog_prepare(${args})`;
const workSchema = z.strictObject({
  state: z.enum([
    "catalog-prepared",
    "catalog-reserved",
    "catalog-verified",
    "catalog-abandoned",
  ]),
  id: z.uuid(),
  generationId: z.uuid(),
  position: z.number(),
  recipient: z.string(),
  plaintextBytes: z.number(),
  plaintextSha256: z.string(),
  ciphertextBytes: z.number().nullable(),
  ciphertextSha256: z.string().nullable(),
  bytes: z.string().nullable(),
});
const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const drain = `DO $drain$ DECLARE cursor_value jsonb:=jsonb_build_object('row',1,'byte',0); p jsonb; d jsonb; result jsonb;
BEGIN LOOP
  p:=eb_private.fn_backup_snapshot_read(${args},(cursor_value->>'row')::bigint,(cursor_value->>'byte')::bigint,4194304);
  IF p->>'state'<>'snapshot-part' THEN RAISE EXCEPTION 'Synthetic source read failed'; END IF;
  d:=jsonb_build_object('id',public.fn_uuid_v7(),'generationId',p->'generationId','entity',p->'entity','offset',p->'offset',
    'rows',p->'rows','start',cursor_value,'next',p->'next','plaintextBytes',p->'byteCount','plaintextSha256',p->'sha256',
    'ciphertextBytes',184+(p->>'byteCount')::bigint+16*(((p->>'byteCount')::bigint+65535)/65536),'ciphertextSha256',repeat('a',64));
  result:=eb_private.fn_backup_upload_reserve(${args},d);
  IF result->>'state'<>'upload-reserved' THEN RAISE EXCEPTION 'Synthetic source reserve failed'; END IF;
  result:=eb_private.fn_backup_upload_verify(${args},(d->>'id')::uuid,(d->>'ciphertextBytes')::bigint,d->>'ciphertextSha256');
  IF result->>'state'<>'upload-verified' THEN RAISE EXCEPTION 'Synthetic source verify failed'; END IF;
  EXIT WHEN p->'next'='null'::jsonb;cursor_value:=p->'next';
END LOOP;END $drain$;`;
describe("private durable hosted catalog construction", () => {
  let database: DisposableDatabase;
  let crypto: Awaited<ReturnType<typeof createPortableCryptoFixture>>;
  const sql = (statement: string) =>
    database.sql("\\set QUIET on\n" + statement);
  const value = async (statement: string): Promise<unknown> =>
    JSON.parse((await sql(statement)).split("\n").at(-1) ?? "");
  const read = async () => workSchema.parse(await value(`SELECT ${prepare};`));
  const capture = async () => {
    await sql(`SELECT eb_private.fn_backup_snapshot_capture(${args});`);
  };
  const completeData = async () => {
    await capture();
    await sql(drain);
  };
  const reserve = (
    part: z.infer<typeof workSchema>,
    bytes = 184 +
      part.plaintextBytes +
      16 * Math.ceil(part.plaintextBytes / 65536),
    hash = "b".repeat(64),
  ) =>
    `eb_private.fn_backup_catalog_reserve(${args},'${part.id}',${bytes},'${hash}')`;
  const verify = (
    part: z.infer<typeof workSchema>,
    bytes = part.ciphertextBytes,
    hash = part.ciphertextSha256,
  ) =>
    `eb_private.fn_backup_catalog_verify(${args},'${part.id}',${bytes},'${hash}')`;
  const abandon = (part: z.infer<typeof workSchema>) =>
    `eb_private.fn_backup_catalog_abandon(${args},'${part.id}')`;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(fixture);
    crypto = await createPortableCryptoFixture();
  });
  beforeEach(async () => {
    await sql(`BEGIN;${seed}
    UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '3 minutes';
    UPDATE eb_private.budget_recovery_keys SET key_id=(${json(crypto.material)}->>'keyId')::uuid,recipient=${json(crypto.material)}->>'recipient',encrypted_identity=${json(crypto.material)}->>'encryptedIdentity';COMMIT;`);
  });
  afterEach(async () => {
    await sql(`DELETE FROM public.backup_generations;DELETE FROM public.job_attempts;DELETE FROM public.jobs;
    DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.file_objects;
    UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';`);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("requires capture and exact terminal verified data before creating catalog staging", async () => {
    expect(await value(`SELECT ${prepare};`)).toEqual({
      state: "capture-required",
    });
    await capture();
    expect(await value(`SELECT ${prepare};`)).toEqual({
      state: "data-required",
    });
    expect(
      await value(
        "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_catalog_progress),(SELECT count(*) FROM eb_private.backup_catalog_objects));",
      ),
    ).toEqual([0, 0]);
  });
  it("prepares immutable bytes once, then builds the root from actual verified page ciphertext", async () => {
    await completeData();
    const page = await read();
    expect(page.state).toBe("catalog-prepared");
    expect(page.position).toBe(1);
    expect(await read()).toEqual(page);
    const bytes = Buffer.from(page.bytes!, "base64");
    expect(bytes.length).toBe(page.plaintextBytes);
    expect(digest(bytes)).toBe(page.plaintextSha256);
    const content = hostedCatalogPageSchema.parse(
      JSON.parse(bytes.toString("utf8")),
    );
    expect(content).toMatchObject({
      id: page.id,
      nextPage: null,
      entries: [
        { kind: "data", entity: "budget" },
        { kind: "data", entity: "budget-guard" },
      ],
    });
    const encrypted = await encryptPortableBytes({
      recipient: page.recipient,
      plaintext: bytes,
    });
    const reserved = workSchema.parse(
      await value(
        `SELECT ${reserve(page, encrypted.ciphertextBytes, encrypted.ciphertextSha256)};`,
      ),
    );
    expect(reserved).toMatchObject({ state: "catalog-reserved", bytes: null });
    expect(await crypto.recoverSummary(encrypted.ciphertext)).toEqual({
      bytes: bytes.length,
      sha256: digest(bytes),
    });
    const verified = workSchema.parse(
      await value(`SELECT ${verify(reserved)};`),
    );
    expect(verified.state).toBe("catalog-verified");
    const root = await read();
    expect(root.position).toBe(0);
    const manifest = hostedCatalogManifestSchema.parse(
      JSON.parse(Buffer.from(root.bytes!, "base64").toString("utf8")),
    );
    expect(manifest).toMatchObject({
      firstPage: {
        id: page.id,
        ciphertextBytes: encrypted.ciphertextBytes,
        ciphertextSha256: encrypted.ciphertextSha256,
      },
      dataPartCount: 2,
      imageCount: 0,
      rowCount: 2,
      key: { keyId: crypto.material.keyId },
    });
    const rootCipher = await encryptPortableBytes({
      recipient: root.recipient,
      plaintext: Buffer.from(root.bytes!, "base64"),
    });
    const rootReserved = workSchema.parse(
      await value(
        `SELECT ${reserve(root, rootCipher.ciphertextBytes, rootCipher.ciphertextSha256)};`,
      ),
    );
    await value(`SELECT ${verify(rootReserved)};`);
    expect(await value(`SELECT ${prepare};`)).toEqual({
      state: "catalog-complete",
      generationId: page.generationId,
      root: {
        id: root.id,
        ciphertextBytes: rootCipher.ciphertextBytes,
        ciphertextSha256: rootCipher.ciphertextSha256,
      },
    });
    expect(await crypto.recoverSummary(rootCipher.ciphertext)).toEqual({
      bytes: root.plaintextBytes,
      sha256: root.plaintextSha256,
    });
    expect(
      await value(
        "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_catalog_objects WHERE plaintext IS NOT NULL),(SELECT count(*) FROM public.backup_current),(SELECT count(*) FROM public.backup_generations WHERE state='pending'));",
      ),
    ).toEqual([0, 0, 1]);
  });
  it("builds bounded pages tail first from all captured immutable images", async () => {
    await sql(`INSERT INTO public.file_objects(budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
      SELECT '${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,clock_timestamp() FROM generate_series(1,260);`);
    await completeData();
    const tail = await read();
    expect(tail.position).toBe(2);
    const last = hostedCatalogPageSchema.parse(
      JSON.parse(Buffer.from(tail.bytes!, "base64").toString("utf8")),
    );
    expect(last.entries).toHaveLength(8);
    expect(
      last.entries.every((entry) => entry.kind === "image-reference"),
    ).toBe(true);
    expect(last.nextPage).toBeNull();
    const reserved = workSchema.parse(await value(`SELECT ${reserve(tail)};`));
    await sql(`SELECT ${verify(reserved)};`);
    const first = await read();
    const head = hostedCatalogPageSchema.parse(
      JSON.parse(Buffer.from(first.bytes!, "base64").toString("utf8")),
    );
    expect(head.position).toBe(1);
    expect(head.entries).toHaveLength(256);
    expect(head.entries.filter((entry) => entry.kind === "data")).toHaveLength(
      4,
    );
    expect(head.nextPage).toEqual({
      id: tail.id,
      ciphertextBytes: reserved.ciphertextBytes,
      ciphertextSha256: reserved.ciphertextSha256,
    });
    const objects = [...head.entries, ...last.entries]
      .filter((entry) => entry.kind === "image-reference")
      .map((entry) => entry.objectId);
    expect(new Set(objects).size).toBe(260);
    expect(
      await value(
        "SELECT count(*)::integer FROM public.object_pins WHERE kind='backup';",
      ),
    ).toBe(260);
    const firstReserved = workSchema.parse(
      await value(`SELECT ${reserve(first)};`),
    );
    await sql(`SELECT ${verify(firstReserved)};`);
    const root = await read();
    expect(
      hostedCatalogManifestSchema.parse(
        JSON.parse(Buffer.from(root.bytes!, "base64").toString("utf8")),
      ),
    ).toMatchObject({
      pageCount: 2,
      dataPartCount: 4,
      imageCount: 260,
      rowCount: 262,
      contents: { "file-object": 260 },
    });
  });
  it("correlates reservation and verification replays without advancing twice", async () => {
    await completeData();
    const part = await read();
    await sql(
      refuse(`PERFORM ${reserve(part, 201)}`, "22023", "EB_INVALID_INPUT"),
    );
    const reserved = workSchema.parse(await value(`SELECT ${reserve(part)};`));
    expect(await value(`SELECT ${reserve(part)};`)).toEqual(reserved);
    await sql(
      refuse(
        `PERFORM ${reserve(part, reserved.ciphertextBytes!, "c".repeat(64))}`,
        "22023",
        "EB_DUPLICATE_REQUEST_MISMATCH",
      ),
    );
    await sql(
      refuse(`PERFORM ${verify(reserved, 201)}`, "22023", "EB_INVALID_INPUT"),
    );
    const verified = await value(`SELECT ${verify(reserved)};`);
    expect(await value(`SELECT ${verify(reserved)};`)).toEqual(verified);
    await sql(
      refuse(
        `PERFORM ${verify(reserved, reserved.ciphertextBytes, "c".repeat(64))}`,
        "22023",
        "EB_INVALID_INPUT",
      ),
    );
    expect(
      await value(
        "SELECT next_position::integer FROM eb_private.backup_catalog_progress;",
      ),
    ).toBe(0);
    expect(await value(`SELECT ${abandon(reserved)};`)).toEqual(verified);
  });
  it("retains abandoned ciphertext identities and prepares a new ID at the same position", async () => {
    await completeData();
    const initial = await read();
    expect(await value(`SELECT ${abandon(initial)};`)).toMatchObject({
      state: "catalog-abandoned",
      bytes: null,
      ciphertextBytes: null,
    });
    const part = await read();
    expect(part.id).not.toBe(initial.id);
    expect(part.position).toBe(initial.position);
    const reserved = workSchema.parse(await value(`SELECT ${reserve(part)};`));
    expect(await value(`SELECT ${abandon(reserved)};`)).toMatchObject({
      state: "catalog-abandoned",
      bytes: null,
      ciphertextBytes: reserved.ciphertextBytes,
    });
    const next = await read();
    expect(next.id).not.toBe(part.id);
    expect(next.position).toBe(part.position);
    expect(
      await value(
        "SELECT count(*)::integer FROM eb_private.backup_catalog_objects WHERE state='abandoned' AND plaintext IS NULL;",
      ),
    ).toBe(2);
  });
  it("does not expose nonexistent objects or bypass current cancellation, owner or lease authority", async () => {
    await completeData();
    const part = await read();
    const unknown = { ...part, id: randomUUID() };
    for (const call of [
      reserve(unknown),
      verify({
        ...unknown,
        ciphertextBytes: 300,
        ciphertextSha256: "b".repeat(64),
      }),
      abandon(unknown),
    ])
      expect(await value(`SELECT ${call};`)).toEqual({
        state: "catalog-missing",
      });
    const calls = [
      prepare,
      reserve(part),
      verify({
        ...part,
        ciphertextBytes: 300,
        ciphertextSha256: "b".repeat(64),
      }),
      abandon(part),
    ];
    for (const [patch, state] of [
      [
        `UPDATE public.jobs SET cancel_requested_at=clock_timestamp();`,
        "cancelled",
      ],
      [
        `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
        "denied",
      ],
      [`UPDATE public.jobs SET lease_token=public.fn_uuid_v7();`, "lease-lost"],
    ]) {
      for (const call of calls)
        expect(await value(`BEGIN;${patch} SELECT ${call};ROLLBACK;`)).toEqual({
          state,
        });
    }
  });
  for (const operation of ["prepare", "reserve", "verify", "abandon"] as const)
    it(`rolls back ${operation} after expiry inside its write`, async () => {
      await completeData();
      let part = operation === "prepare" ? null : await read();
      if (part && (operation === "verify" || operation === "abandon"))
        part = workSchema.parse(await value(`SELECT ${reserve(part)};`));
      const call =
        operation === "prepare"
          ? prepare
          : operation === "reserve"
            ? reserve(part!)
            : operation === "verify"
              ? verify(part!)
              : abandon(part!);
      const stored = `jsonb_build_object('objects',(SELECT COALESCE(jsonb_agg(to_jsonb(o) ORDER BY id),'[]') FROM eb_private.backup_catalog_objects o),
        'progress',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY generation_id),'[]') FROM eb_private.backup_catalog_progress p))`;
      const before = await value(`SELECT ${stored};`);
      const result =
        await value(`BEGIN;CREATE FUNCTION eb_private.synthetic_catalog_delay() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN PERFORM pg_sleep(0.5);RETURN NEW;END $delay$;
        CREATE TRIGGER synthetic_catalog_delay BEFORE ${operation === "prepare" ? "INSERT" : "UPDATE"} ON eb_private.backup_catalog_objects FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_catalog_delay();
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '250 milliseconds';
        SELECT set_config('synthetic.catalog.reply',${call}::text,true);
        SELECT jsonb_build_object('reply',current_setting('synthetic.catalog.reply')::jsonb,'stored',${stored});ROLLBACK;`);
      expect(result).toEqual({
        reply: { state: "lease-lost" },
        stored: before,
      });
      expect(await value(`SELECT ${stored};`)).toEqual(before);
    });
  it("rechecks expiry before missing-object and incomplete-data refusals", async () => {
    await capture();
    const unknown = {
      id: id(99),
      generationId: id(98),
      state: "catalog-prepared" as const,
      position: 1,
      recipient: crypto.material.recipient,
      plaintextBytes: 100,
      plaintextSha256: "a".repeat(64),
      ciphertextBytes: 300,
      ciphertextSha256: "b".repeat(64),
      bytes: null,
    };
    for (const call of [
      prepare,
      reserve(unknown),
      verify(unknown),
      abandon(unknown),
    ]) {
      expect(
        await value(`BEGIN;
        ALTER FUNCTION eb_private.fn_backup_upload_authorize(uuid,uuid,bigint) RENAME TO synthetic_catalog_authorize;
        CREATE FUNCTION eb_private.fn_backup_upload_authorize(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delay$ DECLARE result jsonb;
        BEGIN result:=eb_private.synthetic_catalog_authorize(target_job,token,fence_value);PERFORM pg_sleep(0.4);RETURN result;END $delay$;
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds';
        SELECT ${call};ROLLBACK;`),
      ).toEqual({ state: "lease-lost" });
    }
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    const race = (calls: string[]) =>
      synchronizedSql(
        database,
        isolation,
        calls.map((call) => ({
          prepare: "",
          run: `DO $race$ BEGIN
      PERFORM set_config('synthetic.catalog.race',${call}::text,true);
      EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.catalog.race','{"state":"retry"}',true);
      WHEN invalid_parameter_value THEN IF SQLERRM<>'EB_DUPLICATE_REQUEST_MISMATCH' THEN RAISE;END IF;
        PERFORM set_config('synthetic.catalog.race','{"state":"mismatch"}',true);END $race$;
      SELECT current_setting('synthetic.catalog.race')`,
        })),
      ).then((results) =>
        results.map((result) =>
          z
            .object({ state: z.string() })
            .passthrough()
            .parse(JSON.parse(result)),
        ),
      );
    it(`serializes competing catalog prepare, reserve and verify at ${isolation}`, async () => {
      await completeData();
      const prepared = await race([prepare, prepare]);
      expect(
        prepared.some((result) => result.state === "catalog-prepared"),
      ).toBe(true);
      const part = await read();
      for (const result of prepared)
        if (result.state === "catalog-prepared")
          expect(result.id).toBe(part.id);
        else expect(result.state).toBe("retry");
      expect(
        await value(
          "SELECT count(*)::integer FROM eb_private.backup_catalog_objects;",
        ),
      ).toBe(1);
      const reserved = await race([
        reserve(part),
        reserve(
          part,
          184 +
            part.plaintextBytes +
            16 * Math.ceil(part.plaintextBytes / 65536),
          "c".repeat(64),
        ),
      ]);
      expect(
        reserved.filter((result) => result.state === "catalog-reserved"),
      ).toHaveLength(1);
      expect(
        reserved.every((result) =>
          ["catalog-reserved", "retry", "mismatch"].includes(result.state),
        ),
      ).toBe(true);
      const current = await read();
      const verified = await race([verify(current), verify(current)]);
      expect(
        verified.some((result) => result.state === "catalog-verified"),
      ).toBe(true);
      expect(
        verified.every((result) =>
          ["catalog-verified", "retry"].includes(result.state),
        ),
      ).toBe(true);
      expect(
        await value(
          "SELECT jsonb_build_array(next_position,(SELECT count(*) FROM eb_private.backup_catalog_objects WHERE state='verified')) FROM eb_private.backup_catalog_progress;",
        ),
      ).toEqual([0, 1]);
    });
    it(`orders verification against abandonment at ${isolation}`, async () => {
      await completeData();
      const part = await read();
      const reserved = workSchema.parse(
        await value(`SELECT ${reserve(part)};`),
      );
      const outcomes = await race([verify(reserved), abandon(reserved)]);
      expect(
        outcomes.every((result) =>
          ["catalog-verified", "catalog-abandoned", "retry"].includes(
            result.state,
          ),
        ),
      ).toBe(true);
      const state = z
        .object({
          state: z.enum(["verified", "abandoned"]),
          position: z.number(),
        })
        .parse(
          await value(
            "SELECT jsonb_build_object('state',o.state,'position',p.next_position) FROM eb_private.backup_catalog_objects o JOIN eb_private.backup_catalog_progress p USING(generation_id);",
          ),
        );
      expect(state.position).toBe(state.state === "verified" ? 0 : 1);
      expect(
        outcomes.some((result) => result.state === "catalog-" + state.state),
      ).toBe(true);
    });
  }
  it("keeps raw staging and primitives inaccessible to browser and service roles", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const table of ["backup_catalog_objects", "backup_catalog_progress"])
        await expect(
          sql(`SET ROLE ${role};SELECT * FROM eb_private.${table};`),
        ).rejects.toThrow();
      for (const call of [
        prepare,
        `eb_private.fn_backup_catalog_reply('${id(99)}')`,
        `eb_private.fn_backup_catalog_reserve(${args},'${id(99)}',300,repeat('a',64))`,
        `eb_private.fn_backup_catalog_verify(${args},'${id(99)}',300,repeat('a',64))`,
        `eb_private.fn_backup_catalog_abandon(${args},'${id(99)}')`,
      ])
        await expect(sql(`SET ROLE ${role};SELECT ${call};`)).rejects.toThrow();
    }
  });
});
