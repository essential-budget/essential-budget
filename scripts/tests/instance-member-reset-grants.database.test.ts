import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  matchesInstanceMemberResetIssueReceipt,
  parseInstanceMemberResetIssueReceipt,
} from "../../packages/core/src/instance-member-reset.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const table = "eb_private.instance_member_resets";
const seed = `${fixture}UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';`;
const issue = {
  command: "instance-member-reset.issue",
  requestId: id(4500),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member2@example.test",
  },
};
const next = { ...issue, requestId: id(4501), tokenDigest: "cd".repeat(32) };
const invoke = (input: unknown = issue, read = false) =>
  `public.fn_instance_member_reset_issue${read ? "_read" : ""}(${json(input)})`;
const save = (input: unknown = issue, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',${invoke(input)}::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const state = `jsonb_build_array(${[table, "public.mutation_receipts", "public.scope_revisions", "public.scope_changes", "public.change_delivery", "public.instance_members", "public.budget_access", "auth.users", "auth.sessions", "eb_private.instance_credential_generations"].map((name) => `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM ${name} t)`).join(",")})`;
const unchanged = `${state}=current_setting('synthetic.before')::jsonb`;
const grantState = `(SELECT state FROM ${table} WHERE request_id='${issue.requestId}')`;
const refuse = (
  input: unknown = issue,
  message = "EB_INVALID_INPUT",
  code = "22023",
  read = false,
) => `DO $test$ BEGIN
  BEGIN PERFORM ${invoke(input, read)}; EXCEPTION WHEN SQLSTATE '${code}' THEN
    IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected exact reset grant refusal';END $test$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("protected member reset grant issuance", () => {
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
    actor = 1,
  ): Promise<unknown> {
    const output = await database.sql(`\\set QUIET on
      BEGIN;${seed}${setup}SELECT set_config('synthetic.before',(${state})::text,true);
      ${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${expression});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-1) ?? "");
  }
  it.each([1, 5])(
    "allows current administrator %s and captures only server-owned authority",
    async (actor) => {
      const output = await run(
        save(),
        `jsonb_build_array(${saved()},(SELECT instance_id FROM eb_private.identity_state),
      (SELECT jsonb_build_array(actor_id,target_user_id,actor_user_version,actor_membership_version,actor_credential_generation,
        target_credential_generation,token_digest,state,retired_at,extract(epoch FROM expires_at-issued_at)) FROM ${table}),
      (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),
      (SELECT jsonb_agg(scope_id) FROM public.scope_changes),(SELECT count(*) FROM auth.sessions))`,
        "",
        actor,
      );
      const [receipt, instance, grant, receipts, changes, audience, sessions] =
        output as unknown[];
      expect(parseInstanceMemberResetIssueReceipt(receipt)).toMatchObject({
        target: issue.target,
        scopeRevision: 1,
      });
      expect(
        matchesInstanceMemberResetIssueReceipt(
          issue,
          receipt,
          id(actor),
          instance,
        ),
      ).toBe(true);
      expect(grant).toEqual([
        id(actor),
        id(2),
        2,
        1,
        1,
        1,
        issue.tokenDigest,
        "active",
        null,
        1800,
      ]);
      expect([receipts, changes, audience, sessions]).toEqual([
        1,
        1,
        [id(actor)],
        6,
      ]);
      expect(JSON.stringify(receipt)).not.toContain(issue.tokenDigest);
    },
  );
  it("uses elapsed minutes independently of the session time zone", async () => {
    const receipt = parseInstanceMemberResetIssueReceipt(
      await run(`SET LOCAL TIME ZONE 'America/New_York';${save()}`),
    );
    expect(Date.parse(receipt.expiresAt) - Date.parse(receipt.issuedAt)).toBe(
      1800000,
    );
  });
  it("accepts exact maximum safe target versions", async () => {
    const input = {
      ...issue,
      target: {
        ...issue.target,
        userVersion: Number.MAX_SAFE_INTEGER,
        membershipVersion: Number.MAX_SAFE_INTEGER,
      },
    };
    const receipt = parseInstanceMemberResetIssueReceipt(
      await run(
        save(input),
        saved(),
        `UPDATE public.users SET version=9007199254740991 WHERE id='${id(2)}';
       UPDATE public.instance_members SET version=9007199254740991 WHERE user_id='${id(2)}';`,
      ),
    );
    expect(receipt.target).toEqual(input.target);
  });
  it("allows an ordinary instance member who owns a budget as the reset target", async () => {
    const input = {
      ...issue,
      target: { ...issue.target, userId: id(4), email: "member4@example.test" },
    };
    expect(
      parseInstanceMemberResetIssueReceipt(await run(save(input))).target,
    ).toEqual(input.target);
  });
  it.each([2, 4, 6])(
    "refuses member or budget owner %s without touching reset or financial state",
    async (actor) => {
      expect(
        await run(refuse(issue, "EB_DENIED", "42501"), unchanged, "", actor),
      ).toBe(true);
    },
  );
  it("refuses a current Auth identity without membership", async () => {
    expect(
      await run(
        refuse(issue, "EB_MEMBERSHIP_REQUIRED", "42501"),
        unchanged,
        "",
        3,
      ),
    ).toBe(true);
  });
  it.each([
    null,
    [],
    {},
    { ...issue, command: "instance-member-reset.redeem" },
    { ...issue, actorId: id(5) },
    { ...issue, instanceId: id(44) },
    { ...issue, expiresAt: "2099-01-01T00:00:00Z" },
    { ...issue, token: issue.tokenDigest },
    { ...issue, password: "synthetic-password" },
    { ...issue, requestId: "invalid" },
    { ...issue, requestId: null },
    { ...issue, target: null },
    { ...issue, target: [] },
    ...["role", "active", "generation", "password", "resetId"].map((key) => ({
      ...issue,
      target: { ...issue.target, [key]: "synthetic" },
    })),
    ...[0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1, "2", null].flatMap(
      (version) => [
        { ...issue, target: { ...issue.target, userVersion: version } },
        { ...issue, target: { ...issue.target, membershipVersion: version } },
      ],
    ),
    ...["invalid", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", null].map(
      (userId) => ({ ...issue, target: { ...issue.target, userId } }),
    ),
    ...[
      null,
      1,
      "invalid",
      " Member2@example.test",
      "member2@example.test ",
      "MEMBER2@example.test",
      "a".repeat(255),
    ].map((email) => ({ ...issue, target: { ...issue.target, email } })),
    ...[
      null,
      1,
      "a".repeat(63),
      "a".repeat(65),
      "AB".repeat(32),
      "z".repeat(64),
    ].map((tokenDigest) => ({ ...issue, tokenDigest })),
  ])(
    "rejects malformed or authority-bearing input %# atomically",
    async (input) => {
      expect(await run(refuse(input), unchanged)).toBe(true);
      expect(
        await run(refuse(input, "EB_INVALID_INPUT", "22023", true), unchanged),
      ).toBe(true);
    },
  );
  it.each([1, 3, 5, 99])(
    "refuses self, administrator, nonmember or missing target %s",
    async (target) => {
      const input = {
        ...issue,
        target: {
          ...issue.target,
          userId: id(target),
          email: `member${target}@example.test`,
        },
      };
      expect(await run(refuse(input, "EB_DENIED", "42501"), unchanged)).toBe(
        true,
      );
    },
  );
  it.each([
    [
      "disabled",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(2)}';`,
    ],
    [
      "banned",
      `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(2)}';`,
    ],
    [
      "deleted",
      `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(2)}';`,
    ],
    [
      "email changed",
      `UPDATE auth.users SET email='other@example.test' WHERE id='${id(2)}';`,
    ],
    [
      "duplicate email",
      `UPDATE auth.users SET email='MEMBER2@example.test' WHERE id='${id(4)}';`,
    ],
    [
      "missing generation",
      `DELETE FROM eb_private.instance_credential_generations WHERE user_id='${id(2)}';`,
    ],
  ])("refuses a target with %s", async (_label, setup) => {
    expect(
      await run(refuse(issue, "EB_DENIED", "42501"), unchanged, setup),
    ).toBe(true);
  });
  it.each(["userVersion", "membershipVersion"] as const)(
    "refuses stale %s without superseding another grant",
    async (field) => {
      const input = { ...next, target: { ...next.target, [field]: 3 } };
      expect(
        await run(
          `${save()}${refuse(input, "EB_VERSION_CONFLICT", "P0001")}`,
          grantState,
        ),
      ).toBe("active");
    },
  );
  it("replays one original without a second grant, change event or credential write", async () => {
    expect(
      await run(
        `${save()}${save(issue, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},
      (SELECT count(*) FROM ${table}),(SELECT count(*) FROM public.mutation_receipts),
      (SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery),
      (SELECT generation FROM eb_private.instance_credential_generations WHERE user_id='${id(2)}'))`,
      ),
    ).toEqual([true, 1, 1, 1, 1, 1]);
  });
  it("reads an absent original without issuing a grant", async () => {
    expect(
      await run(
        `SELECT set_config('synthetic.receipt',${invoke(issue, true)}::text,true);`,
        `jsonb_build_array(${saved()},${unchanged})`,
      ),
    ).toEqual([null, true]);
  });
  it.each([
    { ...issue, tokenDigest: "ef".repeat(32) },
    { ...issue, target: { ...issue.target, userVersion: 3 } },
    { ...issue, target: { ...issue.target, userId: id(4) } },
  ])(
    "rejects changed original intent %# for writes and reads",
    async (input) => {
      expect(
        await run(
          `${save()}${refuse(input, "EB_DUPLICATE_REQUEST_MISMATCH")}${refuse(input, "EB_DUPLICATE_REQUEST_MISMATCH", "22023", true)}`,
          `(SELECT count(*) FROM ${table})`,
        ),
      ).toBe(1);
    },
  );
  it("reserves request identity across other mutation commands", async () => {
    const other = {
      command: "instance-invitation.issue",
      requestId: issue.requestId,
      tokenDigest: issue.tokenDigest,
    };
    expect(
      await run(
        `SELECT public.fn_instance_invitation_mutate(${json(other)});
      ${refuse(issue, "EB_DUPLICATE_REQUEST_MISMATCH")}${refuse(issue, "EB_DUPLICATE_REQUEST_MISMATCH", "22023", true)}`,
        `(SELECT count(*) FROM ${table})`,
      ),
    ).toBe(0);
  });
  it("supersedes an older grant across administrators while keeping its original receipt immutable", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;${claims(5)}${save(next, "next")}
      RESET ROLE;${claims()}${save(issue, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT jsonb_agg(state ORDER BY request_id) FROM ${table}),
      (SELECT count(*) FROM ${table} WHERE state='active'))`,
      ),
    ).toEqual([true, ["superseded", "active"], 1]);
  });
  it("cannot renew a capability digest with a new request", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...next, tokenDigest: issue.tokenDigest }, "EB_VERSION_CONFLICT", "P0001")}`,
        grantState,
      ),
    ).toBe("active");
  });
  it("rolls back supersession, receipts and convergence if the new issuance cannot advance its revision", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';
      ${claims()}${refuse(next, "EB_REVISION_OVERFLOW", "22003")}`,
        `jsonb_build_array(${grantState},(SELECT count(*) FROM ${table}),(SELECT count(*) FROM public.mutation_receipts),
      (SELECT count(*) FROM public.scope_changes))`,
      ),
    ).toEqual(["active", 1, 1, 1]);
  });
  it("keeps historical issuer reads private to the original current administrator", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;${claims(5)}SELECT set_config('synthetic.other',${invoke(issue, true)}::text,true);`,
        saved("other"),
      ),
    ).toBe(null);
  });
  it("refuses historical receipts belonging to another installation", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE eb_private.identity_state SET instance_id='${id(9900)}';${claims()}
      ${refuse(issue, "EB_DENIED", "42501")}${refuse(issue, "EB_DENIED", "42501", true)}`,
        `(SELECT count(*) FROM ${table})`,
      ),
    ).toBe(1);
  });
  it.each([
    [
      "role",
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      "EB_DENIED",
      "EB_DENIED",
    ],
    [
      "membership",
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      "EB_MEMBERSHIP_REQUIRED",
      "EB_DENIED",
    ],
    [
      "session",
      `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
      "EB_UNAUTHENTICATED",
      "EB_UNAUTHENTICATED",
    ],
    [
      "expiry",
      `UPDATE auth.sessions SET not_after='2020-01-01' WHERE user_id='${id(1)}';`,
      "EB_UNAUTHENTICATED",
      "EB_UNAUTHENTICATED",
    ],
    [
      "ban",
      `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(1)}';`,
      "EB_UNAUTHENTICATED",
      "EB_UNAUTHENTICATED",
    ],
    [
      "disabled",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
      "EB_UNAUTHENTICATED",
      "EB_UNAUTHENTICATED",
    ],
  ])(
    "rechecks issuer %s for original issuance and reads",
    async (_label, change, writeError, readError) => {
      expect(
        await run(
          `${save()}RESET ROLE;${change}${claims()}
      ${refuse(issue, writeError, "42501")}${refuse(issue, readError, "42501", true)}`,
          `(SELECT count(*) FROM ${table})`,
        ),
      ).toBe(1);
    },
  );
  it.each([1, 2])(
    "irreversibly retires a grant when identity %s is changed and restored",
    async (user) => {
      for (const change of [
        `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(user)}';UPDATE public.users SET disabled_at=NULL WHERE id='${id(user)}';`,
        `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(user)}';UPDATE auth.users SET banned_until=NULL WHERE id='${id(user)}';`,
        `UPDATE auth.users SET email='changed@example.test' WHERE id='${id(user)}';UPDATE auth.users SET email='member${user}@example.test' WHERE id='${id(user)}';`,
        `DELETE FROM public.instance_members WHERE user_id='${id(user)}';INSERT INTO public.instance_members(user_id,role) VALUES('${id(user)}','${user === 1 ? "administrator" : "member"}');`,
        `UPDATE public.instance_members SET version=version+1 WHERE user_id='${id(user)}';`,
        `UPDATE public.users SET version=version+1 WHERE id='${id(user)}';`,
        `UPDATE auth.users SET encrypted_password='synthetic-change' WHERE id='${id(user)}';UPDATE auth.users SET encrypted_password=NULL WHERE id='${id(user)}';SET CONSTRAINTS ALL IMMEDIATE;`,
      ])
        expect(await run(`${save()}RESET ROLE;${change}`, grantState)).toBe(
          "revoked",
        );
    },
  );
  it("retains a revoked original after target deletion and never reactivates it on issuance replay", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.users WHERE id='${id(2)}';${claims()}${save(issue, "again")}`,
        `jsonb_build_array(${grantState},${saved()}=${saved("again")})`,
      ),
    ).toEqual(["revoked", true]);
  });
  it("retains an issuer's retired original after identity deletion", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.users WHERE id='${id(1)}';`,
        grantState,
      ),
    ).toBe("revoked");
  });
  it("does not retire a grant for no-op identity writes, unrelated settings, or issuer sign-out", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;
      UPDATE public.users SET email=email,version=version,disabled_at=disabled_at;
      UPDATE public.instance_members SET role=role,version=version;
      UPDATE auth.users SET encrypted_password=encrypted_password,banned_until=banned_until,deleted_at=deleted_at;
      UPDATE public.user_settings SET interface_language='es' WHERE user_id='${id(2)}';
      DELETE FROM auth.sessions WHERE user_id='${id(1)}';SET CONSTRAINTS ALL IMMEDIATE;`,
        grantState,
      ),
    ).toBe("active");
  });
  it("uses the new credential generation when issuance follows a password write in the same transaction", async () => {
    expect(
      await run(
        `RESET ROLE;UPDATE auth.users SET encrypted_password='synthetic-change' WHERE id='${id(2)}';
      ${claims()}${save()}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;`,
        `(SELECT jsonb_build_array(state,target_credential_generation) FROM ${table})`,
      ),
    ).toEqual(["active", 2]);
  });
  it("rolls back both immediate lifecycle and deferred credential retirement", async () => {
    for (const change of [
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(2)}';`,
      `UPDATE auth.users SET encrypted_password='synthetic-change' WHERE id='${id(2)}';SET CONSTRAINTS ALL IMMEDIATE;`,
    ])
      expect(
        await run(
          `${save()}RESET ROLE;SAVEPOINT before_change;${change}ROLLBACK TO before_change;`,
          grantState,
        ),
      ).toBe("active");
  });
  it.each(["anon", "service_role"])(
    "denies %s issuance and original-read execution",
    async (role) => {
      expect(
        await run(
          `RESET ROLE;SET LOCAL ROLE ${role};
      DO $test$ BEGIN BEGIN PERFORM ${invoke()};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
        RAISE EXCEPTION 'Expected reset execution denial';END $test$;
      DO $test$ BEGIN BEGIN PERFORM ${invoke(issue, true)};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
        RAISE EXCEPTION 'Expected reset read denial';END $test$;`,
          unchanged,
        ),
      ).toBe(true);
    },
  );
  it.each(["anon", "authenticated", "service_role"])(
    "denies %s direct grant access even with private schema usage",
    async (role) => {
      expect(
        await run(
          `${save()}RESET ROLE;GRANT USAGE ON SCHEMA eb_private TO ${role};SET LOCAL ROLE ${role};
      ${["SELECT * FROM", "DELETE FROM", "TRUNCATE", "UPDATE", "INSERT INTO"]
        .map(
          (operation) => `DO $test$ BEGIN BEGIN
        ${operation} ${table}${operation === "UPDATE" ? " SET state='active',retired_at=NULL" : operation === "INSERT INTO" ? `(id) VALUES('${id(9901)}')` : ""};
        EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected private reset denial';END $test$;`,
        )
        .join("\n")}`,
          grantState,
        ),
      ).toBe("active");
    },
  );
  it("hardens both public functions and every private reset helper", async () => {
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_agg(jsonb_build_array(p.prosecdef,p.proconfig) ORDER BY p.proname)
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','eb_private')
      AND p.proname IN ('fn_instance_member_reset_issue','fn_instance_member_reset_issue_read',
        'fn_instance_member_reset_issue_intent','fn_instance_member_reset_issue_receipt',
        'fn_retire_instance_member_reset_identity','fn_retire_instance_member_reset_credential')`),
      ),
    ).toEqual(
      Array.from({ length: 6 }, () => [true, ["search_path=pg_catalog"]]),
    );
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "%s reset grant serialization",
  (isolation) => {
    it.each([
      "administrator loss",
      "credential change",
      "membership replacement",
    ] as const)(
      "serializes issuance with %s without retaining stale authority",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(seed);
          const change =
            kind === "administrator loss"
              ? `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`
              : kind === "credential change"
                ? `UPDATE auth.users SET encrypted_password='synthetic-new' WHERE id='${id(2)}';`
                : `DELETE FROM public.instance_members WHERE user_id='${id(2)}';
                 INSERT INTO public.instance_members(user_id,role) VALUES('${id(2)}','member');`;
          const participant = (operation: string, authenticate: boolean) => ({
            prepare: `CREATE FUNCTION pg_temp.change_reset_authority() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
              ${operation}RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
              WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;
              GRANT EXECUTE ON FUNCTION pg_temp.change_reset_authority() TO authenticated;`,
            run: `${authenticate ? claims() : ""}SELECT pg_temp.change_reset_authority()`,
          });
          const results = await synchronizedSql(database, isolation, [
            participant(`PERFORM ${invoke()};`, true),
            participant(change, false),
          ]);
          if (isolation === "REPEATABLE READ")
            expect([...results].sort()).toEqual([
              "committed",
              "stale-snapshot",
            ]);
          else {
            expect(results[1]).toBe("committed");
            expect(
              kind === "administrator loss"
                ? ["committed", "denied"]
                : ["committed"],
            ).toContain(results[0]);
          }
          expect(
            await database.sql(`SELECT count(*) FROM ${table} r WHERE r.state='active' AND
            (NOT EXISTS(SELECT 1 FROM public.instance_members m WHERE m.user_id=r.actor_id AND m.role='administrator')
              OR r.target_credential_generation<>(SELECT generation FROM eb_private.instance_credential_generations WHERE user_id=r.target_user_id))`),
          ).toBe("0");
          if (isolation === "READ COMMITTED" && kind === "administrator loss")
            expect(
              await database.sql(
                `SELECT count(*) FROM ${table} WHERE state='active'`,
              ),
            ).toBe("0");
          expect(await database.sql(`SELECT count(*) FROM ${table}`)).toBe(
            results[0] === "committed" ? "1" : "0",
          );
        } finally {
          await database.dispose();
        }
      },
    );
    it.each(["same original", "competing originals"] as const)(
      "serializes %s without duplicate live grants",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(seed);
          const inputs = [issue, kind === "same original" ? issue : next];
          const output = await synchronizedSql(
            database,
            isolation,
            inputs.map((input) => ({
              prepare: `CREATE FUNCTION pg_temp.issue_reset() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
          PERFORM ${invoke(input)};RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.issue_reset() TO authenticated;`,
              run: `${claims()}SELECT pg_temp.issue_reset()`,
            })),
          );
          expect(output.sort()).toEqual(
            isolation === "READ COMMITTED"
              ? ["committed", "committed"]
              : ["committed", "stale-snapshot"],
          );
          const count =
            isolation === "READ COMMITTED" && kind === "competing originals"
              ? 2
              : 1;
          expect(
            await database.sql(`SELECT (SELECT count(*) FROM ${table}),(SELECT count(*) FROM ${table} WHERE state='active'),
        (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes)`),
          ).toBe(`${count}|1|${count}|${count}`);
        } finally {
          await database.dispose();
        }
      },
    );
  },
);

it("checks wall-clock session expiry after waiting for the identity serialization lock", async () => {
  const database = await DisposableDatabase.create();
  let control: Promise<string> | undefined,
    attempt: Promise<string> | undefined;
  const waitFor = async (query: string) => {
    for (let n = 0; n < 100; n++) {
      if ((await database.sql(query)) === "1") return;
      await setTimeout(25);
    }
    throw new Error("Reset issuance expiry barrier timed out");
  };
  try {
    await initialize(database);
    await database.sql(seed);
    control =
      database.sql(`SET application_name='synthetic-reset-expiry-control';BEGIN;
      SELECT eb_private.fn_lock_identity();UPDATE auth.sessions SET not_after=clock_timestamp()+interval '3 seconds' WHERE id='${id(101)}';
      SELECT pg_sleep(4);SELECT to_char(not_after AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') FROM auth.sessions WHERE id='${id(101)}';COMMIT;`);
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-reset-expiry-control' AND wait_event='PgSleep'",
    );
    attempt =
      database.sql(`SET application_name='synthetic-reset-expiry-attempt';
      CREATE FUNCTION pg_temp.expired_reset() RETURNS jsonb LANGUAGE plpgsql AS $test$ BEGIN
        PERFORM ${invoke()};RETURN jsonb_build_object('result','unexpected');
        EXCEPTION WHEN insufficient_privilege THEN
          RETURN jsonb_build_object('result',SQLERRM,'started',to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
      END $test$;GRANT EXECUTE ON FUNCTION pg_temp.expired_reset() TO authenticated;
      BEGIN;${claims()}SELECT pg_temp.expired_reset();COMMIT;`);
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-reset-expiry-attempt' AND wait_event IN ('transactionid','tuple')",
    );
    const [held, result] = await Promise.all([control, attempt]);
    const deadline = held.split("\n").at(-2) ?? "";
    const parsed = JSON.parse(result.split("\n").at(-2) ?? "");
    expect(parsed.result).toBe("EB_UNAUTHENTICATED");
    expect(typeof parsed.started).toBe("string");
    expect(parsed.started < deadline).toBe(true);
    expect(
      await database.sql(`SELECT (SELECT count(*) FROM ${table}),(SELECT count(*) FROM public.mutation_receipts),
      (SELECT count(*) FROM public.scope_changes)`),
    ).toBe("0|0|0");
  } finally {
    await Promise.allSettled(
      [control, attempt].filter((task) => task !== undefined),
    );
    await database.dispose();
  }
});

it("does not install reset grants or callable issuance in the local schema", async () => {
  const database = await DisposableDatabase.create();
  try {
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
    expect(
      await database.sql(`SELECT to_regclass('${table}') IS NULL
      AND to_regprocedure('public.fn_instance_member_reset_issue(jsonb)') IS NULL
      AND to_regprocedure('public.fn_instance_member_reset_issue_read(jsonb)') IS NULL`),
    ).toBe("t");
  } finally {
    await database.dispose();
  }
});
