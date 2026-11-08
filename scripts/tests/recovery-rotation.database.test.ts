import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  recoveryKeyRotationSchema,
  recoveryKeyRotationReceiptSchema,
} from "../../packages/core/src/recovery-rotation.js";
import { recoveryKeyReadResultSchema } from "../../packages/core/src/recovery-enrollment.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, budget, claims, id, json } from "./mutation-fixture.js";
import {
  seed,
  encryptedIdentity,
  capture,
  job,
  token,
  refuse,
} from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
const bytes = Buffer.from(encryptedIdentity, "base64");
bytes[bytes.length - 1] = 8;
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(84),
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: bytes.toString("base64"),
  identitySha256: createHash("sha256").update(bytes).digest("hex"),
};
const command = recoveryKeyRotationSchema.parse({
  command: "recovery.rotate",
  requestId: id(8000),
  budgetId: budget,
  expectedVersion: 1,
  material,
});
const rotate = (value: unknown = command) =>
  `public.fn_recovery_key_rotate(${json(value)})`;
const read = `public.fn_recovery_key_read(${json({ budgetId: budget })})`;
const actor = (local = true) =>
  `SELECT set_config('request.jwt.claims',${json({ sub: id(1), role: "authenticated", session_id: id(101) })}::text,${local});`;
describe("hosted owner identity rewrap", () => {
  let database: DisposableDatabase;
  const sql = (value: string) => database.sql("\\set QUIET on\n" + value);
  const run = async (value: string, seeded = true): Promise<unknown> =>
    JSON.parse(
      (await sql(`BEGIN;${seeded ? seed : ""}${claims()}${value}ROLLBACK;`))
        .split("\n")
        .at(-1) ?? "null",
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
  it("updates only the encrypted identity and version and returns committed public metadata", async () => {
    const result = z
      .object({
        receipt: recoveryKeyRotationReceiptSchema,
        read: recoveryKeyReadResultSchema,
        created: z.boolean(),
      })
      .parse(
        await run(`SELECT set_config('synthetic.original_created',${read}->'key'->>'createdAt',true);
        SELECT set_config('synthetic.rotation',${rotate()}::text,true);
        SELECT jsonb_build_object('receipt',current_setting('synthetic.rotation')::jsonb,'read',${read},
          'created',${read}->'key'->>'createdAt'=current_setting('synthetic.original_created'));`),
      );
    expect(result.receipt).toMatchObject({
      command: "recovery.rotate",
      requestId: command.requestId,
      key: {
        budgetId: budget,
        keyId: material.keyId,
        recipient: material.recipient,
        identitySha256: material.identitySha256,
        version: 2,
      },
    });
    expect(result.read).toMatchObject({
      state: "ready",
      key: { ...material, budgetId: budget, version: 2 },
    });
    expect(result.created).toBe(true);
    expect(JSON.stringify(result.receipt)).not.toContain(
      material.encryptedIdentity,
    );
  });
  it("replays a normalized request exactly once without additional key versions or owner events", async () => {
    const requested = {
      ...command,
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    };
    const canonical = json(requested).replace(
      '"expectedVersion":1',
      '"expectedVersion":1.0',
    );
    expect(
      await run(`SELECT set_config('synthetic.first',${rotate(requested)}::text,true);
      SELECT set_config('synthetic.second',public.fn_recovery_key_rotate(${canonical})::text,true);RESET ROLE;
      SELECT jsonb_build_array(current_setting('synthetic.first')=current_setting('synthetic.second'),
        (SELECT version FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts),
        (SELECT count(*) FROM public.scope_changes WHERE entity_kind='recovery-key'));`),
    ).toEqual([true, 2, 1, 2]);
    await run(
      `SELECT ${rotate()};${refuse(`PERFORM ${rotate({ ...command, expectedVersion: 2 })}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}SELECT to_jsonb(true);`,
    );
  });
  it("requires an existing key, the current version and the same key identifier and recipient", async () => {
    await run(
      `${refuse(`PERFORM ${rotate()}`, "55000", "EB_RECOVERY_REQUIRED")}SELECT to_jsonb(true);`,
      false,
    );
    for (const patch of [
      { keyId: id(85) },
      { recipient: "age1" + "p".repeat(58) },
      {
        encryptedIdentity,
        identitySha256: createHash("sha256")
          .update(Buffer.from(encryptedIdentity, "base64"))
          .digest("hex"),
      },
    ])
      await run(
        `${refuse(`PERFORM ${rotate({ ...command, material: { ...material, ...patch } })}`, "22023", "EB_INVALID_INPUT")}SELECT to_jsonb(true);`,
      );
    await run(
      `${refuse(`PERFORM ${rotate({ ...command, expectedVersion: 2 })}`, "P0001", "EB_VERSION_CONFLICT")}SELECT to_jsonb(true);`,
    );
    await run(
      `SELECT ${rotate()};${refuse(`PERFORM ${rotate({ ...command, requestId: id(8001) })}`, "P0001", "EB_VERSION_CONFLICT")}SELECT to_jsonb(true);`,
    );
  });
  it("rejects secret fields, malformed ciphertext, cost escalation and caller-derived digests", async () => {
    const invalid = [
      null,
      {},
      { ...command, passphrase: "private" },
      { ...command, force: true },
      { ...command, requestId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" },
      ...[0, 1.5, Number.MAX_SAFE_INTEGER, "1"].map((expectedVersion) => ({
        ...command,
        expectedVersion,
      })),
      ...[
        { identitySha256: "0".repeat(64) },
        { format: "unknown" },
        { encryptedIdentity: "private" },
        {
          encryptedIdentity: Buffer.from(
            Buffer.from(encryptedIdentity, "base64")
              .toString("binary")
              .replace(" 18\n", " 17\n"),
            "binary",
          ).toString("base64"),
        },
        { identity: "private" },
      ].map((patch) => ({ ...command, material: { ...material, ...patch } })),
    ];
    for (const value of invalid)
      await run(`${refuse(`PERFORM ${rotate(value)}`, "22023", "EB_INVALID_INPUT")}RESET ROLE;
      SELECT jsonb_build_array((SELECT version FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts));`).then(
        (result) => expect(result).toEqual([1, 0]),
      );
  });
  for (const who of [2, 3, 5, 6])
    it(`denies nonowner ${who}, including instance administration`, async () => {
      await run(
        `${claims(who)}${refuse(`PERFORM ${rotate()}`, "42501", who === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED")}SELECT to_jsonb(true);`,
      );
    });
  it("rechecks current ownership, membership and session before exact receipt replay", async () => {
    for (const [change, message] of [
      [
        `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
        "EB_DENIED",
      ],
      [
        `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
        "EB_MEMBERSHIP_REQUIRED",
      ],
      [
        `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
        "EB_UNAUTHENTICATED",
      ],
    ])
      await run(`SELECT ${rotate()};RESET ROLE;${change}SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${rotate()}`, "42501", message!)}SELECT to_jsonb(true);`);
  });
  it("retains old captured recovery material and gives only future snapshots the new wrap", async () => {
    expect(
      await run(`RESET ROLE;SELECT set_config('synthetic.before',${capture()}::text,true);${claims()}
      SELECT ${rotate()};RESET ROLE;
      INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,attempts,fence,lease_token,heartbeat_at,lease_expires_at)
        VALUES('${id(86)}','${id(1)}','budget','${budget}','backup.generate','synthetic-after-rotation',0,'running',1,1,'${token}',clock_timestamp(),clock_timestamp()+interval '1 minute');
      INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${id(86)}',1,1);
      SELECT ${capture(id(86))};
      SELECT jsonb_build_array(
        (SELECT recovery_material->>'encryptedIdentity' FROM eb_private.backup_snapshots WHERE job_id='${job}')=${json(encryptedIdentity)}#>>'{}',
        (SELECT recovery_material->>'encryptedIdentity' FROM eb_private.backup_snapshots WHERE job_id='${id(86)}')=${json(material.encryptedIdentity)}#>>'{}',
        (SELECT count(DISTINCT recovery_material->>'recipient') FROM eb_private.backup_snapshots),
        (SELECT count(*) FROM eb_private.backup_snapshots));`),
    ).toEqual([true, true, 1, 2]);
  });
  it("sends only identifier hints to current owners and rolls back if a revision cannot advance", async () => {
    const result = z
      .object({
        audience: z.array(z.string()),
        hints: z.array(
          z.object({ entity_version: z.number(), entity_id: z.string() }),
        ),
      })
      .parse(
        await run(`SELECT ${rotate()};RESET ROLE;SELECT jsonb_build_object(
        'audience',(SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes WHERE entity_kind='recovery-key'),
        'hints',(SELECT jsonb_agg(to_jsonb(h)) FROM public.scope_changes h WHERE entity_kind='recovery-key'));`),
      );
    expect(result.audience).toEqual([id(1), id(4)]);
    expect(
      result.hints.every(
        (hint) =>
          hint.entity_version === 2 && hint.entity_id === material.keyId,
      ),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toContain(material.encryptedIdentity);
    expect(
      await run(`RESET ROLE;SELECT set_config('synthetic.prior_changes',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY scope_kind,scope_id,revision,ordinal),'[]'::jsonb)::text FROM public.scope_changes c),true);INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal','${id(1)}',9007199254740991) ON CONFLICT(kind,id) DO UPDATE SET revision=EXCLUDED.revision;${claims()}
      ${refuse(`PERFORM ${rotate()}`, "22003", "EB_REVISION_OVERFLOW")}RESET ROLE;
      SELECT jsonb_build_array((SELECT version FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts),(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY scope_kind,scope_id,revision,ordinal),'[]'::jsonb) FROM public.scope_changes c)=current_setting('synthetic.prior_changes')::jsonb);`),
    ).toEqual([1, 0, true]);
  });
  it("admits the final safe version and refuses further increments without changing the key", async () => {
    const last = { ...command, expectedVersion: Number.MAX_SAFE_INTEGER - 1 };
    expect(
      await run(`RESET ROLE;UPDATE eb_private.budget_recovery_keys SET version=9007199254740990;${claims()}
      SELECT ${rotate(last)};${refuse(`PERFORM ${rotate({ ...last, requestId: id(8001), expectedVersion: Number.MAX_SAFE_INTEGER })}`, "22023", "EB_INVALID_INPUT")}
      RESET ROLE;SELECT jsonb_build_array((SELECT version::text FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts));`),
    ).toEqual(["9007199254740991", 1]);
  });
  it("closes direct DML and non-user execution with a hardened definer path", async () => {
    const result = await sql(`SELECT jsonb_build_array(
      has_function_privilege('authenticated','public.fn_recovery_key_rotate(jsonb)','EXECUTE'),
      has_function_privilege('anon','public.fn_recovery_key_rotate(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_recovery_key_rotate(jsonb)','EXECUTE'),
      has_table_privilege('authenticated','eb_private.budget_recovery_keys','INSERT,UPDATE,DELETE'),
      (SELECT prosecdef AND proconfig=ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='public.fn_recovery_key_rotate(jsonb)'::regprocedure));`);
    expect(JSON.parse(result)).toEqual([true, false, false, false, true]);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} identical retries and leaves one committed rotation`, async () => {
      await sql(seed);
      try {
        const participant = {
          prepare: actor(false),
          run: `CREATE FUNCTION pg_temp.rotate_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
          PERFORM ${rotate()};RETURN 'rotated';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $race$;
          GRANT EXECUTE ON FUNCTION pg_temp.rotate_race() TO authenticated;
          SET LOCAL ROLE authenticated;SELECT pg_temp.rotate_race()`,
        };
        const results = await synchronizedSql(database, isolation, [
          participant,
          participant,
        ]);
        expect(results).toContain("rotated");
        if (isolation === "READ COMMITTED")
          expect(results).toEqual(["rotated", "rotated"]);
        for (const result of results)
          expect(["rotated", "stale-snapshot"]).toContain(result);
        expect(
          JSON.parse(
            await sql(`SELECT jsonb_build_array((SELECT version FROM eb_private.budget_recovery_keys),
          (SELECT count(*) FROM public.mutation_receipts WHERE command='recovery.rotate'),
          (SELECT count(*) FROM public.scope_changes WHERE entity_kind='recovery-key'));`),
          ),
        ).toEqual([2, 1, 2]);
      } finally {
        await cleanup();
      }
    });
    it(`serializes ${isolation} rotation with owner revocation`, async () => {
      await sql(seed);
      try {
        const results = await synchronizedSql(database, isolation, [
          {
            prepare: actor(false),
            run: `CREATE FUNCTION pg_temp.rotate_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            PERFORM ${rotate()};RETURN 'rotated';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $race$;
            GRANT EXECUTE ON FUNCTION pg_temp.rotate_race() TO authenticated;
          SET LOCAL ROLE authenticated;SELECT pg_temp.rotate_race()`,
          },
          {
            prepare: "",
            run: `CREATE FUNCTION pg_temp.revoke_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';RETURN 'revoked';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $race$;SELECT pg_temp.revoke_race()`,
          },
        ]);
        expect(["rotated", "denied", "stale-snapshot"]).toContain(results[0]);
        expect(["revoked", "stale-snapshot"]).toContain(results[1]);
        expect(
          await sql("SELECT version FROM eb_private.budget_recovery_keys;"),
        ).toBe(results[0] === "rotated" ? "2" : "1");
        if (results[1] === "revoked")
          await run(
            `${refuse(`PERFORM ${rotate()}`, "42501", "EB_DENIED")}SELECT to_jsonb(true);`,
            false,
          );
      } finally {
        await cleanup();
      }
    });
  }
  async function cleanup() {
    await sql(`UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';
      DELETE FROM eb_private.budget_recovery_keys;DELETE FROM public.mutation_receipts WHERE command='recovery.rotate';
      DELETE FROM public.job_attempts WHERE job_id='${job}';DELETE FROM public.jobs WHERE id='${job}';
      DELETE FROM public.change_delivery;DELETE FROM public.scope_changes;UPDATE public.scope_revisions SET revision=0;`);
  }
});
