import { z } from "zod";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { changeEnvelopeSchema } from "../../packages/core/src/changes.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id, budget, fixture, claims, json } from "./mutation-fixture.js";
const publishedEnvelopeSchema = changeEnvelopeSchema.safeExtend({
  id: z.uuid(),
});
const rename = {
  command: "budget.update",
  requestId: id(810),
  budgetId: budget,
  expectedVersion: 1,
  patch: { name: "Private financial name" },
};
const topic = (kind: string, target: string) => `eb:v1:${kind}:${target}`;
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
describe("hosted private identifier Broadcast SQL boundary", () => {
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
  async function run(sql: string) {
    const output = await database.sql(`BEGIN;${fixture}${sql}ROLLBACK;`);
    return output.split("\n").at(-2);
  }
  it.each([
    [1, true],
    [2, true],
    [6, true],
    [3, false],
    [5, false],
  ] as const)(
    "authorizes current budget access for actor %i without an administrator override",
    async (actor, allowed) => {
      expect(
        await run(
          `${claims(actor)} SELECT public.fn_can_receive_changes('${topic("budget", budget)}');`,
        ),
      ).toBe(allowed ? "t" : "f");
    },
  );
  it("separates personal ownership and explicit instance administration", async () => {
    expect(
      await run(
        `${claims(2)} SELECT public.fn_can_receive_changes('${topic("personal", id(2))}');`,
      ),
    ).toBe("t");
    expect(
      await run(
        `${claims(5)} SELECT public.fn_can_receive_changes('${topic("personal", id(1))}');`,
      ),
    ).toBe("f");
    for (const [actor, expected] of [
      [1, "t"],
      [5, "t"],
      [2, "f"],
    ] as const) {
      expect(
        await run(
          `SELECT set_config('eb_fixture.instance',(SELECT instance_id::text FROM eb_private.identity_state),true);${claims(actor)} SELECT public.fn_can_receive_changes('eb:v1:instance:'||current_setting('eb_fixture.instance'));`,
        ),
      ).toBe(expected);
    }
  });
  it("compares hostile topic strings as text and refuses inactive identities and revoked access", async () => {
    for (const value of [
      "",
      topic("budget", "not-a-uuid"),
      topic("personal", id(2)) + ":suffix",
      "realtime:" + topic("personal", id(2)),
      topic("budget", id(999)),
    ])
      expect(
        await run(
          `${claims(2)} SELECT public.fn_can_receive_changes(${literal(value)});`,
        ),
      ).toBe("f");
    for (const setup of [
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(2)}';`,
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
    ])
      expect(
        await run(
          `${setup}${claims(2)} SELECT public.fn_can_receive_changes('${topic("budget", budget)}');`,
        ),
      ).toBe("f");
  });
  it("publishes only bounded identifiers in the same commit and does not publish rollback", async () => {
    const raw = await run(
      `${claims()} SELECT public.fn_budget_mutate(${json(rename)});RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT jsonb_agg(jsonb_build_object('topic',topic,'private',private,'event',event,'payload',payload) ORDER BY topic) FROM realtime.messages;`,
    );
    const messages: unknown = JSON.parse(raw ?? "");
    expect(Array.isArray(messages)).toBe(true);
    if (!Array.isArray(messages))
      throw new Error("Expected synthetic messages");
    expect(messages).toHaveLength(5);
    expect(JSON.stringify(messages)).not.toContain("Private financial name");
    expect(JSON.stringify(messages)).not.toContain("JPY");
    for (const item of messages) {
      expect(item).toMatchObject({ private: true, event: "change" });
      const envelope = publishedEnvelopeSchema.parse(item.payload);
      expect(envelope.changes[0]).toMatchObject({
        entityKind: "budget",
        entityId: budget,
        entityVersion: 2,
        requestId: id(810),
      });
    }
    expect(await database.sql("SELECT count(*) FROM realtime.messages;")).toBe(
      "0",
    );
  });
  it("restricts reads and every client write even in the presence of permissive foreign policies", async () => {
    const t = topic("budget", budget);
    const forbidden = `DO $check$ BEGIN BEGIN INSERT INTO realtime.messages(topic,extension,payload,event,private) VALUES('${t}','broadcast','{}','change',true);EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'client publication allowed';END $check$;`;
    expect(
      await run(`CREATE POLICY synthetic_open ON realtime.messages FOR ALL TO PUBLIC USING(true) WITH CHECK(true);
    INSERT INTO realtime.messages(topic,extension,payload,event,private) VALUES('${t}','broadcast','{}','change',true),('${topic("personal", id(1))}','broadcast','{}','change',true),('${t}','presence','{}','presence',true);
    ${claims(2)} SELECT set_config('realtime.topic','${t}',true);${forbidden}
    UPDATE realtime.messages SET event='forged'; DELETE FROM realtime.messages;
    SELECT count(*) FROM realtime.messages;`),
    ).toBe("1");
    expect(
      await run(
        `CREATE POLICY synthetic_open ON realtime.messages FOR SELECT TO PUBLIC USING(true);INSERT INTO realtime.messages(topic,extension,payload,event) VALUES('${t}','broadcast','{}','change');${claims(5)}SELECT set_config('realtime.topic','${t}',true);SELECT count(*) FROM realtime.messages;`,
      ),
    ).toBe("0");
  });
  it("protects publisher helpers and denies client send attempts and anonymous reads", async () => {
    expect(
      await run(
        `${claims(2)} SELECT realtime.send('{}','change','${topic("budget", budget)}',true);RESET ROLE;SELECT count(*) FROM realtime.messages;`,
      ),
    ).toBe("0");
    expect(
      await run(
        `SELECT bool_and(NOT has_function_privilege(r.role,f.name,'EXECUTE')) FROM (VALUES('anon'),('authenticated'),('service_role')) r(role) CROSS JOIN (VALUES('eb_private.fn_broadcast_committed_changes()')) f(name);`,
      ),
    ).toBe("t");
    expect(
      await run(
        `SELECT NOT prosecdef FROM pg_proc WHERE oid='realtime.send(jsonb,text,text,boolean)'::regprocedure;`,
      ),
    ).toBe("t");
    expect(
      await run(
        `CREATE POLICY synthetic_open ON realtime.messages FOR SELECT TO PUBLIC USING(true);INSERT INTO realtime.messages(topic,extension,payload,event) VALUES('${topic("budget", budget)}','broadcast','{}','change');SET LOCAL ROLE anon;SELECT count(*) FROM realtime.messages;`,
      ),
    ).toBe("0");
  });
  it("requests full reconciliation instead of publishing an oversized revision", async () => {
    const raw =
      await run(`INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id)
   SELECT 'budget','${budget}',1,n,'account',gen_random_uuid(),1,'upsert','${id(811)}' FROM generate_series(1,201) n;
   INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('budget','${budget}',1);
   SET CONSTRAINTS ALL IMMEDIATE; SELECT jsonb_build_object('event',event,'payload',payload) FROM realtime.messages;`);
    expect(JSON.parse(raw ?? "")).toMatchObject({
      event: "reconcile",
      payload: {
        protocolVersion: 1,
        scope: { kind: "budget", id: budget },
        reason: "queue-overflow",
      },
    });
  });
  it("preserves financial commits and a retryable outbox if notification submission fails", async () => {
    const raw =
      await run(`CREATE OR REPLACE FUNCTION realtime.send(payload jsonb,event text,topic text,private boolean DEFAULT true) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $failure$ BEGIN RAISE EXCEPTION 'PRIVATE_TRANSPORT_DIAGNOSTIC';END $failure$;
    ${claims()}SELECT public.fn_budget_mutate(${json(rename)});RESET ROLE;
    SET CONSTRAINTS ALL IMMEDIATE; SELECT jsonb_build_object('name',(SELECT name FROM public.budgets WHERE id='${budget}'),'pending',(SELECT count(*) FROM public.change_delivery WHERE delivered_at IS NULL AND attempts=1 AND last_error_code='retry_later'),'messages',(SELECT count(*) FROM realtime.messages));`);
    expect(JSON.parse(raw ?? "")).toEqual({
      name: "Private financial name",
      pending: 5,
      messages: 0,
    });
  });
  it("waits until the end of the transaction so later rows of a revision reach the same notification", async () => {
    const raw =
      await run(`${claims()} SELECT public.fn_budget_mutate(${json(rename)});RESET ROLE;
      INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id)
      VALUES('personal','${id(1)}',1,2,'account','${id(822)}',1,'invalidate','${id(810)}');
      SET CONSTRAINTS ALL IMMEDIATE;
      SELECT payload FROM realtime.messages WHERE topic='${topic("personal", id(1))}';`);
    const envelope = publishedEnvelopeSchema.parse(JSON.parse(raw ?? ""));
    expect(envelope.changes).toHaveLength(2);
    expect(envelope.changes[1]?.entityId).toBe(id(822));
  });
  it("persists notifications only at commit and does not republish an idempotent replay", async () => {
    await database.sql(
      `BEGIN;${fixture}${claims()} SELECT public.fn_budget_mutate(${json(rename)});COMMIT;`,
    );
    expect(await database.sql("SELECT count(*) FROM realtime.messages;")).toBe(
      "5",
    );
    expect(
      await database.sql(
        `SELECT name FROM public.budgets WHERE id='${budget}';`,
      ),
    ).toBe("Private financial name");
    await database.sql(
      `BEGIN;${claims()} SELECT public.fn_budget_mutate(${json(rename)});COMMIT;`,
    );
    expect(await database.sql("SELECT count(*) FROM realtime.messages;")).toBe(
      "5",
    );
    expect(
      await database.sql(
        `SELECT version FROM public.budgets WHERE id='${budget}';`,
      ),
    ).toBe("2");
  });
});
