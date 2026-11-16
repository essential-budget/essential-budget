import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const grants = "eb_private.instance_member_resets",
  attempts = "eb_private.instance_member_reset_attempts",
  statements = "eb_private.instance_credential_statements";
const issue = {
  command: "instance-member-reset.issue",
  requestId: id(5100),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member2@example.test",
  },
};
const saved = (key: string) => `current_setting('synthetic.${key}')::jsonb`;
const original = saved("intent");
const grantId = `(${original}->>'resetId')::uuid`;
const marker = `jsonb_build_object('resetId',${original}->>'resetId','requestId',${original}->>'requestId','attemptToken',${saved("attempt")}->>'attemptToken')`;
const read = `eb_private.fn_instance_member_reset_attempt_read(${original})`;
const refuse = `eb_private.fn_instance_member_reset_attempt_refuse(${original})`;
const setup = `${fixture}
  UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';${claims()}
  SELECT set_config('synthetic.issue',public.fn_instance_member_reset_issue(${json(issue)})::text,true);
  RESET ROLE;
  SELECT set_config('synthetic.intent',jsonb_build_object('resetId',${saved("issue")}->>'resetId','requestId','${id(5110)}','tokenDigest','${issue.tokenDigest}')::text,true);
  SELECT set_config('synthetic.attempt',eb_private.fn_instance_member_reset_attempt_reserve(${original})::text,true);
  SET CONSTRAINTS ALL IMMEDIATE;SET CONSTRAINTS ALL DEFERRED;`;
const password = `UPDATE auth.users SET encrypted_password='synthetic-reset' WHERE id='${id(2)}';`;
const logout = `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`;
const metadata = (value = marker) =>
  `UPDATE auth.users SET raw_app_meta_data=raw_app_meta_data||jsonb_build_object('eb_instance_member_reset',${value}) WHERE id='${id(2)}';`;
const finish = "SET CONSTRAINTS ALL IMMEDIATE;";
const reset = password + logout + metadata() + finish;
const state = `jsonb_build_object('outcome',${read},'grant',(SELECT state FROM ${grants} WHERE id=${grantId}),
  'password',(SELECT encrypted_password FROM auth.users WHERE id='${id(2)}'),
  'sessions',(SELECT count(*) FROM auth.sessions WHERE user_id='${id(2)}'),
  'generation',(SELECT generation FROM eb_private.instance_credential_generations WHERE user_id='${id(2)}'),
  'pending',(SELECT count(*) FROM ${statements}),
  'marker',(SELECT raw_app_meta_data ? 'eb_instance_member_reset' FROM auth.users WHERE id='${id(2)}'))`;
const rejected = (sql: string) => `DO $test$ BEGIN
  BEGIN ${sql} EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM='EB_DENIED' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected exact credential fence rejection';END $test$;`;

describe("private reset credential transaction fence", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function run(body: string, expression = state) {
    const output = await database.sql(`\\set QUIET on
      BEGIN;${setup}${body}RESET ROLE;SELECT to_jsonb(${expression});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-1) ?? "");
  }
  it("consumes the exact original with credentials, session retirement and marker cleanup", async () => {
    expect(await run(reset)).toMatchObject({
      outcome: { state: "committed" },
      grant: "consumed",
      password: "synthetic-reset",
      sessions: 0,
      generation: 2,
      pending: 0,
      marker: false,
    });
  });
  it("observes final metadata even when it precedes the credential write", async () => {
    expect(await run(metadata() + password + logout + finish)).toMatchObject({
      outcome: { state: "committed" },
      grant: "consumed",
      pending: 0,
      marker: false,
    });
  });
  it("rolls back even a finalized reset when the outer transaction fails", async () => {
    expect(
      await run(
        rejected(reset + "RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';"),
      ),
    ).toMatchObject({
      outcome: { state: "attempting" },
      grant: "active",
      password: null,
      sessions: 1,
      generation: 1,
      pending: 0,
      marker: false,
    });
  });
  it("rejects a protected marker on a newly inserted identity", async () => {
    expect(
      await run(
        rejected(
          `INSERT INTO auth.users(id,raw_app_meta_data) VALUES('${id(5121)}',jsonb_build_object('eb_instance_member_reset',${marker}));${finish}`,
        ),
        `(SELECT count(*) FROM auth.users WHERE id='${id(5121)}')`,
      ),
    ).toBe(0);
  });
  it("binds a protected marker to its target identity", async () => {
    expect(
      await run(
        rejected(
          `UPDATE auth.users SET encrypted_password='synthetic-other',raw_app_meta_data=jsonb_build_object('eb_instance_member_reset',${marker}) WHERE id='${id(4)}';DELETE FROM auth.sessions WHERE user_id='${id(4)}';${finish}`,
        ),
      ),
    ).toMatchObject({
      outcome: { state: "attempting" },
      grant: "active",
      password: null,
      sessions: 1,
      pending: 0,
    });
  });
  it("never reuses a consumed original for a later password", async () => {
    expect(
      await run(
        reset +
          "SET CONSTRAINTS ALL DEFERRED;" +
          `INSERT INTO auth.sessions(id,user_id) VALUES('${id(5122)}','${id(2)}');` +
          rejected(
            `UPDATE auth.users SET encrypted_password='synthetic-replay' WHERE id='${id(2)}';` +
              logout +
              metadata() +
              finish,
          ),
      ),
    ).toMatchObject({
      outcome: { state: "committed" },
      grant: "consumed",
      password: "synthetic-reset",
      sessions: 1,
      generation: 2,
      pending: 0,
    });
  });
  it.each(["before", "after"])(
    "checks issuer credential changes %s the target write",
    async (order) => {
      const change = `UPDATE auth.users SET encrypted_password='synthetic-issuer' WHERE id='${id(1)}';`;
      const write = password + logout + metadata();
      expect(
        await run(
          rejected(
            (order === "before" ? change + write : write + change) + finish,
          ),
        ),
      ).toMatchObject({
        outcome: { state: "attempting" },
        grant: "active",
        password: null,
        generation: 1,
        pending: 0,
      });
    },
  );
  it.each(["anon", "authenticated", "service_role"])(
    "withholds the private transaction protocol from %s",
    async (role) => {
      const functions = [
        "fn_observe_instance_credential_statement()",
        "fn_observe_instance_credential_logout()",
        "fn_instance_member_reset_authorized(uuid,bigint,timestamptz)",
        "fn_finalize_instance_credential(uuid)",
        "fn_check_instance_reset_metadata()",
        "fn_instance_member_reset_attempt_refuse(jsonb)",
      ];
      const permissions = functions.map(
        (name) =>
          `has_function_privilege('${role}','eb_private.${name}','EXECUTE')`,
      );
      permissions.push(
        `has_table_privilege('${role}','${statements}','SELECT,INSERT,UPDATE,DELETE')`,
      );
      expect(
        await run("", `jsonb_build_array(${permissions.join(",")})`),
      ).toEqual(Array(7).fill(false));
    },
  );
  it("hardens transaction helpers with the catalog-only search path", async () => {
    expect(
      await run(
        "",
        `NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname IN ('fn_observe_instance_credential_statement','fn_observe_instance_credential_logout','fn_instance_member_reset_authorized','fn_finalize_instance_credential','fn_check_instance_reset_metadata','fn_instance_member_reset_attempt_refuse') AND (NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']))`,
      ),
    ).toBe(true);
  });
  it.each([
    ["missing logout statement", password + metadata() + finish],
    [
      "retained target session",
      password + `DELETE FROM auth.sessions WHERE false;` + metadata() + finish,
    ],
    ["metadata without credential change", metadata() + finish],
    [
      "same-value credential statement",
      `UPDATE auth.users SET encrypted_password=encrypted_password WHERE id='${id(2)}';` +
        logout +
        metadata() +
        finish,
    ],
    [
      "two credential writes",
      password +
        `UPDATE auth.users SET encrypted_password='synthetic-second' WHERE id='${id(2)}';` +
        logout +
        metadata() +
        finish,
    ],
    [
      "wrong nonce",
      password +
        logout +
        metadata(`${marker}||${json({ attemptToken: id(5999) })}`) +
        finish,
    ],
    [
      "wrong request",
      password +
        logout +
        metadata(`${marker}||${json({ requestId: id(5999) })}`) +
        finish,
    ],
    [
      "wrong grant",
      password +
        logout +
        metadata(`${marker}||${json({ resetId: id(5999) })}`) +
        finish,
    ],
    [
      "unknown marker field",
      password +
        logout +
        metadata(`${marker}||${json({ password: "forbidden" })}`) +
        finish,
    ],
    ["null marker", password + logout + metadata("'null'::jsonb") + finish],
    ["array marker", password + logout + metadata("'[]'::jsonb") + finish],
  ])("rolls back %s without consuming the original", async (_name, body) => {
    expect(await run(rejected(body))).toMatchObject({
      outcome: { state: "attempting" },
      grant: "active",
      password: null,
      sessions: 1,
      generation: 1,
      pending: 0,
      marker: false,
    });
  });
  it("preserves unrelated protected metadata", async () => {
    expect(
      await run(
        `UPDATE auth.users SET raw_app_meta_data='{"synthetic":true}' WHERE id='${id(2)}';` +
          reset,
        `(SELECT raw_app_meta_data FROM auth.users WHERE id='${id(2)}')`,
      ),
    ).toEqual({ synthetic: true });
  });
  it("keeps a committed original when refusal arrives later", async () => {
    expect(
      await run(reset + `SELECT ${refuse};SELECT ${refuse};`),
    ).toMatchObject({
      outcome: { state: "committed" },
      grant: "consumed",
      pending: 0,
    });
  });
  it("fences a refused original against a later credential write", async () => {
    expect(
      await run(`SELECT ${refuse};SELECT ${refuse};` + rejected(reset)),
    ).toMatchObject({
      outcome: { state: "refused" },
      grant: "active",
      password: null,
      sessions: 1,
      generation: 1,
      pending: 0,
    });
  });
  it("does not reserve an absent original when asked to refuse it", async () => {
    expect(
      await run(
        `DELETE FROM ${attempts};SELECT ${refuse};`,
        `jsonb_build_array(${read}->>'state',(SELECT count(*) FROM ${attempts}))`,
      ),
    ).toEqual(["absent", 0]);
  });
  it("keeps original-result reads read-only", async () => {
    expect(await run(`SELECT ${read};SELECT ${read};`)).toMatchObject({
      outcome: { state: "attempting" },
      grant: "active",
      password: null,
      sessions: 1,
      generation: 1,
      pending: 0,
    });
  });
  it("allows a live self change while retiring the older reset grant", async () => {
    expect(
      await run(
        password +
          `DELETE FROM auth.sessions WHERE user_id='${id(2)}' AND id<>'${id(102)}';` +
          finish,
      ),
    ).toMatchObject({
      outcome: { state: "attempting" },
      grant: "revoked",
      password: "synthetic-reset",
      sessions: 1,
      generation: 2,
      pending: 0,
    });
  });
  it.each([
    ["retired", logout],
    [
      "expired",
      `UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE user_id='${id(2)}';`,
    ],
    [
      "ambiguous",
      `INSERT INTO auth.sessions(id,user_id) VALUES('${id(5120)}','${id(2)}');`,
    ],
  ])("refuses a self change with a %s session", async (_name, before) => {
    expect(
      await run(
        before +
          rejected(
            password + "DELETE FROM auth.sessions WHERE false;" + finish,
          ),
      ),
    ).toMatchObject({ password: null, generation: 1, pending: 0 });
  });
  it("allows credential maintenance without classifying it as a self change", async () => {
    expect(await run(password + finish)).toMatchObject({
      grant: "revoked",
      password: "synthetic-reset",
      sessions: 1,
      generation: 2,
      pending: 0,
    });
  });
  it("retires an old grant when multiple maintenance writes restore the original bytes", async () => {
    expect(
      await run(
        password +
          `UPDATE auth.users SET encrypted_password=NULL WHERE id='${id(2)}';` +
          finish,
      ),
    ).toMatchObject({
      outcome: { state: "attempting" },
      grant: "revoked",
      password: null,
      sessions: 1,
      generation: 3,
      pending: 0,
    });
  });
  it.each([
    [
      "issuer demotion",
      `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`,
    ],
    [
      "target promotion",
      `UPDATE public.instance_members SET role='administrator',version=version+1 WHERE user_id='${id(2)}';`,
    ],
    [
      "issuer disable",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
    ],
    [
      "target disable",
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(2)}';`,
    ],
    [
      "target ban",
      `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(2)}';`,
    ],
    [
      "expiry",
      `UPDATE ${grants} SET issued_at=date_trunc('milliseconds',clock_timestamp())-interval '31 minutes',expires_at=date_trunc('milliseconds',clock_timestamp())-interval '1 minute' WHERE id=${grantId};`,
    ],
  ])(
    "rechecks %s when the credential transaction finishes",
    async (_name, change) => {
      expect(await run(change + rejected(reset))).toMatchObject({
        outcome: { state: "attempting" },
        password: null,
        sessions: 1,
        generation: 1,
        pending: 0,
      });
    },
  );
});

// Both transactions establish their snapshots before the shared start barrier releases.
describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "reset/refusal concurrency at %s",
  (isolation) => {
    it("commits one terminal outcome and prevents a late credential commit after refusal", async () => {
      const database = await DisposableDatabase.create();
      try {
        await database.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await database.sql(migrationTransaction(manifest, "hosted", sources));
        const prepared = JSON.parse(
          (
            await database.sql(`\\set QUIET on
        BEGIN;${setup}SELECT jsonb_build_object('intent',${original},'attempt',${saved("attempt")});COMMIT;`)
          )
            .split("\n")
            .at(-1) ?? "",
        );
        const settings = `SELECT set_config('synthetic.intent',${json(prepared.intent)}::text,false);SELECT set_config('synthetic.attempt',${json(prepared.attempt)}::text,false);`;
        const participants = [
          reset + "RETURN 'committed';",
          `RETURN ${refuse}->>'state';`,
        ].map((body) => ({
          prepare:
            settings +
            `CREATE FUNCTION pg_temp.race_reset() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body}
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;`,
          run: "SELECT pg_temp.race_reset()",
        }));
        const outcomes = await synchronizedSql(
          database,
          isolation,
          participants,
        );
        if (isolation === "READ COMMITTED")
          expect([
            ["committed", "committed"],
            ["denied", "refused"],
          ]).toContainEqual(outcomes);
        else {
          expect(
            outcomes.filter((value) => value === "stale-snapshot"),
          ).toHaveLength(1);
          expect(["committed", "refused"]).toContain(
            outcomes.find((value) => value !== "stale-snapshot"),
          );
        }
        const terminal = JSON.parse(
          await database.sql(
            `SELECT jsonb_build_object('outcome',(SELECT state FROM ${attempts}),'grant',(SELECT state FROM ${grants}),'password',(SELECT encrypted_password FROM auth.users WHERE id='${id(2)}'),'sessions',(SELECT count(*) FROM auth.sessions WHERE user_id='${id(2)}'),'pending',(SELECT count(*) FROM ${statements}));`,
          ),
        );
        expect(terminal).toEqual(
          terminal.outcome === "committed"
            ? {
                outcome: "committed",
                grant: "consumed",
                password: "synthetic-reset",
                sessions: 0,
                pending: 0,
              }
            : {
                outcome: "refused",
                grant: "active",
                password: null,
                sessions: 1,
                pending: 0,
              },
        );
      } finally {
        await database.dispose();
      }
    });
  },
);
