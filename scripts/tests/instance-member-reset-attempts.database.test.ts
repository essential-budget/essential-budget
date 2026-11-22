import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseInstanceMemberResetOutcome } from "../../packages/core/src/instance-member-reset.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const grants = "eb_private.instance_member_resets",
  attempts = "eb_private.instance_member_reset_attempts",
  seed = `${fixture}UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';`;
const issue = {
  command: "instance-member-reset.issue",
  requestId: id(4900),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member2@example.test",
  },
};
const next = { ...issue, requestId: id(4901), tokenDigest: "cd".repeat(32) };
const original = "current_setting('synthetic.intent')::jsonb";
const grantId = `(${original}->>'resetId')::uuid`;
const reserve = (input = original) =>
  `eb_private.fn_instance_member_reset_attempt_reserve(${input})`;
const read = (input = original) =>
  `eb_private.fn_instance_member_reset_attempt_read(${input})`;
const saved = (key = "attempt") => `current_setting('synthetic.${key}')::jsonb`;
const save = (key = "attempt", input = original) =>
  `SELECT set_config('synthetic.${key}',${reserve(input)}::text,true);`;
const setupOriginal = `${seed}${claims()}
  SELECT set_config('synthetic.issue',public.fn_instance_member_reset_issue(${json(issue)})::text,true);
  RESET ROLE;
  SELECT set_config('synthetic.intent',jsonb_build_object('resetId',${saved("issue")}->>'resetId',
    'requestId','${id(4910)}','tokenDigest','${issue.tokenDigest}')::text,true);`;
const protectedState = `jsonb_build_array(${[
  grants,
  "public.mutation_receipts",
  "public.scope_revisions",
  "public.scope_changes",
  "public.change_delivery",
  "public.instance_members",
  "public.budget_access",
  "auth.users",
  "auth.sessions",
  "eb_private.instance_credential_generations",
]
  .map(
    (table) =>
      `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM ${table} t)`,
  )
  .join(",")})`;
const unchanged = `${protectedState}=current_setting('synthetic.before')::jsonb`;
const refused = (
  expression: string,
  message = "EB_DENIED",
  code = "42501",
) => `DO $test$ BEGIN
  BEGIN PERFORM ${expression};EXCEPTION WHEN SQLSTATE '${code}' THEN
    IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected exact reset attempt refusal';END $test$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("private one-attempt reset reservation", () => {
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
    expression: string,
    setup = "",
  ): Promise<unknown> {
    const output = await database.sql(`\\set QUIET on
      BEGIN;${setupOriginal}${setup}
      SELECT set_config('synthetic.before',(${protectedState})::text,true);
      ${body}RESET ROLE;SELECT to_jsonb(${expression});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-1) ?? "");
  }
  it("reserves exactly one original without changing credentials, grants, membership or financial access", async () => {
    const output = await run(
      save(),
      `jsonb_build_array(${saved()},${read()},${unchanged},(SELECT count(*) FROM ${attempts}),
        (SELECT count(*) FROM ${attempts} WHERE attempted_at>= (SELECT issued_at FROM ${grants} WHERE id=reset_id)))`,
    );
    const [reservation, outcome, untouched, count, timeOrder] =
      output as unknown[];
    const parsed = parseInstanceMemberResetOutcome(outcome);
    expect(parsed).toMatchObject({ state: "attempting", requestId: id(4910) });
    expect(reservation).toEqual({
      dispatch: true,
      attemptToken: expect.stringMatching(/^[a-f0-9-]{36}$/),
      outcome: parsed,
    });
    expect([untouched, count, timeOrder]).toEqual([true, 1, 1]);
    expect(JSON.stringify(outcome)).not.toContain(issue.tokenDigest);
  });
  it("returns the original without another permit or token on exact repetition", async () => {
    expect(
      await run(
        `${save()}${save("repeat")}`,
        `jsonb_build_array(${saved("repeat")} = jsonb_build_object('dispatch',false,'outcome',${saved()}->'outcome'),
      (SELECT count(*) FROM ${attempts}),${unchanged})`,
      ),
    ).toEqual([true, 1, true]);
  });
  it("refuses a different request for a reserved grant and reads that different original as absent", async () => {
    const changed = `${original}||${json({ requestId: id(4911) })}`;
    const output = await run(
      `${save()}${refused(reserve(changed), "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
      `jsonb_build_array(${read(changed)},(SELECT count(*) FROM ${attempts}),${unchanged})`,
    );
    const [outcome, count, untouched] = output as unknown[];
    expect(parseInstanceMemberResetOutcome(outcome)).toMatchObject({
      state: "absent",
      requestId: id(4911),
    });
    expect([count, untouched]).toEqual([1, true]);
  });
  it("reads an absent original without writing or reserving it", async () => {
    const output = await run(
      "",
      `jsonb_build_array(${read()},(SELECT count(*) FROM ${attempts}),${unchanged})`,
    );
    const [outcome, count, untouched] = output as unknown[];
    expect(parseInstanceMemberResetOutcome(outcome)).toMatchObject({
      state: "absent",
      requestId: id(4910),
    });
    expect([count, untouched]).toEqual([0, true]);
  });
  it("preserves exact refusal when no grant rows exist", async () => {
    expect(
      await run(
        refused(reserve()) + refused(read()),
        `jsonb_build_array((SELECT count(*) FROM ${attempts}),${unchanged})`,
        `DELETE FROM ${grants};`,
      ),
    ).toEqual([0, true]);
  });
  it.each(["reserve", "read"] as const)(
    "rejects malformed %s originals without granting authority",
    async (operation) => {
      const invoke = operation === "reserve" ? reserve : read;
      const invalid = [
        "NULL",
        "'null'::jsonb",
        "'[]'::jsonb",
        "'{}'::jsonb",
        `${original}-'resetId'`,
        `${original}-'requestId'`,
        `${original}-'tokenDigest'`,
        `${original}||${json({ resetId: "invalid" })}`,
        `${original}||${json({ requestId: 1 })}`,
        `${original}||${json({ tokenDigest: "AB".repeat(32) })}`,
        `${original}||${json({ tokenDigest: "ab".repeat(31) })}`,
        `${original}||${json({ tokenDigest: null })}`,
        `${original}||${json({ password: "synthetic forbidden password" })}`,
        `${original}||${json({ token: "ab".repeat(32) })}`,
        `${original}||${json({ actorId: id(1) })}`,
        `${original}||${json({ instanceId: id(40) })}`,
        `${original}||${json({ expiresAt: "2026-11-16T12:00:00.000Z" })}`,
        `${original}||${json({ retry: true })}`,
      ];
      expect(
        await run(
          invalid
            .map((input) => refused(invoke(input), "EB_INVALID_INPUT", "22023"))
            .join(""),
          `jsonb_build_array((SELECT count(*) FROM ${attempts}),${unchanged})`,
        ),
      ).toEqual([0, true]);
    },
  );
  it.each(["reserve", "read"] as const)(
    "requires exact grant digest and installation on %s",
    async (operation) => {
      const invoke = operation === "reserve" ? reserve : read;
      expect(
        await run(
          refused(
            invoke(`${original}||${json({ tokenDigest: "00".repeat(32) })}`),
          ) + refused(invoke(`${original}||${json({ resetId: id(4999) })}`)),
          `jsonb_build_array((SELECT count(*) FROM ${attempts}),${unchanged})`,
        ),
      ).toEqual([0, true]);
      expect(
        await run(
          refused(invoke()),
          `jsonb_build_array((SELECT count(*) FROM ${attempts}),${unchanged})`,
          `UPDATE eb_private.identity_state SET instance_id='${id(4999)}';`,
        ),
      ).toEqual([0, true]);
    },
  );
  it.each(["anon", "authenticated", "service_role"] as const)(
    "exposes no table or helper privilege to %s",
    async (role) => {
      expect(
        await run(
          `SET LOCAL ROLE ${role};DO $test$ BEGIN
        BEGIN PERFORM ${reserve()};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
        RAISE EXCEPTION 'Private reservation unexpectedly exposed';END $test$;RESET ROLE;`,
          `jsonb_build_array(has_table_privilege('${role}','${attempts}','SELECT,INSERT,UPDATE,DELETE'),
      EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private'
        AND p.proname IN ('fn_instance_member_reset_attempt_intent','fn_require_instance_member_reset_original',
          'fn_instance_member_reset_attempt_outcome','fn_instance_member_reset_attempt_reserve','fn_instance_member_reset_attempt_read')
        AND has_function_privilege('${role}',p.oid,'EXECUTE')),(SELECT count(*) FROM ${attempts}),${unchanged})`,
        ),
      ).toEqual([false, false, 0, true]);
    },
  );
  const changes = [
    [
      "issuer email",
      `UPDATE auth.users SET email='different@example.test' WHERE id='${id(1)}';`,
    ],
    [
      "issuer disabled",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
    ],
    [
      "issuer role",
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
    ],
    [
      "issuer membership",
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
    ],
    [
      "issuer credential",
      `UPDATE auth.users SET encrypted_password='synthetic-changed' WHERE id='${id(1)}';`,
    ],
    [
      "issuer ban",
      `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}';`,
    ],
    [
      "target email",
      `UPDATE auth.users SET email='different@example.test' WHERE id='${id(2)}';`,
    ],
    [
      "target disabled",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(2)}';`,
    ],
    [
      "target administrator",
      `UPDATE public.instance_members SET role='administrator' WHERE user_id='${id(2)}';`,
    ],
    [
      "target membership",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    ],
    [
      "target credential",
      `UPDATE auth.users SET encrypted_password='synthetic-changed' WHERE id='${id(2)}';`,
    ],
    [
      "target ban",
      `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(2)}';`,
    ],
    [
      "target soft deletion",
      `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(2)}';`,
    ],
    [
      "target version",
      `UPDATE public.users SET version=version+1 WHERE id='${id(2)}';`,
    ],
    [
      "issuer version",
      `UPDATE public.users SET version=version+1 WHERE id='${id(1)}';`,
    ],
    [
      "issuer membership version",
      `UPDATE public.instance_members SET version=version+1 WHERE user_id='${id(1)}';`,
    ],
    [
      "target membership version",
      `UPDATE public.instance_members SET version=version+1 WHERE user_id='${id(2)}';`,
    ],
    [
      "ambiguous canonical email",
      `UPDATE auth.users SET email='MEMBER2@example.test' WHERE id='${id(4)}';`,
    ],
    [
      "missing issuer generation",
      `DELETE FROM eb_private.instance_credential_generations WHERE user_id='${id(1)}';`,
    ],
    [
      "missing target generation",
      `DELETE FROM eb_private.instance_credential_generations WHERE user_id='${id(2)}';`,
    ],
  ] as const;
  it.each(changes)(
    "rechecks current %s independently of cached active state",
    async (_name, change) => {
      expect(
        await run(
          refused(reserve()),
          `jsonb_build_array((SELECT count(*) FROM ${attempts}),${unchanged})`,
          `${change}UPDATE ${grants} SET state='active',retired_at=NULL WHERE id=${grantId};`,
        ),
      ).toEqual([0, true]);
    },
  );
  it.each(["expired", "future", "revoked", "superseded"] as const)(
    "does not reserve a %s grant",
    async (kind) => {
      const setup =
        kind === "expired" || kind === "future"
          ? `SELECT set_config('synthetic.time',date_trunc('milliseconds',clock_timestamp())::text,true);
        UPDATE ${grants} SET issued_at=current_setting('synthetic.time')::timestamptz${kind === "expired" ? "-interval '31 minutes'" : "+interval '1 minute'"},
        expires_at=current_setting('synthetic.time')::timestamptz${kind === "expired" ? "-interval '1 minute'" : "+interval '31 minutes'"} WHERE id=${grantId};`
          : `UPDATE ${grants} SET state='${kind}',retired_at=issued_at WHERE id=${grantId};`;
      expect(
        await run(
          refused(reserve()),
          `jsonb_build_array((SELECT count(*) FROM ${attempts}),${unchanged})`,
          setup,
        ),
      ).toEqual([0, true]);
    },
  );
  it("retains delegated grant authority after issuer sign-out", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array(${saved()}->'dispatch',${unchanged})`,
        `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
      ),
    ).toEqual([true, true]);
  });
  it("rolls reservation back with its transaction and returns to an absent original", async () => {
    const output = await run(
      `SAVEPOINT before_attempt;${save()}ROLLBACK TO before_attempt;`,
      `jsonb_build_array(${read()},(SELECT count(*) FROM ${attempts}),${unchanged})`,
    );
    const [outcome, count, untouched] = output as unknown[];
    expect(parseInstanceMemberResetOutcome(outcome).state).toBe("absent");
    expect([count, untouched]).toEqual([0, true]);
  });
  it("retains an original across target identity deletion without another permit", async () => {
    const output = await run(
      `${save()}DELETE FROM auth.users WHERE id='${id(2)}';${save("repeat")}`,
      `jsonb_build_array(${saved("repeat")},${read()},(SELECT count(*) FROM ${attempts}))`,
    );
    const [reservation, outcome, count] = output as unknown[];
    expect(parseInstanceMemberResetOutcome(outcome).state).toBe("attempting");
    expect(reservation).toEqual({ dispatch: false, outcome });
    expect(count).toBe(1);
  });
  it.each([
    "state='unknown'",
    "completed_at=attempted_at",
    "state='committed'",
    "state='refused',completed_at=attempted_at-interval '1 millisecond'",
    "state='committed',completed_at='infinity'",
    "state='committed',completed_at=attempted_at+interval '1 microsecond'",
    "attempted_at='-infinity'",
  ])("rejects invalid durable attempt state: %s", async (change) => {
    expect(
      await run(
        `${save()}
      DO $test$ BEGIN BEGIN UPDATE ${attempts} SET ${change};
        EXCEPTION WHEN check_violation THEN RETURN;END;
        RAISE EXCEPTION 'Invalid attempt state unexpectedly stored';END $test$;`,
        `jsonb_build_array(${read()}=${saved()}->'outcome',${unchanged})`,
      ),
    ).toEqual([true, true]);
  });
  it("does not infer refusal or renew a permit from age, supersession or changed credentials", async () => {
    const output = await run(
      `${save()}UPDATE ${attempts} SET attempted_at=attempted_at-interval '1 day';
      UPDATE auth.users SET encrypted_password='synthetic-later' WHERE id='${id(2)}';
      ${claims()}SELECT public.fn_instance_member_reset_issue(${json(next)});RESET ROLE;${save("repeat")}`,
      `jsonb_build_array(${saved("repeat")},${read()},(SELECT count(*) FROM ${attempts}))`,
    );
    const [reservation, outcome, count] = output as unknown[];
    expect(parseInstanceMemberResetOutcome(outcome).state).toBe("attempting");
    expect(reservation).toEqual({ dispatch: false, outcome });
    expect(count).toBe(1);
  });
  it.each(["committed", "refused"] as const)(
    "serializes stored %s outcomes without granting another permit",
    async (state) => {
      // Owner-only fixture models a future commit fence's terminal row. No completion function exists yet.
      const output = await run(
        `${save()}UPDATE ${attempts} SET state='${state}',completed_at=attempted_at;${save("repeat")}`,
        `jsonb_build_array(${saved("repeat")},${read()},${unchanged})`,
      );
      const [reservation, outcome, untouched] = output as unknown[];
      expect(parseInstanceMemberResetOutcome(outcome).state).toBe(state);
      expect(reservation).toEqual({ dispatch: false, outcome });
      expect(untouched).toBe(true);
    },
  );
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "%s reset attempt concurrency",
  (isolation) => {
    it.each(["role loss", "credential change", "supersession"] as const)(
      "serializes reservation with %s without preserving current authority",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          const setup = await database.sql(`\\set QUIET on
            BEGIN;${setupOriginal}SELECT ${original};COMMIT;`);
          const intent: unknown = JSON.parse(setup.split("\n").at(-1) ?? "");
          const change =
            kind === "role loss"
              ? `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`
              : kind === "credential change"
                ? `UPDATE auth.users SET encrypted_password='synthetic-racing' WHERE id='${id(2)}';`
                : `PERFORM set_config('request.jwt.claims',${json({ sub: id(1), role: "authenticated", session_id: id(101) })}::text,true);
                PERFORM public.fn_instance_member_reset_issue(${json(next)});`;
          const participants = [
            `PERFORM ${reserve(json(intent))};RETURN 'permit';`,
            `${change}RETURN 'changed';`,
          ].map((body) => ({
            prepare: `CREATE FUNCTION pg_temp.reserve_or_change() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
              ${body}EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
              WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;`,
            run: "SELECT pg_temp.reserve_or_change()",
          }));
          const results = await synchronizedSql(
            database,
            isolation,
            participants,
          );
          if (isolation === "READ COMMITTED") {
            expect(results[1]).toBe("changed");
            expect(["permit", "denied"]).toContain(results[0]);
          } else {
            expect(
              results.filter((value) => value === "stale-snapshot"),
            ).toHaveLength(1);
            expect(["permit", "changed"]).toContain(
              results.find((value) => value !== "stale-snapshot"),
            );
          }
          expect(await database.sql(`SELECT count(*) FROM ${attempts};`)).toBe(
            results[0] === "permit" ? "1" : "0",
          );
          if (results[1] === "changed")
            expect(
              await database.sql(
                `SELECT state FROM ${grants} WHERE request_id='${issue.requestId}';`,
              ),
            ).toBe(kind === "supersession" ? "superseded" : "revoked");
          expect(
            await database.sql(
              `SELECT count(*) FROM ${attempts} WHERE state<>'attempting';`,
            ),
          ).toBe("0");
        } finally {
          await database.dispose();
        }
      },
    );
    it.each(["same original", "different originals"] as const)(
      "grants one permit for %s",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          const setup = await database.sql(`\\set QUIET on
        BEGIN;${setupOriginal}SELECT ${original};COMMIT;`);
          const intent: unknown = JSON.parse(setup.split("\n").at(-1) ?? "");
          const inputs = [
            json(intent),
            kind === "same original"
              ? json(intent)
              : `${json(intent)}||${json({ requestId: id(4911) })}`,
          ];
          const results = await synchronizedSql(
            database,
            isolation,
            inputs.map((input) => ({
              prepare: `CREATE FUNCTION pg_temp.reserve_reset() RETURNS text LANGUAGE plpgsql AS $test$
          DECLARE result jsonb;BEGIN result:=${reserve(input)};RETURN CASE WHEN (result->>'dispatch')::boolean THEN 'permit' ELSE 'original' END;
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN invalid_parameter_value THEN IF SQLERRM='EB_DUPLICATE_REQUEST_MISMATCH' THEN RETURN 'mismatch';END IF;RAISE;END $test$;`,
              run: "SELECT pg_temp.reserve_reset()",
            })),
          );
          expect([...results].sort()).toEqual(
            isolation === "REPEATABLE READ"
              ? ["permit", "stale-snapshot"]
              : kind === "same original"
                ? ["original", "permit"]
                : ["mismatch", "permit"],
          );
          expect(await database.sql(`SELECT count(*) FROM ${attempts};`)).toBe(
            "1",
          );
          expect(
            await database.sql(`SELECT count(*) FROM auth.sessions;`),
          ).toBe("6");
        } finally {
          await database.dispose();
        }
      },
    );
  },
);

it("checks wall-clock grant expiry after waiting for the identity serialization boundary", async () => {
  const database = await DisposableDatabase.create();
  let control: Promise<string> | undefined,
    reservation: Promise<string> | undefined;
  try {
    await initialize(database);
    const setup = await database.sql(
      `\\set QUIET on
      BEGIN;${setupOriginal}SELECT ${original};COMMIT;`,
    );
    const intent: unknown = JSON.parse(setup.split("\n").at(-1) ?? "");
    control =
      database.sql(`SET application_name='synthetic-reset-attempt-expiry-control';BEGIN;
      SELECT eb_private.fn_lock_identity();
      SELECT set_config('synthetic.time',date_trunc('milliseconds',clock_timestamp())::text,true);
      UPDATE ${grants} SET issued_at=current_setting('synthetic.time')::timestamptz-interval '29 minutes 57 seconds',
        expires_at=current_setting('synthetic.time')::timestamptz+interval '3 seconds';
      SELECT pg_sleep(4);COMMIT;`);
    const waitFor = async (query: string) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if ((await database.sql(query)) === "1") return;
        await setTimeout(25);
      }
      throw new Error("Synthetic reset expiry barrier timed out");
    };
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-reset-attempt-expiry-control' AND wait_event='PgSleep'",
    );
    reservation = database.sql(`\\set QUIET on
      SET application_name='synthetic-reset-attempt-expiry-reserve';
      CREATE FUNCTION pg_temp.expired_reset() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
        PERFORM ${reserve(json(intent))};RETURN 'unexpected';
        EXCEPTION WHEN insufficient_privilege THEN RETURN SQLERRM;END $test$;
      SELECT pg_temp.expired_reset();`);
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-reset-attempt-expiry-reserve' AND wait_event_type='Lock'",
    );
    await control;
    expect(await reservation).toBe("EB_DENIED");
    expect(await database.sql(`SELECT count(*) FROM ${attempts};`)).toBe("0");
  } finally {
    await Promise.allSettled([control, reservation]);
    await database.dispose();
  }
});

it("preserves populated grant data through migration-body rollback and installation while retaining the backup gate", async () => {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    const previous = {
      ...manifest,
      migrations: manifest.migrations.filter((entry) => entry.id < "0197"),
    };
    await database.sql(migrationTransaction(previous, "hosted", sources));
    await database.sql(`BEGIN;${setupOriginal}COMMIT;`);
    const fingerprint = `SELECT encode(sha256(convert_to((${protectedState})::text,'UTF8')),'hex');`;
    const before = await database.sql(fingerprint);
    await expect(
      database.sql(migrationTransaction(manifest, "hosted", sources)),
    ).rejects.toThrow();
    const source =
      sources["supabase/migrations/0197_instance_member_reset_attempts.sql"];
    if (!source) throw new Error("Missing reset attempt migration");
    // Only the checksum-verified body runs on the identified disposable fixture.
    // This does not claim production upgrade or verified-backup workflow acceptance.
    await database.sql(`BEGIN;${source}ROLLBACK;`);
    expect(
      await database.sql(`SELECT to_regclass('${attempts}') IS NULL;`),
    ).toBe("t");
    expect(await database.sql(fingerprint)).toBe(before);
    await database.sql(`BEGIN;${source}COMMIT;`);
    expect(await database.sql(fingerprint)).toBe(before);
    expect(await database.sql(`SELECT count(*) FROM ${attempts};`)).toBe("0");
  } finally {
    await database.dispose();
  }
});

it("keeps hosted reset attempt state and helpers absent from local installations", async () => {
  const database = await DisposableDatabase.create();
  try {
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
    expect(
      await database.sql(`SELECT to_regclass('${attempts}') IS NULL AND
      to_regprocedure('eb_private.fn_instance_member_reset_attempt_reserve(jsonb)') IS NULL AND
      to_regprocedure('eb_private.fn_instance_member_reset_attempt_read(jsonb)') IS NULL;`),
    ).toBe("t");
  } finally {
    await database.dispose();
  }
});
