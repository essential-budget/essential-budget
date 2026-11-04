import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { requireNotificationDigest } from "../../packages/core/src/notification-digest.js";
import { notificationDigestFixture } from "../../packages/core/tests/notification-digest-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  budgetRow,
  category,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";
const source = id(28100),
  noticeId = id(28101),
  otherBudget = id(21),
  flowId = id(42);
const first = "current_setting('synthetic.first_digest_budget')::uuid",
  second = "current_setting('synthetic.second_digest_budget')::uuid";
const flow = {
  id: flowId,
  budget_id: budget,
  account_id: account.id,
  category_id: category.id,
  category_type: "expense",
  transfer_to_account_id: null,
  name: "Synthetic selected flow",
  description: null,
  bank_description: null,
  auto_pay: false,
  show_progress: false,
  spans_period: false,
  sort_order: "1",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const notification = {
  id: noticeId,
  recipient_id: source,
  kind: "bill-due-digest",
  budget_id: null,
  invitation_id: null,
  historical_budget_id: null,
  historical_invitation_id: null,
  parameters: JSON.stringify(notificationDigestFixture()),
  read_at: null,
  actioned_at: null,
  response: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const personal = (value: unknown = notificationDigestFixture()) =>
  stage(
    { notification: [{ ...notification, parameters: JSON.stringify(value) }] },
    true,
    id(28102),
    source,
  );
const selected = (
  value: unknown = notificationDigestFixture(),
) => `${stage({ budget: [{ ...budgetRow, currency: "USD" }], account: [account], category: [category], flow: [flow] })}SELECT set_config('synthetic.first_digest_budget',${target}::text,true);
 ${stage({ account: [{ ...account, budget_id: otherBudget }], category: [{ ...category, budget_id: otherBudget }], flow: [{ ...flow, budget_id: otherBudget }] }, false, id(28103), otherBudget)}SELECT set_config('synthetic.second_digest_budget',${target}::text,true);
 ${personal(value)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${first},${second}]);`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'notification',${json([noticeId])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const prepare = `SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const projectBudgets = `SELECT eb_private.fn_portable_restore_project_step(${first},0);SELECT eb_private.fn_portable_restore_project_step(${second},0);`;
const current = `SELECT (SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.flows),(SELECT count(*) FROM public.budgets);`;
const valid = (value: unknown) => {
  try {
    requireNotificationDigest(value);
    return true;
  } catch {
    return false;
  }
};

describe("restored bill-due digest currency facts and inactive references", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("agrees on strict snapshots, currencies, total arithmetic and malformed envelope fields", async () => {
    const body = notificationDigestFixture();
    const values = [
      body,
      { ...body, bills: [], totals: [] },
      null,
      [],
      {},
      { ...body, version: 2 },
      { ...body, digestDate: "2026-02-29" },
      { ...body, digestDate: null },
      { ...body, leadDays: -1 },
      { ...body, leadDays: 0.1 },
      { ...body, leadDays: null },
      { ...body, bills: null },
      { ...body, totals: null },
      { ...body, actorId: id(1) },
      ...[
        [],
        [{ currency: "USD", amount: 2900 }],
        [
          { currency: "USD", amount: 2000 },
          { currency: "USD", amount: 900 },
        ],
        [
          { currency: "USD", amount: 2000 },
          { currency: "EUR", amount: 900 },
        ],
        [
          { currency: "USD", amount: 2001 },
          { currency: "JPY", amount: 900 },
        ],
      ].map((totals) => ({ ...body, totals })),
      ...[
        null,
        { ...body.bills[0], currency: "ABC" },
        { ...body.bills[0], currency: null },
        { ...body.bills[0], amount: -1 },
        { ...body.bills[0], amount: 0.1 },
        { ...body.bills[0], amount: null },
        { ...body.bills[0], dueDate: "2026-02-29" },
        {
          ...body.bills[0],
          budget: { ...body.bills[0]!.budget, kind: "historical-budget" },
        },
        {
          ...body.bills[0],
          flow: { ...body.bills[0]!.flow, permission: "owner" },
        },
      ].map((bill) => ({ ...body, bills: [bill] })),
    ];
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_notification_digest_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(values.map(valid));
    expect(
      await database.sql(
        "SELECT eb_private.fn_notification_digest_valid(NULL);",
      ),
    ).toBe("f");
  });
  it("rejects exact fractions, unsafe sums and unknown nested fields before numeric conversion", async () => {
    for (const [path, value] of [
      ["leadDays", "9007199254740991.0000000000001"],
      ["bills,0,amount", "1200.0000000000000001"],
      ["totals,0,amount", "2000.0000000000000001"],
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_notification_digest_valid(jsonb_set(${json(notificationDigestFixture())},'{${path}}','${value}'));`,
        ),
      ).toBe("f");
    const overflow = notificationDigestFixture();
    overflow.bills = [
      { ...overflow.bills[0]!, amount: Number.MAX_SAFE_INTEGER },
      { ...overflow.bills[0]!, amount: 1 },
    ];
    overflow.totals = [{ currency: "USD", amount: Number.MAX_SAFE_INTEGER }];
    expect(
      await database.sql(
        `SELECT eb_private.fn_notification_digest_valid(${json(overflow)});`,
      ),
    ).toBe("f");
    for (const path of [
      "bills,0,actorId",
      "bills,0,budget,ownerId",
      "bills,0,flow,url",
      "totals,0,rate",
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_notification_digest_valid(jsonb_set(${json(notificationDigestFixture())},'{${path}}','true'));`,
        ),
      ).toBe("f");
  });
  it("maps each selected budget and flow independently while preserving ordered currency facts", async () => {
    const result = JSON.parse(
      (await last(
        `${selected()}SELECT jsonb_build_object('body',(${project}->>'parameters')::jsonb,'firstBudget',eb_private.fn_portable_restore_key(${first},'budget',${json([budget])})->0,'secondBudget',eb_private.fn_portable_restore_key(${second},'budget',${json([otherBudget])})->0,'firstFlow',eb_private.fn_portable_restore_key(${first},'flow',${json([flowId])})->0,'secondFlow',eb_private.fn_portable_restore_key(${second},'flow',${json([flowId])})->0);`,
      )) ?? "null",
    ) as {
      body: unknown;
      firstBudget: string;
      secondBudget: string;
      firstFlow: string;
      secondFlow: string;
    };
    const expected = notificationDigestFixture();
    for (let n = 0; n < 3; n++) {
      const bill = expected.bills[n]!;
      bill.budget.id = n === 2 ? result.secondBudget : result.firstBudget;
      bill.flow.id = n === 2 ? result.secondFlow : result.firstFlow;
    }
    expect(result.body).toEqual(expected);
    expect(result.firstFlow).not.toBe(result.secondFlow);
  });
  it("keeps unselected budgets and flows inactive without borrowing current live resources", async () => {
    const expected = notificationDigestFixture();
    for (const bill of expected.bills) {
      bill.budget.kind = "historical-budget";
      bill.flow.kind = "historical-flow";
    }
    const result = await last(
      `${personal()}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT (${project}->>'parameters')::jsonb;`,
    );
    expect(JSON.parse(result ?? "null")).toEqual(expected);
  });
  it("demotes absent selected flows and preserves historical variants even when a matching source exists", async () => {
    const body = notificationDigestFixture();
    body.bills[0]!.flow.id = id(28104);
    body.bills[1]!.flow.kind = "historical-flow";
    body.bills[2]!.budget.kind = "historical-budget";
    body.bills[2]!.flow.kind = "historical-flow";
    expect(
      await last(
        `${selected(body)}SELECT ((${project}->>'parameters')::jsonb#>>'{bills,0,flow,kind}')='historical-flow', ((${project}->>'parameters')::jsonb#>>'{bills,0,flow,id}')='${id(28104)}', ((${project}->>'parameters')::jsonb#>>'{bills,1,flow,kind}')='historical-flow', ((${project}->>'parameters')::jsonb#>>'{bills,1,flow,id}')='${flowId}', ((${project}->>'parameters')::jsonb#>>'{bills,2,budget,id}')='${otherBudget}';`,
      ),
    ).toBe("t|t|t|t|t");
  });
  it("refuses a selected budget currency mismatch instead of converting archived amounts", async () => {
    expect(
      await last(
        `${selected()}UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{currency}','"EUR"') WHERE stage_id=${first} AND entity='budget';${invalid(project)}${invalid(step)}SELECT count(projected_payload) FROM eb_private.portable_restore_rows;`,
      ),
    ).toBe("0");
  });
  it("validates the complete native selection, exact retries and no live changes", async () => {
    expect(
      await last(
        `${selected()}${prepare}SELECT set_config('synthetic.digest',${project}::text,true);SELECT ${step};${projectBudgets}SELECT ${validate};SELECT ${project}=current_setting('synthetic.digest')::jsonb,${validate}->>'sourceRows';`,
      ),
    ).toBe("t|12");
    expect(
      await last(
        `${selected()}${prepare}SELECT ${step};${projectBudgets}SELECT ${validate};${current}`,
      ),
    ).toBe("0|0|1");
  });
  it("rolls back invalid bodies and native tampering without losing staged source data", async () => {
    for (const value of [
      { ...notificationDigestFixture(), totals: [] },
      { ...notificationDigestFixture(), version: 2 },
    ])
      expect(
        await last(
          `${personal(value)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);${invalid(project)}${invalid(step)}SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),(SELECT (payload->>'parameters')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='notification');`,
        ),
      ).toBe("0|0|t");
    for (const corruption of [
      `payload=jsonb_set(payload,'{parameters}',to_jsonb('{"version":2}'::text))`,
      `projected_payload=jsonb_set(projected_payload,'{parameters}',payload->'parameters')`,
    ])
      expect(
        await last(
          `${selected()}${prepare}SELECT ${step};${projectBudgets}UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE stage_id=${target} AND entity='notification';${invalid(validate)}${current}`,
        ),
      ).toBe("0|0|1");
  });
  it("reauthorizes the selected graph and rolls back after a late lease loss", async () => {
    expect(
      await last(`${selected()}${auth(2)}${refuse(`PERFORM ${project}`, "42501", "EB_DENIED")}${auth()}
   CREATE FUNCTION pg_temp.expire_digest_projection() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
   CREATE TRIGGER synthetic_digest_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_digest_projection();
   ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
   SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|t");
  });
  it("keeps semantic validation and selected projection private and hardened", async () => {
    for (const signature of [
      "fn_notification_digest_valid(jsonb)",
      "fn_portable_restore_notification_digest(uuid,jsonb)",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${signature}'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
  });
});
