import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
const issue = {
  command: "instance-member-reset.issue",
  requestId: id(5300),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member2@example.test",
  },
};
const saved = (key: string) => `current_setting('synthetic.${key}')::jsonb`;
const original = saved("intent"),
  attempts = "eb_private.instance_member_reset_attempts";
const setup = `${fixture}UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';${claims()}
 SELECT set_config('synthetic.issue',public.fn_instance_member_reset_issue(${json(issue)})::text,true);RESET ROLE;
 SELECT set_config('synthetic.intent',jsonb_build_object('resetId',${saved("issue")}->>'resetId','requestId','${id(5310)}','tokenDigest','${issue.tokenDigest}')::text,true);`;
const invoke = (operation: string, input = original) =>
  `public.fn_instance_member_reset_${operation}(${input})`;
const save = (operation: string, key = operation, input = original) =>
  `SELECT set_config('synthetic.${key}',${invoke(operation, input)}::text,true);`;
const service = "SET LOCAL ROLE service_role;";
const blocked = (statement: string) =>
  `DO $test$ BEGIN BEGIN ${statement};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected service-only refusal';END $test$;`;
describe("service-only member reset bridge", () => {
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
  async function run(body: string, result: string) {
    const output = await database.sql(`\\set QUIET on
 BEGIN;${setup}${body}RESET ROLE;SELECT to_jsonb(${result});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-1) ?? "");
  }
  it("returns the authoritative target and nonce only with the original winning permit", async () => {
    const value = await run(
      service + save("reserve") + save("reserve", "repeat"),
      `jsonb_build_array(${saved("reserve")},${saved("repeat")},(SELECT count(*) FROM ${attempts}))`,
    );
    expect(value[0]).toMatchObject({
      dispatch: true,
      protocolVersion: 1,
      targetUserId: id(2),
      attemptToken: expect.stringMatching(/^[a-f0-9-]{36}$/),
      outcome: { state: "attempting", requestId: id(5310) },
    });
    expect(value[1]).toEqual({
      dispatch: false,
      protocolVersion: 1,
      outcome: value[0].outcome,
    });
    expect(value[2]).toBe(1);
    expect(JSON.stringify(value)).not.toContain(issue.tokenDigest);
  });
  it("reads an absent original without reserving or settling it", async () => {
    expect(
      await run(
        service + save("read"),
        `jsonb_build_array(${saved("read")}->>'state',(SELECT count(*) FROM ${attempts}))`,
      ),
    ).toEqual(["absent", 0]);
  });
  it("reads an attempting original without settlement", async () => {
    expect(
      await run(
        service + save("reserve") + save("read") + save("read", "again"),
        `jsonb_build_array(${saved("read")},${saved("again")}=${saved("read")},(SELECT state FROM ${attempts}))`,
      ),
    ).toEqual([
      expect.objectContaining({ state: "attempting" }),
      true,
      "attempting",
    ]);
  });
  it("keeps explicit refusal separate from reads and never grants another permit", async () => {
    const value = await run(
      service +
        save("reserve") +
        save("refuse") +
        save("refuse", "again") +
        save("reserve", "repeat"),
      `jsonb_build_array(${saved("refuse")},${saved("again")}=${saved("refuse")},${saved("repeat")},(SELECT count(*) FROM ${attempts}))`,
    );
    expect(value[0]).toMatchObject({ state: "refused" });
    expect(value[1]).toBe(true);
    expect(value[2]).toEqual({
      dispatch: false,
      protocolVersion: 1,
      outcome: value[0],
    });
    expect(value[3]).toBe(1);
  });
  it("does not reserve when settlement addresses an absent original", async () => {
    expect(
      await run(
        service + save("refuse"),
        `jsonb_build_array(${saved("refuse")}->>'state',(SELECT count(*) FROM ${attempts}))`,
      ),
    ).toEqual(["absent", 0]);
  });
  it("preserves actual committed credential outcomes on both read and refusal", async () => {
    const body =
      service +
      save("reserve") +
      `RESET ROLE;UPDATE auth.users SET encrypted_password='synthetic-committed' WHERE id='${id(2)}';DELETE FROM auth.sessions WHERE user_id='${id(2)}';UPDATE auth.users SET raw_app_meta_data=raw_app_meta_data||jsonb_build_object('eb_instance_member_reset',jsonb_build_object('resetId',${original}->>'resetId','requestId',${original}->>'requestId','attemptToken',${saved("reserve")}->>'attemptToken')) WHERE id='${id(2)}';SET CONSTRAINTS ALL IMMEDIATE;` +
      service +
      save("read") +
      save("refuse");
    expect(
      await run(
        body,
        `jsonb_build_array(${saved("read")}->>'state',${saved("read")}=${saved("refuse")},(SELECT count(*) FROM auth.sessions WHERE user_id='${id(2)}'))`,
      ),
    ).toEqual(["committed", true, 0]);
  });
  it.each(["anon", "authenticated"])(
    "denies every bridge to %s even with a known digest and original",
    async (role) => {
      const commands = ["reserve", "read", "refuse"]
        .map((operation) => blocked(`PERFORM ${invoke(operation)}`))
        .join("");
      expect(
        await run(
          `SET LOCAL ROLE ${role};${commands}`,
          `(SELECT count(*) FROM ${attempts})`,
        ),
      ).toBe(0);
    },
  );
  it.each(["reserve", "read", "refuse"])(
    "rejects malformed and wrong-digest %s requests",
    async (operation) => {
      const commands = [
        invoke(operation, "'{}'::jsonb"),
        invoke(
          operation,
          `${original}||${json({ tokenDigest: "00".repeat(32) })}`,
        ),
      ]
        .map(
          (call, index) =>
            `DO $test$ BEGIN BEGIN PERFORM ${call};EXCEPTION WHEN SQLSTATE '${index === 0 ? "22023" : "42501"}' THEN RETURN;END;RAISE EXCEPTION 'Expected exact reset bridge validation';END $test$;`,
        )
        .join("");
      expect(
        await run(service + commands, `(SELECT count(*) FROM ${attempts})`),
      ).toBe(0);
    },
  );
  it("does not expose private tables or helpers to the service role", async () => {
    expect(
      await run(
        service +
          blocked(
            `PERFORM eb_private.fn_instance_member_reset_attempt_read(${original})`,
          ) +
          blocked(`PERFORM 1 FROM ${attempts}`),
        `(SELECT count(*) FROM ${attempts})`,
      ),
    ).toBe(0);
  });
  it("keeps read stable and every bridge catalog-only and definer protected", async () => {
    expect(
      await run(
        "",
        `(SELECT bool_and(p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog'] AND (p.proname<>'fn_instance_member_reset_read' OR p.provolatile='s')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('fn_instance_member_reset_reserve','fn_instance_member_reset_read','fn_instance_member_reset_refuse'))`,
      ),
    ).toBe(true);
  });
});
