import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  recoveryKeyEnrollmentSchema,
  recoveryKeyEnrollmentReceiptSchema,
  recoveryKeyReadResultSchema,
} from "../../packages/core/src/recovery-enrollment.js";
import { changeReadResultSchema } from "../../packages/core/src/change-cursor.js";
import { changeEnvelopeSchema } from "../../packages/core/src/changes.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { id } from "./history-fixture.js";
import { json } from "./mutation-fixture.js";

const owner = id(500),
  coowner = id(501),
  budget = id(600);
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const bytes = Buffer.concat([Buffer.from(header), Buffer.alloc(107, 7)]);
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(700),
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: bytes.toString("base64"),
  identitySha256: createHash("sha256").update(bytes).digest("hex"),
};
const command = recoveryKeyEnrollmentSchema.parse({
  command: "recovery.enroll",
  requestId: id(800),
  budgetId: budget,
  expectedVersion: 0,
  material,
});
const enroll = (value: unknown = command) =>
  `public.fn_recovery_key_enroll(${json(value)})`;
const read = (value: unknown = { budgetId: budget }) =>
  `public.fn_recovery_key_read(${json(value)})`;
const refuse = (statement: string, code: string, message: string) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact recovery refusal'; END $assert$;`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");
const claims = (who = owner, local = true) =>
  `SELECT set_config('request.jwt.claims',${json({ sub: who, role: "authenticated", session_id: who })}::text,${local});`;

describe("hosted owner recovery enrollment", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = (body: string) =>
    sql(`BEGIN; ${claims()} ${body} ROLLBACK;`).then(parse);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
    await sql(`INSERT INTO auth.users(id) VALUES ${[500, 501, 502, 503, 504, 505].map((n) => `('${id(n)}')`).join(",")};
      INSERT INTO auth.sessions(id,user_id) SELECT id,id FROM auth.users;
      SELECT public.fn_provision_first_owner('${owner}');
      INSERT INTO public.instance_members(user_id,role) VALUES ('${coowner}','member'),('${id(502)}','member'),('${id(503)}','member'),('${id(504)}','administrator');
      INSERT INTO public.budgets(id,name,currency) VALUES ('${budget}','Synthetic recovery','USD');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${budget}','${owner}','owner'),('${budget}','${coowner}','owner'),('${budget}','${id(502)}','view'),('${budget}','${id(503)}','edit');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('budget','${budget}') ON CONFLICT DO NOTHING;`);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("returns missing then committed metadata and owner-readable encrypted material under actual client roles", async () => {
    const missing = recoveryKeyReadResultSchema.parse(
      await run(`SET LOCAL ROLE authenticated; SELECT ${read()};`),
    );
    expect(missing).toEqual({ state: "missing", budgetId: budget });
    const result = z
      .object({
        receipt: recoveryKeyEnrollmentReceiptSchema,
        read: recoveryKeyReadResultSchema,
      })
      .parse(
        await run(`SET LOCAL ROLE authenticated;
      SELECT set_config('synthetic.receipt',${enroll()}::text,true); ${claims(coowner)}
      SELECT jsonb_build_object('receipt',current_setting('synthetic.receipt')::jsonb,'read',${read()});`),
      );
    expect(result.receipt).toMatchObject({
      command: "recovery.enroll",
      requestId: command.requestId,
      key: {
        budgetId: budget,
        keyId: material.keyId,
        identitySha256: material.identitySha256,
        version: 1,
      },
    });
    expect(result.read).toMatchObject({
      state: "ready",
      key: { ...material, budgetId: budget, version: 1 },
    });
    expect(JSON.stringify(result.receipt)).not.toContain(
      material.encryptedIdentity,
    );
  });

  it("canonicalizes numeric zero and UUID spelling and replays one receipt without duplicate events", async () => {
    const canonical = json(command).replace(
      '"expectedVersion":0',
      '"expectedVersion":0.0',
    );
    expect(
      await run(`SELECT set_config('synthetic.first',${enroll()}::text,true);
      SELECT jsonb_build_array(current_setting('synthetic.first')::jsonb=public.fn_recovery_key_enroll(${canonical}),
        (SELECT count(*) FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts),
        (SELECT count(*) FROM public.scope_changes WHERE entity_kind='recovery-key'));`),
    ).toEqual([true, 1, 1, 2]);
    await run(
      `SELECT ${enroll()}; ${refuse(`PERFORM ${enroll({ ...command, material: { ...material, recipient: "age1" + "p".repeat(58) } })}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")} SELECT to_jsonb(true);`,
    );
    await run(`SELECT public.fn_budget_mutate(${json({ command: "budget.create", requestId: command.requestId, input: { name: "Synthetic duplicate", currency: "USD" } })});
      ${refuse(`PERFORM ${enroll()}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")} SELECT to_jsonb(true);`);
  });

  it("refuses key replacement and reused key identifiers across different budgets", async () => {
    expect(
      await run(`SELECT ${enroll()};
      ${refuse(`PERFORM ${enroll({ ...command, requestId: id(801), material: { ...material, keyId: id(701) } })}`, "P0001", "EB_VERSION_CONFLICT")}
      INSERT INTO public.budgets(id,name,currency) VALUES ('${id(601)}','Another recovery','USD');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(601)}','${owner}','owner');
      ${refuse(`PERFORM ${enroll({ ...command, requestId: id(801), budgetId: id(601) })}`, "P0001", "EB_VERSION_CONFLICT")}
      SELECT to_jsonb((SELECT key_id FROM eb_private.budget_recovery_keys WHERE budget_id='${budget}'));`),
    ).toBe(material.keyId);
  });

  for (const actor of [502, 503, 504, 505])
    it(`denies nonowner ${actor} reads and writes including instance administration`, async () => {
      const message = actor === 505 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED";
      await run(`${claims(id(actor))} SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${read()}`, "42501", message)} ${refuse(`PERFORM ${enroll()}`, "42501", message)} SELECT to_jsonb(true);`);
    });
  it("rechecks owner access, membership and active authentication before stored receipt replay", async () => {
    for (const [change, message] of [
      [
        `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${owner}'`,
        "EB_DENIED",
      ],
      [
        `DELETE FROM public.instance_members WHERE user_id='${owner}'`,
        "EB_MEMBERSHIP_REQUIRED",
      ],
      [`DELETE FROM auth.sessions WHERE id='${owner}'`, "EB_UNAUTHENTICATED"],
    ] as const)
      await run(`SELECT ${enroll()}; ${change}; SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${read()}`, "42501", message)} ${refuse(`PERFORM ${enroll()}`, "42501", message)} SELECT to_jsonb(true);`);
  });

  it("validates exact input, key format, canonical ciphertext, fixed cost and authoritative digest", async () => {
    const badBytes = [
      Buffer.alloc(0),
      Buffer.alloc(182),
      Buffer.alloc(4097),
      Buffer.from(header.replace(" 18\n", " 19\n") + "x".repeat(107)),
      Buffer.from(
        header.replace("age-encryption.org", "age-encryptionXorg") +
          "x".repeat(107),
      ),
      Buffer.from(
        header.replace("A".repeat(22), "A".repeat(21) + "B") + "x".repeat(107),
      ),
      Buffer.from(
        header.replace("A".repeat(43), "A".repeat(42) + "B") + "x".repeat(107),
      ),
      Buffer.concat([Buffer.alloc(150, 255), Buffer.alloc(107)]),
      Buffer.concat([Buffer.alloc(150), Buffer.alloc(107)]),
    ];
    const invalid = [
      null,
      {},
      [],
      { ...command, expectedVersion: 1 },
      { ...command, expectedVersion: "0" },
      { ...command, passphrase: "private" },
      { ...command, material: { ...material, identity: "private" } },
      ...[
        { keyId: "invalid" },
        { format: "unknown" },
        { recipient: "age1" + "b".repeat(58) },
        { identitySha256: "0".repeat(64) },
        { encryptedIdentity: null },
        { encryptedIdentity: "?".repeat(244) },
        { encryptedIdentity: material.encryptedIdentity + "\n" },
        { encryptedIdentity: material.encryptedIdentity.replace(/=$/, "A=") },
        ...badBytes.map((value) => ({
          encryptedIdentity: value.toString("base64"),
          identitySha256: createHash("sha256").update(value).digest("hex"),
        })),
      ].map((patch) => ({ ...command, material: { ...material, ...patch } })),
    ];
    await run(`SET LOCAL ROLE authenticated; ${invalid.map((value) => refuse(`PERFORM ${enroll(value)}`, "22023", "EB_INVALID_INPUT")).join("\n")}
      ${[null, [], {}, { budgetId: budget, actorId: owner }, { budgetId: "invalid" }].map((value) => refuse(`PERFORM ${read(value)}`, "22023", "EB_INVALID_INPUT")).join("\n")} SELECT to_jsonb(true);`);
  });

  it("rejects raw access even for owners and service provisioning", async () => {
    for (const role of ["authenticated", "anon", "service_role"]) {
      await run(`SELECT ${enroll()}; SET LOCAL ROLE ${role};
        DO $assert$ BEGIN BEGIN PERFORM * FROM eb_private.budget_recovery_keys; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Raw key read allowed'; END $assert$;
        DO $assert$ BEGIN BEGIN DELETE FROM eb_private.budget_recovery_keys; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Raw key mutation allowed'; END $assert$;
        SELECT to_jsonb(true);`);
    }
  });

  it("rolls back material, receipt and every owner's hint together including revision overflow", async () => {
    const counts = `SELECT jsonb_build_array((SELECT count(*) FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes WHERE entity_kind='recovery-key'));`;
    expect(
      await run(
        `SAVEPOINT before_key; SELECT ${enroll()}; ROLLBACK TO SAVEPOINT before_key; ${counts}`,
      ),
    ).toEqual([0, 0, 0]);
    expect(
      await run(`INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal','${coowner}',9007199254740991)
      ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision;
      ${refuse(`PERFORM ${enroll()}`, "22003", "EB_REVISION_OVERFLOW")} ${counts}`),
    ).toEqual([0, 0, 0]);
  });

  it("delivers only minimal identifiers to current owners and supports cursor reconciliation", async () => {
    const result = z
      .object({
        audience: z.array(z.string()),
        message: z.object({ payload: changeEnvelopeSchema }),
        cursor: changeReadResultSchema,
      })
      .parse(
        await run(`SELECT ${enroll()};
      SELECT jsonb_build_object('audience',(SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes WHERE entity_kind='recovery-key'),
      'message',eb_private.fn_change_message('personal','${owner}',(SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id='${owner}')),
      'cursor',public.fn_changes_read(${json({ scope: { kind: "personal", id: owner }, afterRevision: 0 })}));`),
      );
    expect(result.audience).toEqual([owner, coowner]);
    expect(result.message.payload.changes).toEqual([
      {
        entityKind: "recovery-key",
        entityId: material.keyId,
        operation: "upsert",
        entityVersion: 1,
        scopeRevision: 1,
        requestId: command.requestId,
      },
    ]);
    expect(result.cursor).toMatchObject({
      state: "changes",
      changes: result.message.payload.changes,
    });
    expect(JSON.stringify(result)).not.toContain(material.encryptedIdentity);
    expect(JSON.stringify(result)).not.toContain(material.recipient);
  });

  it("keeps the enrolled key when another owner prevents deletion", async () => {
    expect(
      await run(`SELECT ${enroll()};
      ${refuse(`PERFORM public.fn_budget_mutate(${json({ command: "budget.delete", requestId: id(810), budgetId: budget, expectedVersion: 1 })})`, "23514", "EB_BUDGET_HAS_COOWNERS")}
      SELECT jsonb_build_object('keys',(SELECT count(*) FROM eb_private.budget_recovery_keys),'budgets',(SELECT count(*) FROM public.budgets),'deletions',(SELECT count(*) FROM public.mutation_receipts WHERE command='budget.delete'));`),
    ).toEqual({ keys: 1, budgets: 1, deletions: 0 });
  });

  it("allows the sole owner to delete an otherwise empty budget and cascades its enrolled key", async () => {
    expect(
      await run(`UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${coowner}';
      SET LOCAL ROLE authenticated; SELECT ${enroll()}; SELECT public.fn_budget_mutate(${json({ command: "budget.delete", requestId: id(810), budgetId: budget, expectedVersion: 1 })});
      RESET ROLE; SELECT to_jsonb((SELECT count(*) FROM eb_private.budget_recovery_keys));`),
    ).toBe(0);
  });

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} enrollment against owner revocation`, async () => {
      try {
        const outputs = await synchronizedSql(database, isolation, [
          {
            prepare: claims(owner, false),
            run: `CREATE FUNCTION pg_temp.enroll_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            PERFORM ${enroll()}; RETURN 'enrolled'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; END $race$; SELECT pg_temp.enroll_race()`,
          },
          {
            prepare: "",
            run: `CREATE FUNCTION pg_temp.revoke_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${owner}';
            RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.revoke_race()`,
          },
        ]);
        expect(["enrolled", "denied", "stale-snapshot"]).toContain(outputs[0]);
        expect(["revoked", "stale-snapshot"]).toContain(outputs[1]);
        expect(
          await sql("SELECT count(*) FROM eb_private.budget_recovery_keys;"),
        ).toBe(outputs[0] === "enrolled" ? "1" : "0");
        if (outputs[1] === "revoked")
          await run(`${refuse(`PERFORM ${read()}`, "42501", "EB_DENIED")}
          ${refuse(`PERFORM ${enroll()}`, "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
      } finally {
        await sql(`UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${owner}';
          DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.mutation_receipts WHERE command='recovery.enroll';
          DELETE FROM public.change_delivery; DELETE FROM public.scope_changes; UPDATE public.scope_revisions SET revision=0;`);
      }
    });
    it(`replays ${isolation} concurrent identical enrollment without duplicating material`, async () => {
      try {
        const participant = {
          prepare: claims(owner, false),
          run: `CREATE FUNCTION pg_temp.replay_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
          RETURN ${enroll()}->'key'->>'keyId'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.replay_race()`,
        };
        const outputs = await synchronizedSql(database, isolation, [
          participant,
          participant,
        ]);
        expect(
          outputs.filter((value) => value === material.keyId).length,
        ).toBeGreaterThanOrEqual(1);
        expect(
          outputs.every(
            (value) => value === material.keyId || value === "stale-snapshot",
          ),
        ).toBe(true);
        if (isolation === "READ COMMITTED")
          expect(outputs).toEqual([material.keyId, material.keyId]);
        expect(
          await sql(
            "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.budget_recovery_keys),(SELECT count(*) FROM public.mutation_receipts WHERE command='recovery.enroll'),(SELECT count(*) FROM public.scope_changes WHERE entity_kind='recovery-key'));",
          ),
        ).toBe("[1, 1, 2]");
        const retry = recoveryKeyEnrollmentReceiptSchema.parse(
          await run(`SET LOCAL ROLE authenticated; SELECT ${enroll()};`),
        );
        expect(retry.key.keyId).toBe(material.keyId);
      } finally {
        await sql(
          "DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.mutation_receipts WHERE command='recovery.enroll'; DELETE FROM public.change_delivery; DELETE FROM public.scope_changes; UPDATE public.scope_revisions SET revision=0;",
        );
      }
    });
    it(`serializes ${isolation} competing enrollments and preserves the winner`, async () => {
      try {
        const outputs = await synchronizedSql(
          database,
          isolation,
          [
            command,
            {
              ...command,
              requestId: id(801),
              material: { ...material, keyId: id(701) },
            },
          ].map((value) => ({
            prepare: claims(owner, false),
            run: `CREATE FUNCTION pg_temp.enroll_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
          RETURN ${enroll(value)}->'key'->>'keyId'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN
          IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; END $race$; SELECT pg_temp.enroll_race()`,
          })),
        );
        const winners = outputs.filter(
          (value) => value === id(700) || value === id(701),
        );
        expect(winners).toHaveLength(1);
        expect(
          outputs.filter((value) =>
            ["stale-snapshot", "version-conflict"].includes(value),
          ),
        ).toHaveLength(1);
        expect(
          await sql(
            `SELECT key_id FROM eb_private.budget_recovery_keys WHERE budget_id='${budget}';`,
          ),
        ).toBe(winners[0]);
        expect(
          await sql(
            "SELECT count(*) FROM public.mutation_receipts WHERE command='recovery.enroll';",
          ),
        ).toBe("1");
      } finally {
        await sql(
          "DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.mutation_receipts WHERE command='recovery.enroll'; DELETE FROM public.change_delivery; DELETE FROM public.scope_changes; UPDATE public.scope_revisions SET revision=0;",
        );
      }
    });
  }
});
