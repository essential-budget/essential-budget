import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  requireNotificationNotice,
  type NotificationNotice,
} from "../../packages/core/src/notification-notice.js";
import { notificationNoticeFixtures } from "../../packages/core/tests/notification-notice-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  budgetRow,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";
const source = id(29100),
  bankId = id(29000),
  otherBudget = id(21);
const first = "current_setting('synthetic.notice_budget')::uuid",
  second = "current_setting('synthetic.other_notice_budget')::uuid";
const times = {
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const bank = {
  id: bankId,
  budget_id: budget,
  owner_user_id: id(4),
  provider: "simplefin",
  state: "ready",
  protocol_version: null,
  institution_name: "Synthetic institution",
  institution_domain: "example.invalid",
  last_error_code: null,
  ...times,
};
const notices = () =>
  notificationNoticeFixtures().map((notice, n) => ({
    id: id(29200 + n),
    recipient_id: source,
    kind: notice.kind,
    budget_id: ["instance-invite", "account-removal-notice"].includes(
      notice.kind,
    )
      ? null
      : budget,
    invitation_id: notice.kind.endsWith("-invite") ? id(29300 + n) : null,
    historical_budget_id: null,
    historical_invitation_id: null,
    parameters: JSON.stringify(notice.parameters),
    read_at: account.created_at,
    actioned_at: notice.kind.endsWith("-invite") ? account.created_at : null,
    response: notice.kind.endsWith("-invite") ? "accepted" : null,
    ...times,
  }));
const personal = (rows = notices()) =>
  stage({ notification: rows }, true, id(29101), source);
const budgetStage = (
  sourceBudget = budget,
  request = id(3100),
  withBank = true,
) =>
  stage(
    {
      budget: [{ ...budgetRow, id: sourceBudget, currency: "USD" }],
      ...(withBank
        ? { "bank-connection": [{ ...bank, budget_id: sourceBudget }] }
        : {}),
    },
    false,
    request,
    sourceBudget,
  );
const selected = (rows = notices(), withBank = true) =>
  `${budgetStage(budget, id(3100), withBank)}SELECT set_config('synthetic.notice_budget',${target}::text,true);${personal(rows)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${first}]);`;
const project = (noticeId = id(29200)) =>
  `eb_private.fn_portable_restore_project_personal_row(${target},'notification',${json([noticeId])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const prepare = `SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const projectBudget = `SELECT eb_private.fn_portable_restore_project_step(${first},0);`;
const valid = (kind: unknown, parameters: unknown) => {
  try {
    requireNotificationNotice(kind, parameters);
    return true;
  } catch {
    return false;
  }
};
const current = `SELECT (SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.bank_connections);`;

describe("retained event notice payloads and inactive authority", () => {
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
  it("agrees on all thirteen kinds and rejects required-null or unknown fields without fallthrough", async () => {
    const values = notificationNoticeFixtures().flatMap((notice) => [
      notice,
      ...[
        null,
        [],
        {},
        { ...notice.parameters, version: 2 },
        { ...notice.parameters, version: "1" },
        { ...notice.parameters, actorId: id(1) },
        ...Object.keys(notice.parameters).map((key) => ({
          ...notice.parameters,
          [key]: null,
        })),
      ].map((parameters) => ({ kind: notice.kind, parameters })),
    ]);
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_notification_notice_valid(value->>'kind',value->'parameters') ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(values.map((v) => valid(v.kind, v.parameters)));
    expect(
      await database.sql(
        "SELECT eb_private.fn_notification_notice_valid(NULL,'{}'),eb_private.fn_notification_notice_valid('system','{}'),eb_private.fn_notification_notice_valid('bill-due-digest','{}'),eb_private.fn_notification_notice_valid('budget-invite',NULL);",
      ),
    ).toBe("f|f|f|f");
  });
  it("retains optional absence, inactive references, role choices and exact integer boundaries", async () => {
    const actor = {
      kind: "historical-user",
      id: null,
      label: "Synthetic deleted member",
    };
    const values = [
      ...["view", "edit", "owner"].map((permission) => ({
        kind: "budget-invite",
        parameters: { version: 1, budgetName: "Synthetic", actor, permission },
      })),
      {
        kind: "instance-invite",
        parameters: {
          version: 1,
          instanceName: "Synthetic",
          actor,
          role: "administrator",
        },
      },
      {
        kind: "access-changed",
        parameters: {
          version: 1,
          budgetName: "Synthetic",
          actor,
          newPermission: "owner",
        },
      },
      {
        kind: "owner-demoted",
        parameters: {
          version: 1,
          budgetName: "Synthetic",
          newPermission: "view",
        },
      },
      {
        kind: "bank-connection-restored",
        parameters: {
          version: 1,
          connection: {
            kind: "historical-bank-connection",
            id: bankId,
            institutionName: "Synthetic",
          },
        },
      },
      ...[0, Number.MAX_SAFE_INTEGER].map((amount) => ({
        kind: "receipt-price-low",
        parameters: {
          version: 1,
          productKey: "synthetic",
          productName: "Synthetic",
          amount,
          currency: "USD",
        },
      })),
      {
        kind: "receipt-recap-annual",
        parameters: {
          version: 1,
          year: 9999,
          receiptsScanned: Number.MAX_SAFE_INTEGER,
        },
      },
      {
        kind: "account-removal-notice",
        parameters: { version: 1, graceDays: Number.MAX_SAFE_INTEGER },
      },
    ];
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_notification_notice_valid(value->>'kind',value->'parameters') ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(values.map((v) => valid(v.kind, v.parameters)));
    for (const [index, path, value] of [
      [10, "amount", "123.000000000000000001"],
      [11, "year", "2026.000000000000000001"],
      [11, "receiptsScanned", "9007199254740991.00000001"],
      [12, "graceDays", "30.000000000000000001"],
    ] as const) {
      const notice = notificationNoticeFixtures()[index]!;
      expect(
        await database.sql(
          `SELECT eb_private.fn_notification_notice_valid('${notice.kind}',jsonb_set(${json(notice.parameters)},'{${path}}','${value}'));`,
        ),
      ).toBe("f");
    }
  });
  it("rejects active actor identity, nested authority, credentials, invalid amounts and enum drift", async () => {
    const fixtures = notificationNoticeFixtures();
    const cases: [number, string, unknown][] = [
      [0, "actor", { kind: "user", id: id(1), label: "Synthetic" }],
      [
        0,
        "actor",
        {
          kind: "historical-user",
          id: id(1),
          label: "Synthetic",
          permission: "owner",
        },
      ],
      [0, "actor", { kind: "historical-user", id: "bad", label: "Synthetic" }],
      [0, "actor", { kind: "historical-user", id: null, label: " " }],
      [0, "permission", "administrator"],
      [1, "role", "owner"],
      [7, "newPermission", "owner"],
      [8, "reason", "premium-expired"],
      [
        9,
        "connection",
        {
          kind: "bank-connection",
          id: bankId,
          institutionName: "Synthetic",
          accessUrl: "https://example.invalid",
        },
      ],
      [10, "amount", -1],
      [10, "currency", "ABC"],
      [10, "productKey", " "],
      [11, "year", 0],
      [11, "year", 10000],
      [11, "receiptsScanned", -1],
      [12, "graceDays", 0],
    ];
    for (const [index, key, value] of cases) {
      const notice = fixtures[index]!;
      const parameters = { ...notice.parameters, [key]: value };
      expect(valid(notice.kind, parameters)).toBe(false);
      expect(
        await database.sql(
          `SELECT eb_private.fn_notification_notice_valid('${notice.kind}',${json(parameters)});`,
        ),
      ).toBe("f");
    }
  });
  it("preserves actor snapshots and original JSON text while deactivating invitation identity", async () => {
    const rows = notices();
    expect(
      await last(
        `${selected()}SELECT ${step};SELECT bool_and((projected_payload->>'parameters')=(payload->>'parameters')) FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='notification' AND payload->>'kind' NOT IN ('bank-reauth-required','bank-connection-restored');`,
      ),
    ).toBe("t");
    expect(
      await last(
        `${selected()}SELECT ${project()}->'invitation_id'='null'::jsonb,${project()}->>'historical_invitation_id'='${rows[0]!.invitation_id}',(${project()}->>'parameters')::jsonb->'actor'=${json((notificationNoticeFixtures()[0] as Extract<NotificationNotice, { kind: "budget-invite" }>).parameters.actor)},${project()}->>'response'='accepted';`,
      ),
    ).toBe("t|t|t|t");
  });
  it("maps bank references within the selected budget while the restored integration still needs authorization", async () => {
    expect(
      await last(
        `${selected()}${prepare}SELECT ${step};${projectBudget}SELECT ${validate};SELECT ((${project(id(29208))}->>'parameters')::jsonb#>>'{connection,id}')=(eb_private.fn_portable_restore_key(${first},'bank-connection',${json([bankId])})->>0),(SELECT projected_payload->>'state'='needs-auth' FROM eb_private.portable_restore_rows WHERE stage_id=${first} AND entity='bank-connection'),${validate}->>'sourceRows';`,
      ),
    ).toBe("t|t|17");
    expect(
      await last(
        `${selected()}${prepare}SELECT ${step};${projectBudget}SELECT ${validate};${current}`,
      ),
    ).toBe("0|6|4|0|0");
  });
  it("distinguishes equal old connection IDs in two selected source budgets", async () => {
    const rows = [notices()[8]!, { ...notices()[9]!, budget_id: otherBudget }];
    expect(
      await last(
        `${budgetStage()}SELECT set_config('synthetic.notice_budget',${target}::text,true);${budgetStage(otherBudget, id(29102))}SELECT set_config('synthetic.other_notice_budget',${target}::text,true);${personal(rows)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${first},${second}]);SELECT ((${project(id(29208))}->>'parameters')::jsonb#>>'{connection,id}')=(eb_private.fn_portable_restore_key(${first},'bank-connection',${json([bankId])})->>0),((${project(id(29209))}->>'parameters')::jsonb#>>'{connection,id}')=(eb_private.fn_portable_restore_key(${second},'bank-connection',${json([bankId])})->>0), ((${project(id(29208))}->>'parameters')::jsonb#>>'{connection,id}')<>((${project(id(29209))}->>'parameters')::jsonb#>>'{connection,id}');`,
      ),
    ).toBe("t|t|t");
  });
  it("retains missing, unselected and already historical bank references as inactive original IDs", async () => {
    for (const setup of [
      `${personal()}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`,
      selected(notices(), false),
    ])
      expect(
        await last(
          `${setup}SELECT ((${project(id(29208))}->>'parameters')::jsonb#>>'{connection,kind}')='historical-bank-connection',((${project(id(29208))}->>'parameters')::jsonb#>>'{connection,id}')='${bankId}';`,
        ),
      ).toBe("t|t");
    const rows = notices(),
      body = notificationNoticeFixtures()[8] as Extract<
        NotificationNotice,
        { kind: "bank-reauth-required" }
      >;
    body.parameters.connection.kind = "historical-bank-connection";
    rows[8]!.parameters = JSON.stringify(body.parameters);
    expect(
      await last(
        `${selected(rows)}SELECT (${project(id(29208))}->>'parameters')=${json(rows[8]!.parameters)}#>>'{}';`,
      ),
    ).toBe("t");
  });
  it("rejects price-watch currency mismatch against a selected budget without changing archived amounts", async () => {
    expect(
      await last(
        `${selected()}UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{currency}','"JPY"') WHERE stage_id=${first} AND entity='budget';${invalid(project(id(29210)))}${invalid(step)}SELECT count(projected_payload) FROM eb_private.portable_restore_rows;`,
      ),
    ).toBe("0");
  });
  it("replays exact batches and rejects raw/projected tampering before native acceptance", async () => {
    expect(
      await last(
        `${selected()}SELECT set_config('synthetic.notice_receipt',${step}::text,true);SELECT ${step}=current_setting('synthetic.notice_receipt')::jsonb;`,
      ),
    ).toBe("t");
    for (const corruption of [
      `payload=jsonb_set(payload,'{parameters}',to_jsonb('{"version":2}'::text))`,
      `projected_payload=jsonb_set(projected_payload,'{parameters}',payload->'parameters')`,
    ])
      expect(
        await last(
          `${selected()}${prepare}SELECT ${step};${projectBudget}UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE stage_id=${target} AND entity='notification' AND source_key=${json([id(29208)])};${invalid(validate)}${current}`,
        ),
      ).toBe("0|6|4|0|0");
  });
  it("rolls back malformed notices atomically while preserving original staged bytes", async () => {
    const rows = notices();
    rows[11]!.parameters = '{"version":1,"year":2026,"authority":true}';
    expect(
      await last(
        `${selected(rows)}${invalid(step)}SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),(SELECT payload->>'parameters'=${json(rows[11]!.parameters)}#>>'{}' FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND source_key=${json([id(29211)])});`,
      ),
    ).toBe("0|0|t");
  });
  it("refuses foreign actors and rolls back writes and expiry after late revocation", async () => {
    expect(
      await last(`${selected()}${auth(2)}${refuse(`PERFORM ${project()}`, "42501", "EB_DENIED")}${auth()}
  CREATE FUNCTION pg_temp.expire_notice_projection() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
  CREATE TRIGGER synthetic_notice_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_notice_projection();
  ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
  SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|t");
  });
  it("keeps both helpers private with hardened invoker execution", async () => {
    for (const signature of [
      "fn_notification_notice_valid(text,jsonb)",
      "fn_portable_restore_notification_notice(uuid,text,uuid,jsonb)",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${signature}'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
  });
});
