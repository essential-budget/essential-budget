import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  matchesInstanceOwnerRecoveryReceipt,
  parseInstanceOwnerRecoveryLookupResult,
  parseInstanceOwnerRecoveryReceipt,
} from "../../packages/core/src/instance-owner-recovery.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const table = "eb_private.instance_member_resets";
const instanceId = id(6000),
  projectReference = "a".repeat(20);
const target = {
  userId: id(1),
  userVersion: 2,
  membershipVersion: 1,
  email: "member1@example.test",
};
const issue = {
  command: "instance-owner-recovery.issue",
  projectReference,
  instanceId,
  requestId: id(6001),
  target,
  tokenDigest: "ab".repeat(32),
};
const lookup = {
  command: "instance-owner-recovery.lookup",
  projectReference,
  requestId: id(6002),
  email: target.email,
};
const next = { ...issue, requestId: id(6003), tokenDigest: "cd".repeat(32) };
const service = "SET LOCAL ROLE service_role;";
const seed = `${fixture}UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';
 UPDATE eb_private.identity_state SET instance_id='${instanceId}';`;
const invoke = (operation: string, input: unknown = issue) =>
  `public.fn_instance_owner_recovery_${operation}(${json(input)})`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const save = (input: unknown = issue, key = "receipt", operation = "issue") =>
  `SELECT set_config('synthetic.${key}',${invoke(operation, input)}::text,true);`;
const state = `jsonb_build_array(${[
  table,
  "eb_private.instance_member_reset_attempts",
  "eb_private.instance_credential_generations",
  "public.mutation_receipts",
  "public.scope_revisions",
  "public.scope_changes",
  "public.change_delivery",
  "public.instance_members",
  "public.budgets",
  "public.budget_access",
  "auth.users",
  "auth.sessions",
]
  .map(
    (name) =>
      `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM ${name} t)`,
  )
  .join(",")})`;
const snapshot = `SELECT set_config('synthetic.before',(${state})::text,true);`;
const unchanged = `${state}=current_setting('synthetic.before')::jsonb`;
const refused = (sql: string, message = "EB_INVALID_INPUT", code = "22023") =>
  `DO $test$ BEGIN BEGIN ${sql.replace(/;*$/, "")};EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected exact owner recovery refusal';END $test$;`;
const original = saved("original");
const reserve = `public.fn_instance_member_reset_reserve(${original})`;
const attemptSetup =
  save() +
  `RESET ROLE;
 SELECT set_config('synthetic.original',jsonb_build_object('resetId',${saved()}->>'resetId','requestId','${id(6010)}','tokenDigest','${issue.tokenDigest}')::text,true);
 ${service}SELECT set_config('synthetic.permit',${reserve}::text,true);RESET ROLE;
 SET CONSTRAINTS ALL IMMEDIATE;SET CONSTRAINTS ALL DEFERRED;`;
const password = `UPDATE auth.users SET encrypted_password='synthetic-owner-reset' WHERE id='${id(1)}';`;
const logout = `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`;
const metadata = `UPDATE auth.users SET raw_app_meta_data=raw_app_meta_data||jsonb_build_object('eb_instance_member_reset',
 jsonb_build_object('resetId',${original}->>'resetId','requestId',${original}->>'requestId','attemptToken',${saved("permit")}->>'attemptToken')) WHERE id='${id(1)}';`;
const finish = "SET CONSTRAINTS ALL IMMEDIATE;";
const reset = password + logout + metadata + finish;
const outcome = `eb_private.fn_instance_member_reset_attempt_read(${original})`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("Management-authorized owner reset grants", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function run(
    body: string,
    expression = saved(),
    setup = "",
    role = service,
  ): Promise<unknown> {
    const output = await database.sql(`\\set QUIET on
 BEGIN;${seed}${setup}${snapshot}${role}${body}RESET ROLE;SELECT to_jsonb(${expression});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-1) ?? "");
  }
  it.each([1, 5])(
    "looks up only an active administrator %s without changing state",
    async (user) => {
      const input = { ...lookup, email: `member${user}@example.test` };
      const value = (await run(
        save(input, "lookup", "lookup"),
        `jsonb_build_array(${saved("lookup")},${unchanged})`,
      )) as unknown[];
      expect(parseInstanceOwnerRecoveryLookupResult(value[0])).toEqual({
        ...input,
        instanceId,
        status: "found",
        target: { ...target, userId: id(user), email: input.email },
      });
      expect(value[1]).toBe(true);
    },
  );
  it.each([
    [2, "ineligible"],
    [4, "ineligible"],
    [3, "not-found"],
    [99, "not-found"],
  ] as const)(
    "does not treat identity %s as an eligible owner",
    async (user, status) => {
      const input = { ...lookup, email: `member${user}@example.test` };
      expect(
        parseInstanceOwnerRecoveryLookupResult(
          await run(save(input, "receipt", "lookup")),
        ),
      ).toEqual({ ...input, instanceId, status });
    },
  );
  it.each([
    [
      "disabled",
      `UPDATE public.users SET disabled_at=now() WHERE id='${id(1)}';`,
      "ineligible",
    ],
    [
      "banned",
      `UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='${id(1)}';`,
      "ineligible",
    ],
    [
      "deleted",
      `UPDATE auth.users SET deleted_at=now() WHERE id='${id(1)}';`,
      "not-found",
    ],
    [
      "ambiguous",
      `UPDATE auth.users SET email='MEMBER1@example.test' WHERE id='${id(4)}';`,
      "ambiguous",
    ],
  ])(
    "refuses a %s lookup target without disclosing a guessed identity",
    async (_label, setup, status) => {
      expect(
        parseInstanceOwnerRecoveryLookupResult(
          await run(save(lookup, "receipt", "lookup"), saved(), setup),
        ),
      ).toEqual({ ...lookup, instanceId, status });
    },
  );
  it.each(
    [
      null,
      {},
      [],
      { ...lookup, managementToken: "synthetic" },
      { ...lookup, projectReference: "bad" },
      { ...lookup, requestId: "bad" },
      { ...lookup, email: " MEMBER1@example.test " },
      { ...lookup, email: "bad" },
      { ...lookup, command: issue.command },
    ].map((value) => ({ value })),
  )("refuses malformed lookup input %#", async ({ value }) => {
    expect(
      await run(refused(`PERFORM ${invoke("lookup", value)}`), unchanged),
    ).toBe(true);
  });
  it.each([1, 5])(
    "issues for administrator %s without an application actor or session",
    async (user) => {
      const input = {
        ...issue,
        target: {
          ...target,
          userId: id(user),
          email: `member${user}@example.test`,
        },
      };
      const values = (await run(
        save(input),
        `jsonb_build_array(${saved()},(SELECT jsonb_build_array(authority_kind,actor_id,
      actor_user_version,actor_membership_version,actor_credential_generation,target_credential_generation,state) FROM ${table}),
      (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM auth.sessions),
      (SELECT jsonb_agg(scope_id) FROM public.scope_changes))`,
        "DELETE FROM auth.sessions;",
      )) as unknown[];
      expect(matchesInstanceOwnerRecoveryReceipt(input, values[0])).toBe(true);
      expect(parseInstanceOwnerRecoveryReceipt(values[0]).scopeRevision).toBe(
        1,
      );
      expect(values.slice(1)).toEqual([
        ["management", null, null, null, null, 1, "active"],
        0,
        0,
        [id(user)],
      ]);
      expect(JSON.stringify(values[0])).not.toContain(issue.tokenDigest);
    },
  );
  it.each(
    [
      null,
      {},
      [],
      { ...issue, command: "instance-owner-recovery.read" },
      { ...issue, projectReference: "bad" },
      { ...issue, instanceId: "bad" },
      { ...issue, requestId: "bad" },
      { ...issue, actorId: id(5) },
      { ...issue, managementToken: "synthetic" },
      { ...issue, token: "synthetic" },
      { ...issue, password: "synthetic" },
      { ...issue, target: { ...target, role: "administrator" } },
      { ...issue, target: { ...target, userVersion: 0 } },
      { ...issue, target: { ...target, membershipVersion: 9007199254740992 } },
      { ...issue, tokenDigest: "A".repeat(64) },
    ].map((value) => ({ value })),
  )("rejects malformed issuance and exact reads %#", async ({ value }) => {
    for (const operation of ["issue", "read"])
      expect(
        await run(refused(`PERFORM ${invoke(operation, value)}`), unchanged),
      ).toBe(true);
  });
  it.each([2, 3, 4, 6, 99])(
    "refuses nonadministrator target %s with no mutations",
    async (user) => {
      const input = {
        ...issue,
        target: {
          ...target,
          userId: id(user),
          email: `member${user}@example.test`,
        },
      };
      expect(
        await run(
          refused(`PERFORM ${invoke("issue", input)}`, "EB_DENIED", "42501"),
          unchanged,
        ),
      ).toBe(true);
    },
  );
  it.each([
    `UPDATE public.users SET disabled_at=now() WHERE id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='${id(1)}';`,
    `UPDATE auth.users SET deleted_at=now() WHERE id='${id(1)}';`,
    `UPDATE auth.users SET email='other@example.test' WHERE id='${id(1)}';`,
    `UPDATE auth.users SET email='MEMBER1@example.test' WHERE id='${id(4)}';`,
    `DELETE FROM eb_private.instance_credential_generations WHERE user_id='${id(1)}';`,
  ])("rechecks target eligibility at issuance %#", async (setup) => {
    expect(
      await run(
        refused(`PERFORM ${invoke("issue")}`, "EB_DENIED", "42501"),
        unchanged,
        setup,
      ),
    ).toBe(true);
  });
  it.each(["userVersion", "membershipVersion"] as const)(
    "rejects stale target %s without replacing a grant",
    async (field) => {
      const input = { ...next, target: { ...target, [field]: 3 } };
      expect(
        await run(
          save() +
            `RESET ROLE;${snapshot}${service}` +
            refused(
              `PERFORM ${invoke("issue", input)}`,
              "EB_VERSION_CONFLICT",
              "P0001",
            ),
          unchanged,
        ),
      ).toBe(true);
    },
  );
  it("binds issue and original reads to the current instance", async () => {
    for (const operation of ["issue", "read"])
      expect(
        await run(
          refused(
            `PERFORM ${invoke(operation, { ...issue, instanceId: id(99) })}`,
            "EB_DENIED",
            "42501",
          ),
          unchanged,
        ),
      ).toBe(true);
  });
  it("reads absence without creating a grant", async () => {
    expect(
      await run(
        save(issue, "receipt", "read"),
        `jsonb_build_array(${saved()},${unchanged})`,
      ),
    ).toEqual([null, true]);
  });
  it("recovers exact history after target retirement without renewing the grant", async () => {
    expect(
      await run(
        save() +
          `RESET ROLE;UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';
      ${snapshot}${service}${save(issue, "read", "read")}${save(issue, "repeat")}`,
        `jsonb_build_array(${saved()}=${saved("read")},${saved()}=${saved("repeat")},${unchanged},(SELECT state FROM ${table}))`,
      ),
    ).toEqual([true, true, true, "revoked"]);
  });
  it.each([
    { ...issue, projectReference: "b".repeat(20) },
    { ...issue, tokenDigest: next.tokenDigest },
    { ...issue, target: { ...target, userVersion: 3 } },
    { ...issue, target: { ...target, membershipVersion: 2 } },
    { ...issue, target: { ...target, userId: id(5) } },
    { ...issue, target: { ...target, email: "other@example.test" } },
  ])("refuses changed original intent %#", async (input) => {
    for (const operation of ["issue", "read"])
      expect(
        await run(
          save() +
            `RESET ROLE;${snapshot}${service}` +
            refused(
              `PERFORM ${invoke(operation, input)}`,
              "EB_DUPLICATE_REQUEST_MISMATCH",
            ),
          unchanged,
        ),
      ).toBe(true);
  });
  it("supersedes once and keeps the original receipt", async () => {
    expect(
      await run(
        save() + save(next, "next") + save(issue, "read", "read"),
        `jsonb_build_array(${saved()}=${saved("read")},(SELECT state FROM ${table} WHERE request_id='${issue.requestId}'),
      (SELECT count(*) FROM ${table} WHERE state='active'),(SELECT count(*) FROM public.scope_changes))`,
      ),
    ).toEqual([true, "superseded", 1, 2]);
  });
  it("refuses digest reuse across another issuance", async () => {
    expect(
      await run(
        save() +
          `RESET ROLE;${snapshot}${service}` +
          refused(
            `PERFORM ${invoke("issue", { ...next, tokenDigest: issue.tokenDigest })}`,
            "EB_VERSION_CONFLICT",
            "P0001",
          ),
        unchanged,
      ),
    ).toBe(true);
  });
  it.each(["anon", "authenticated"])(
    "withholds every Management RPC from %s",
    async (role) => {
      for (const operation of ["lookup", "issue", "read"])
        expect(
          await run(
            `DO $test$ BEGIN BEGIN PERFORM ${invoke(operation, operation === "lookup" ? lookup : issue)};
        EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected service-only refusal';END $test$;`,
            unchanged,
            "",
            role === "authenticated" ? claims() : "SET LOCAL ROLE anon;",
          ),
        ).toBe(true);
    },
  );
  it.each(["anon", "authenticated", "service_role"])(
    "withholds private table and helper access from %s",
    async (role) => {
      expect(
        await run(
          "",
          `jsonb_build_array(has_table_privilege('${role}','${table}','SELECT,INSERT,UPDATE,DELETE'),
      has_function_privilege('${role}','eb_private.fn_instance_owner_recovery_intent(jsonb)','EXECUTE'),
      has_function_privilege('${role}','eb_private.fn_instance_owner_recovery_receipt(uuid)','EXECUTE'))`,
        ),
      ).toEqual([false, false, false]);
    },
  );
  it("keeps managed history outside ordinary administrator issuance and reads", async () => {
    const member = {
      command: "instance-member-reset.issue",
      requestId: issue.requestId,
      target,
      tokenDigest: issue.tokenDigest,
    };
    expect(
      await run(
        save() +
          `RESET ROLE;${claims(5)}SELECT set_config('synthetic.member_read',public.fn_instance_member_reset_issue_read(${json(member)})::text,true);
      ${refused(`PERFORM public.fn_instance_member_reset_issue(${json(member)})`, "EB_DENIED", "42501")}`,
        `jsonb_build_array(${saved("member_read")},(SELECT count(*) FROM ${table}),eb_private.fn_instance_member_reset_issue_receipt((${saved()}->>'resetId')::uuid))`,
      ),
    ).toEqual([null, 1, null]);
  });
  it.each([
    "authority_kind='unknown'",
    "actor_id='" + id(5) + "'",
    "actor_user_version=1",
    "actor_membership_version=1",
    "actor_credential_generation=1",
  ])(
    "enforces Management authority-field constraints for %s",
    async (change) => {
      expect(
        await run(
          save() +
            `RESET ROLE;${snapshot}DO $test$ BEGIN BEGIN UPDATE ${table} SET ${change};
        EXCEPTION WHEN check_violation THEN RETURN;END;RAISE EXCEPTION 'Expected authority constraint';END $test$;`,
          unchanged,
        ),
      ).toBe(true);
    },
  );
  it("uses the existing one-permit reservation and atomic password/session fence", async () => {
    expect(
      await run(
        attemptSetup +
          reset +
          `${service}SELECT set_config('synthetic.again',${reserve}::text,true);`,
        `jsonb_build_array(${outcome}->>'state',(SELECT state FROM ${table}),${saved("again")}->'dispatch',
      (SELECT encrypted_password FROM auth.users WHERE id='${id(1)}'),(SELECT count(*) FROM auth.sessions WHERE user_id='${id(1)}'),
      (SELECT generation FROM eb_private.instance_credential_generations WHERE user_id='${id(1)}'),
      (SELECT raw_app_meta_data ? 'eb_instance_member_reset' FROM auth.users WHERE id='${id(1)}'))`,
      ),
    ).toEqual([
      "committed",
      "consumed",
      false,
      "synthetic-owner-reset",
      0,
      2,
      false,
    ]);
  });
  it("rolls back password, grant and result together after a later failure", async () => {
    expect(
      await run(
        attemptSetup +
          `DO $test$ BEGIN BEGIN ${reset}RAISE EXCEPTION 'synthetic failure';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'synthetic failure' THEN RAISE;END IF;END;END $test$;`,
        `jsonb_build_array(${outcome}->>'state',(SELECT state FROM ${table}),(SELECT encrypted_password FROM auth.users WHERE id='${id(1)}'),
      (SELECT count(*) FROM auth.sessions WHERE user_id='${id(1)}'),(SELECT generation FROM eb_private.instance_credential_generations WHERE user_id='${id(1)}'))`,
      ),
    ).toEqual(["attempting", "active", null, 1, 1]);
  });
  it.each([
    `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`,
    `UPDATE public.users SET disabled_at=now() WHERE id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='${id(1)}';`,
    `UPDATE auth.users SET encrypted_password='synthetic-other' WHERE id='${id(1)}';SET CONSTRAINTS ALL IMMEDIATE;SET CONSTRAINTS ALL DEFERRED;`,
    `UPDATE ${table} SET issued_at=issued_at-interval '1 hour',expires_at=expires_at-interval '1 hour';`,
  ])(
    "fences changed target or lifetime at the final password transaction %#",
    async (change) => {
      expect(
        await run(
          attemptSetup +
            change +
            snapshot +
            refused(reset, "EB_DENIED", "42501"),
          unchanged,
        ),
      ).toBe(true);
    },
  );
  it("does not bind a managed grant to an unrelated administrator's credentials", async () => {
    expect(
      await run(
        attemptSetup +
          `UPDATE auth.users SET encrypted_password='synthetic-unrelated' WHERE id='${id(5)}';` +
          reset,
        `${outcome}->>'state'`,
      ),
    ).toBe("committed");
  });
  it("permanently retires a grant after an administrator is demoted and restored", async () => {
    expect(
      await run(
        attemptSetup +
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';
      UPDATE public.instance_members SET role='administrator' WHERE user_id='${id(1)}';` +
          refused(reset, "EB_DENIED", "42501"),
        `jsonb_build_array((SELECT state FROM ${table}),${outcome}->>'state',(SELECT encrypted_password FROM auth.users WHERE id='${id(1)}'))`,
      ),
    ).toEqual(["revoked", "attempting", null]);
  });
  it("retires the recovered administrator's earlier member grants at credential commit", async () => {
    const member = {
      command: "instance-member-reset.issue",
      requestId: id(6020),
      tokenDigest: "ef".repeat(32),
      target: { ...target, userId: id(2), email: "member2@example.test" },
    };
    expect(
      await run(
        `RESET ROLE;${claims()}SELECT public.fn_instance_member_reset_issue(${json(member)});RESET ROLE;${service}` +
          attemptSetup +
          reset,
        `jsonb_build_array((SELECT state FROM ${table} WHERE authority_kind='management'),
      (SELECT state FROM ${table} WHERE authority_kind='member'),(SELECT encrypted_password FROM auth.users WHERE id='${id(2)}'))`,
      ),
    ).toEqual(["consumed", "revoked", null]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "owner reset grant concurrency at %s",
  (isolation) => {
    it("serializes current administrator eligibility with concurrent demotion", async () => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        await database.sql(seed);
        const bodies = [
          `PERFORM ${invoke("issue")};RETURN 'issued';`,
          `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';RETURN 'demoted';`,
        ];
        const outputs = await synchronizedSql(
          database,
          isolation,
          bodies.map((body) => ({
            prepare: `CREATE FUNCTION pg_temp.change_owner() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body}
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;`,
            run: "SELECT pg_temp.change_owner()",
          })),
        );
        if (isolation === "READ COMMITTED") {
          expect(outputs[1]).toBe("demoted");
          expect(["issued", "denied"]).toContain(outputs[0]);
        } else {
          expect(
            outputs.filter((value) => value === "stale-snapshot"),
          ).toHaveLength(1);
          expect(
            outputs.filter((value) => ["issued", "demoted"].includes(value)),
          ).toHaveLength(1);
        }
        expect(
          await database.sql(`SELECT count(*) FROM ${table} r WHERE r.state='active'
          AND NOT EXISTS(SELECT 1 FROM public.instance_members m WHERE m.user_id=r.target_user_id AND m.role='administrator')`),
        ).toBe("0");
        expect(await database.sql(`SELECT count(*) FROM ${table}`)).toBe(
          outputs[0] === "issued" ? "1" : "0",
        );
      } finally {
        await database.dispose();
      }
    });
    it("settles only one terminal outcome when reset and refusal race", async () => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        const prepared: unknown = JSON.parse(
          (
            await database.sql(`\\set QUIET on
          BEGIN;${seed}${service}${attemptSetup}SELECT jsonb_build_object('original',${original},'permit',${saved("permit")});COMMIT;`)
          )
            .split("\n")
            .at(-1) ?? "",
        );
        const settings = `SELECT set_config('synthetic.original',(${json(prepared)}->'original')::text,false);
          SELECT set_config('synthetic.permit',(${json(prepared)}->'permit')::text,false);`;
        const outputs = await synchronizedSql(
          database,
          isolation,
          [
            reset + "RETURN 'committed';",
            `RETURN public.fn_instance_member_reset_refuse(${original})->>'state';`,
          ].map((body) => ({
            prepare:
              settings +
              `CREATE FUNCTION pg_temp.finish_owner() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body}
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;`,
            run: "SELECT pg_temp.finish_owner()",
          })),
        );
        if (isolation === "READ COMMITTED")
          expect([
            ["committed", "committed"],
            ["denied", "refused"],
          ]).toContainEqual(outputs);
        else {
          expect(
            outputs.filter((value) => value === "stale-snapshot"),
          ).toHaveLength(1);
          expect(
            outputs.filter((value) => ["committed", "refused"].includes(value)),
          ).toHaveLength(1);
        }
        const terminal: unknown = JSON.parse(
          await database.sql(`SELECT jsonb_build_array((SELECT state FROM eb_private.instance_member_reset_attempts),
          (SELECT state FROM ${table}),(SELECT encrypted_password FROM auth.users WHERE id='${id(1)}'),
          (SELECT count(*) FROM auth.sessions WHERE user_id='${id(1)}'),(SELECT count(*) FROM eb_private.instance_credential_statements));`),
        );
        expect([
          ["committed", "consumed", "synthetic-owner-reset", 0, 0],
          ["refused", "active", null, 1, 0],
        ]).toContainEqual(terminal);
      } finally {
        await database.dispose();
      }
    });
    it.each(["same original", "competing originals"] as const)(
      "serializes %s",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(seed);
          const outputs = await synchronizedSql(
            database,
            isolation,
            [issue, kind === "same original" ? issue : next].map((input) => ({
              prepare: `CREATE FUNCTION pg_temp.issue_owner() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
          PERFORM ${invoke("issue", input)};RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.issue_owner() TO service_role;`,
              run: `${service}SELECT pg_temp.issue_owner()`,
            })),
          );
          expect(outputs.filter((value) => value === "committed").length).toBe(
            isolation === "READ COMMITTED" ? 2 : 1,
          );
          expect(
            outputs.every(
              (value) => value === "committed" || value === "stale-snapshot",
            ),
          ).toBe(true);
          expect(
            await database.sql(
              `SELECT count(*) FROM ${table} WHERE state='active'`,
            ),
          ).toBe("1");
          expect(await database.sql(`SELECT count(*) FROM ${table}`)).toBe(
            kind === "competing originals" && isolation === "READ COMMITTED"
              ? "2"
              : "1",
          );
        } finally {
          await database.dispose();
        }
      },
    );
  },
);

it("preserves an existing member grant when the authority migration is installed", async () => {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    const previous = {
      ...manifest,
      migrations: manifest.migrations.filter(
        (value) => value.id < "0200_instance_owner_recovery",
      ),
    };
    await database.sql(migrationTransaction(previous, "hosted", sources));
    const member = {
      command: "instance-member-reset.issue",
      requestId: id(6030),
      tokenDigest: "ef".repeat(32),
      target: { ...target, userId: id(2), email: "member2@example.test" },
    };
    const before = await database.sql(`\\set QUIET on
      BEGIN;${seed}${claims()}SELECT public.fn_instance_member_reset_issue(${json(member)});COMMIT;`);
    const receipt: unknown = JSON.parse(before.split("\n").at(-1) ?? "");
    // Exercise the new DDL against synthetic existing rows in this owned disposable database only.
    await database.sql(
      "BEGIN;" +
        sources["supabase/migrations/0200_instance_owner_recovery.sql"] +
        "COMMIT;",
    );
    expect(
      JSON.parse(
        await database.sql(
          `SELECT eb_private.fn_instance_member_reset_issue_receipt(id) FROM ${table}`,
        ),
      ),
    ).toEqual(receipt);
    expect(
      await database.sql(`SELECT authority_kind,actor_id,actor_user_version,actor_membership_version,actor_credential_generation,
      eb_private.fn_instance_member_reset_authorized(id,target_credential_generation,clock_timestamp()) FROM ${table}`),
    ).toBe(`member|${id(1)}|2|1|1|t`);
    expect(
      await database.sql(
        `SELECT has_function_privilege('authenticated','public.fn_instance_owner_recovery_issue(jsonb)','EXECUTE')`,
      ),
    ).toBe("f");
  } finally {
    await database.dispose();
  }
});
