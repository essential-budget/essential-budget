import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetSharingModeReceiptSchema,
  matchesBudgetSharingModeReceipt,
} from "../../packages/core/src/budget-sharing-mode.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  seed as backupSeed,
  imageSeed,
  remember,
} from "./backup-snapshot-fixture.js";

const command = {
  command: "budget-sharing-mode.set",
  requestId: id(4700),
  budgetId: budget,
  expectedVersion: 1,
  expectedScopeRevision: 0,
  mode: "personal",
};
const seed = `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';
  INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic other','JPY');
  INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner'),('${id(21)}','${id(6)}','view');
  INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${id(21)}');
  UPDATE public.user_settings SET last_selected_budget_id='${budget}' WHERE user_id IN ('${id(1)}','${id(2)}','${id(4)}');
  UPDATE public.user_settings SET last_selected_budget_id='${id(21)}' WHERE user_id='${id(6)}';
  INSERT INTO public.user_budget_sort(user_id,budget_id,sort_order) VALUES
    ('${id(1)}','${budget}',1),('${id(2)}','${budget}',1),('${id(4)}','${budget}',1),
    ('${id(6)}','${budget}',1),('${id(6)}','${id(21)}',2);
  INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at,expires_at)
    VALUES('${id(500)}',repeat('a',64),'${budget}','view','${id(1)}','${id(2)}','member@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(501)}',repeat('b',64),'${budget}','edit','${id(4)}','${id(3)}','outside@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(502)}',repeat('c',64),'${budget}','owner','${id(1)}','${id(6)}','owner@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(503)}',repeat('d',64),'${budget}','view','${id(1)}','${id(2)}','member@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(504)}',repeat('e',64),'${budget}','edit','${id(1)}','${id(2)}','member@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(505)}',repeat('f',64),'${budget}','view','${id(1)}','${id(2)}','member@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(506)}',repeat('1',64),'${budget}','edit','${id(1)}',NULL,'unbound@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP-interval '1 day'),
    ('${id(507)}',repeat('2',64),'${budget}','view','${id(1)}','${id(6)}','viewer@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(508)}',repeat('3',64),NULL,NULL,'${id(1)}',NULL,NULL,CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(509)}',repeat('4',64),'${id(21)}','view','${id(1)}','${id(2)}','member@example.test',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP+interval '1 day');
  UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP,accepted_by='${id(2)}' WHERE id='${id(503)}';
  UPDATE public.invitations SET declined_at=CURRENT_TIMESTAMP WHERE id='${id(504)}';
  UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP WHERE id='${id(505)}';
  INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id) VALUES
    ('${id(600)}','${id(2)}','budget-invite','${budget}','${id(500)}'),
    ('${id(601)}','${id(6)}','budget-invite','${budget}','${id(500)}'),
    ('${id(602)}','${id(6)}','budget-invite','${budget}','${id(502)}'),
    ('${id(603)}','${id(2)}','system','${budget}','${id(500)}');
  INSERT INTO public.notification_deliveries(id,recipient_id,notification_id,channel,target_key,state,sent_at) VALUES
    ('${id(700)}','${id(2)}','${id(600)}','email','synthetic-target','pending',NULL),
    ('${id(701)}','${id(6)}','${id(601)}','email','synthetic-target','pending',NULL),
    ('${id(702)}','${id(2)}','${id(600)}','email','synthetic-sent','sent',CURRENT_TIMESTAMP);
  INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(40)}','${budget}','Synthetic checking','checking',1234);`;

const snapshot = `jsonb_build_object(
  ${[
    "budgets",
    "budget_access",
    "invitations",
    "user_settings",
    "user_budget_sort",
    "accounts",
    "notifications",
    "notification_deliveries",
    "access_audit",
    "mutation_receipts",
    "scope_changes",
    "scope_revisions",
    "change_delivery",
    "instance_members",
  ]
    .map(
      (table) =>
        `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`,
    )
    .join(",")})`;
const save = (input: unknown = command, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_budget_sharing_mode_set(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (input: unknown, message: string, code: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_sharing_mode_set(${json(input)});
    EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
    RAISE EXCEPTION 'Expected sharing mode refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("atomic reviewed Personal/Shared transitions", () => {
  let database: DisposableDatabase;
  const sql = (value: string) => database.sql("\\set QUIET on\n" + value);
  const run = async (
    body: string,
    query = saved(),
    actor = 1,
    setup = "",
  ): Promise<unknown> =>
    JSON.parse(
      (
        await sql(
          `BEGIN;${fixture}${seed}${setup}${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`,
        )
      )
        .split("\n")
        .at(-1) ?? "",
    );
  const rejected = async (
    input: unknown = command,
    message = "EB_DENIED",
    code = "42501",
    actor = 1,
    setup = "",
  ) =>
    expect(
      await run(
        refuse(input, message, code),
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
        actor,
        `${setup}SELECT set_config('synthetic.before',(${snapshot})::text,true);`,
      ),
    ).toBe(true);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => database?.dispose());

  it("confirms one exact receipt while preserving accepted and pending owners", async () => {
    const result = await run(save());
    expect(budgetSharingModeReceiptSchema.parse(result)).toMatchObject({
      ...receiptIdentity(),
      previousMode: "shared",
      mode: "personal",
      budgetVersion: 2,
      scopeRevision: 1,
      removedMembers: 2,
      cancelledInvitations: 4,
    });
    expect(matchesBudgetSharingModeReceipt(command, result, id(1))).toBe(true);
    expect(
      await run(
        save(),
        `jsonb_build_array(
      (SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access WHERE budget_id='${budget}'),
      (SELECT jsonb_agg(jsonb_build_array(id,revoked_at IS NOT NULL,version) ORDER BY id) FROM public.invitations),
      (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit))`,
      ),
    ).toEqual([
      [
        [id(1), "owner", 1],
        [id(4), "owner", 1],
      ],
      [
        [id(500), true, 2],
        [id(501), true, 2],
        [id(502), false, 1],
        [id(503), false, 1],
        [id(504), false, 1],
        [id(505), true, 1],
        [id(506), true, 2],
        [id(507), true, 2],
        [id(508), false, 1],
        [id(509), false, 1],
      ],
      1,
      6,
    ]);
  });
  it("clears only affected selection/order and publishes current personal settings without touching financial rows", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array(
      (SELECT jsonb_agg(jsonb_build_array(user_id,last_selected_budget_id,version) ORDER BY user_id) FROM public.user_settings WHERE user_id IN ('${id(1)}','${id(2)}','${id(4)}','${id(6)}')),
      (SELECT jsonb_agg(jsonb_build_array(user_id,budget_id,sort_order,version) ORDER BY user_id,budget_id) FROM public.user_budget_sort),
      (SELECT jsonb_agg(jsonb_build_array(scope_id,entity_version,operation,ordinal) ORDER BY scope_id) FROM public.scope_changes WHERE entity_kind='settings'),
      (SELECT jsonb_build_array(name,balance,version) FROM public.accounts WHERE id='${id(40)}'),
      (SELECT jsonb_build_array(sharing_mode,version) FROM public.budgets WHERE id='${id(21)}'),
      (SELECT count(*) FROM public.instance_members))`,
      ),
    ).toEqual([
      [
        [id(1), budget, 1],
        [id(2), null, 2],
        [id(4), budget, 1],
        [id(6), id(21), 1],
      ],
      [
        [id(1), budget, 1, 1],
        [id(4), budget, 1, 1],
        [id(6), id(21), 2, 1],
      ],
      [[id(2), 2, "invalidate", 2]],
      ["Synthetic checking", 1234, 1],
      ["personal", 1],
      5,
    ]);
  });
  it("actions only matching pending notices and skips only pending deliveries", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array(
      (SELECT jsonb_agg(jsonb_build_array(id,actioned_at IS NOT NULL,version) ORDER BY id) FROM public.notifications),
      (SELECT jsonb_agg(jsonb_build_array(id,state,error_code) ORDER BY id) FROM public.notification_deliveries),
      (SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes WHERE scope_kind='personal' AND entity_kind='budget'))`,
      ),
    ).toEqual([
      [
        [id(600), true, 2],
        [id(601), false, 1],
        [id(602), false, 1],
        [id(603), false, 1],
      ],
      [
        [id(700), "skipped", "invitation_cancelled"],
        [id(701), "pending", null],
        [id(702), "sent", null],
      ],
      [id(1), id(2), id(3), id(4), id(6)],
    ]);
  });
  it("preserves an existing consistent backup, captured financial rows and image pins", async () => {
    const backupState = `jsonb_build_array(
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.backup_generations r),
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM eb_private.backup_snapshots r),
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM eb_private.backup_snapshot_rows r),
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.object_pins r),
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.file_objects r))`;
    expect(
      await run(
        save(),
        `jsonb_build_array(
      ${backupState}=current_setting('synthetic.backup')::jsonb,
      (SELECT payload::jsonb->>'sharing_mode' FROM eb_private.backup_snapshot_rows WHERE entity='budget'),
      (SELECT sharing_mode FROM public.budgets WHERE id='${budget}'),
      (SELECT payload::jsonb->>'balance' FROM eb_private.backup_snapshot_rows WHERE entity='account'),
      (SELECT count(*) FROM public.object_pins))`,
        1,
        `${backupSeed}${imageSeed}${remember}SELECT set_config('synthetic.backup',(${backupState})::text,true);`,
      ),
    ).toEqual([true, "shared", "personal", "1234", 1]);
  });
  it.each(["personal", "shared"] as const)(
    "Shared from %s preserves all grants and invitations",
    async (previousMode) => {
      const input = { ...command, mode: "shared" },
        result = await run(
          save(input),
          saved(),
          1,
          `UPDATE public.budgets SET sharing_mode='${previousMode}' WHERE id='${budget}';`,
        );
      expect(result).toMatchObject({
        mode: "shared",
        previousMode,
        budgetVersion: previousMode === "shared" ? 1 : 2,
        removedMembers: 0,
        cancelledInvitations: 0,
        scopeRevision: 1,
      });
      expect(matchesBudgetSharingModeReceipt(input, result, id(1))).toBe(true);
      expect(
        await run(
          save(input),
          `jsonb_build_array((SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}'),
      (SELECT count(*) FROM public.invitations WHERE revoked_at IS NOT NULL),(SELECT count(*) FROM public.access_audit))`,
        ),
      ).toEqual([4, 1, 0]);
    },
  );
  it("explicit Personal reapplication cleans reviewed ordinary access even when grouping is unchanged", async () => {
    const result = await run(
      save(),
      saved(),
      1,
      `UPDATE public.budgets SET sharing_mode='personal' WHERE id='${budget}';`,
    );
    expect(result).toMatchObject({
      previousMode: "personal",
      mode: "personal",
      budgetVersion: 2,
      removedMembers: 2,
      cancelledInvitations: 4,
      scopeRevision: 1,
    });
    expect(matchesBudgetSharingModeReceipt(command, result, id(1))).toBe(true);
  });
  it("a true Personal no-op preserves budget version but commits one reviewed scope revision", async () => {
    const result = await run(
      save(),
      saved(),
      1,
      `UPDATE public.budgets SET sharing_mode='personal' WHERE id='${budget}';
      DELETE FROM public.budget_access WHERE budget_id='${budget}' AND role IN ('view','edit');
      DELETE FROM public.invitations WHERE budget_id='${budget}' AND budget_role IN ('view','edit');`,
    );
    expect(result).toMatchObject({
      previousMode: "personal",
      mode: "personal",
      budgetVersion: 1,
      removedMembers: 0,
      cancelledInvitations: 0,
      scopeRevision: 1,
    });
    expect(matchesBudgetSharingModeReceipt(command, result, id(1))).toBe(true);
  });
  it.each([2, 5, 6])(
    "refuses nonowner %s without any partial effect",
    async (actor) => rejected(command, "EB_DENIED", "42501", actor),
  );
  it("refuses a current user outside instance membership", async () =>
    rejected(command, "EB_MEMBERSHIP_REQUIRED", "42501", 3));
  it.each([
    { actor: 1, setup: `DELETE FROM auth.sessions WHERE id='${id(101)}';` },
    {
      actor: 4,
      setup: `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(4)}';`,
    },
  ])(
    "refuses retired identity without partial effects: $actor",
    async ({ actor, setup }) =>
      rejected(command, "EB_UNAUTHENTICATED", "42501", actor, setup),
  );
  it.each([
    null,
    {},
    [],
    { ...command, command: "budget.update" },
    { ...command, mode: "public" },
    { ...command, actorId: id(1) },
    { ...command, removedMembers: 0 },
    { ...command, budgetId: "invalid" },
    { ...command, requestId: "invalid" },
    { ...command, expectedVersion: 0 },
    { ...command, expectedScopeRevision: -1 },
    { ...command, expectedScopeRevision: 0.5 },
    { ...command, expectedScopeRevision: "0" },
    { ...command, expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
  ])("rejects malformed authority or review input %#", async (input) =>
    rejected(input, "EB_INVALID_INPUT", "22023"),
  );
  it.each([
    { ...command, expectedVersion: 2 },
    { ...command, expectedScopeRevision: 1 },
  ])("rejects a changed review %# before cleanup", async (input) =>
    rejected(input, "EB_VERSION_CONFLICT", "P0001"),
  );
  it("returns an exact retry without replaying cleanup or advancing revisions", async () => {
    expect(
      await run(
        `${save()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},
      (SELECT count(*) FROM public.mutation_receipts),(SELECT version FROM public.budgets WHERE id='${budget}'),
      (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual([true, 1, 2, 1]);
  });
  it.each([
    { ...command, mode: "shared" },
    { ...command, expectedVersion: 2 },
    { ...command, expectedScopeRevision: 1 },
  ])(
    "rejects request reuse with different normalized intent %#",
    async (input) => {
      expect(
        await run(
          `${save()}${refuse(input, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(1);
    },
  );
  it("normalizes equivalent integral JSON spellings for exact replay", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.again',public.fn_budget_sharing_mode_set(${json(command)} || '{"expectedVersion":1.0,"expectedScopeRevision":0.0}')::text,true);`,
        `${saved()}=${saved("again")}`,
      ),
    ).toBe(true);
  });
  it("permits a current co-owner and preserves inactive co-owners while removing inactive ordinary grants", async () => {
    expect(await run(save(), saved(), 4)).toMatchObject({
      actorId: id(4),
      removedMembers: 2,
      cancelledInvitations: 4,
    });
    expect(
      await run(
        save(),
        `jsonb_build_array(
      (SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}'),
      (SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'))`,
        1,
        `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id IN ('${id(2)}','${id(4)}');`,
      ),
    ).toEqual(["owner", 0]);
  });
  it.each([id(21), id(99)])(
    "denies a foreign or absent budget %s without effects",
    async (budgetId) =>
      rejected({ ...command, budgetId }, "EB_DENIED", "42501", 4),
  );
  it("rejects a missing reviewed scope without repairing or changing it", async () =>
    rejected(
      command,
      "EB_VERSION_CONFLICT",
      "P0001",
      1,
      `DELETE FROM public.scope_revisions WHERE kind='budget' AND id='${budget}';`,
    ));
  it("preserves a maximum safe entity version on a true no-op", async () => {
    const input = {
      ...command,
      mode: "shared",
      expectedVersion: Number.MAX_SAFE_INTEGER,
    };
    const result = await run(
      save(input),
      saved(),
      1,
      `UPDATE public.budgets SET version=9007199254740991 WHERE id='${budget}';`,
    );
    expect(matchesBudgetSharingModeReceipt(input, result, id(1))).toBe(true);
    expect(result).toMatchObject({
      budgetVersion: Number.MAX_SAFE_INTEGER,
      scopeRevision: 1,
      removedMembers: 0,
      cancelledInvitations: 0,
    });
  });
  it("confirms an old receipt after a later grouping and new grants without repeating cleanup", async () => {
    expect(
      await run(
        `${save()}
      ${save({ ...command, requestId: id(4701), mode: "shared", expectedVersion: 2, expectedScopeRevision: 1 }, "later")}
      RESET ROLE;
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(2)}','view');
      INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,expires_at)
        VALUES('${id(510)}',repeat('5',64),'${budget}','edit','${id(1)}','${id(6)}',CURRENT_TIMESTAMP+interval '1 day');
      SELECT set_config('synthetic.before',(${snapshot})::text,true);
      ${claims()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},${snapshot}=current_setting('synthetic.before')::jsonb,
      (SELECT jsonb_build_array(sharing_mode,version) FROM public.budgets WHERE id='${budget}'))`,
      ),
    ).toEqual([true, true, ["shared", 3]]);
  });
  it.each([
    {
      setup: `UPDATE public.budget_access SET role='edit',version=2 WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      message: "EB_DENIED",
    },
    {
      setup: `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
      message: "EB_UNAUTHENTICATED",
    },
    {
      setup: `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      message: "EB_MEMBERSHIP_REQUIRED",
    },
  ])(
    "rechecks current authority before historical replay: $message",
    async ({ setup, message }) => {
      expect(
        await run(
          `${save()}RESET ROLE;${setup}
      SELECT set_config('synthetic.before',(${snapshot})::text,true);
      ${claims()}${refuse(command, message, "42501")}`,
          `${snapshot}=current_setting('synthetic.before')::jsonb`,
        ),
      ).toBe(true);
    },
  );
  it("keeps request IDs actor-scoped and cannot replay another owner's historical receipt", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;${claims(4)}${refuse(command, "EB_VERSION_CONFLICT", "P0001")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });
  it.each([
    `UPDATE public.budgets SET version=9007199254740991 WHERE id='${budget}';`,
    `UPDATE public.budget_access SET version=9007199254740991 WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
    `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(2)}';`,
    `UPDATE public.invitations SET version=9007199254740991 WHERE id='${id(507)}';`,
    `UPDATE public.notifications SET version=9007199254740991 WHERE id='${id(600)}';`,
  ])("rolls back every row on a version boundary %#", async (setup) =>
    rejected(
      setup.startsWith("UPDATE public.budgets ")
        ? { ...command, expectedVersion: Number.MAX_SAFE_INTEGER }
        : command,
      "EB_VERSION_OVERFLOW",
      "22003",
      1,
      setup,
    ),
  );
  it.each(["budget", "personal"] as const)(
    "rolls back cleanup when late %s invalidation overflows",
    async (kind) =>
      rejected(
        kind === "budget"
          ? { ...command, expectedScopeRevision: Number.MAX_SAFE_INTEGER }
          : command,
        "EB_REVISION_OVERFLOW",
        "22003",
        1,
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='${kind}' AND id='${kind === "budget" ? budget : id(3)}';`,
      ),
  );
  it("exposes only hardened authenticated execution with no direct table mutation", async () => {
    expect(
      JSON.parse(
        await sql(`SELECT jsonb_build_array(
      has_function_privilege('anon','public.fn_budget_sharing_mode_set(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_budget_sharing_mode_set(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_budget_sharing_mode_set(jsonb)','EXECUTE'),
      (SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_budget_sharing_mode_set(jsonb)'::regprocedure));`),
      ),
    ).toEqual([false, true, false, [true, "v", ["search_path=pg_catalog"]]]);
    for (const table of [
      "budgets",
      "budget_access",
      "invitations",
      "user_settings",
      "notifications",
      "mutation_receipts",
    ])
      expect(
        await run(
          `DO $assert$ BEGIN BEGIN DELETE FROM public.${table};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct DML allowed';END $assert$;`,
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(0);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "reviewed sharing mode races under %s",
  (isolation) => {
    it.each([
      "duplicate",
      "new-request",
      "co-owner",
      "owner-loss",
      "promotion",
      "removal",
      "acceptance",
      "owner-acceptance",
      "session-loss",
      "instance-loss",
    ] as const)(
      "serializes %s without acting on an obsolete review",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          const accepting =
            kind === "acceptance" || kind === "owner-acceptance";
          const role = kind === "owner-acceptance" ? "owner" : "view";
          await database.sql(
            fixture +
              seed +
              (accepting
                ? `
            INSERT INTO auth.users(id) VALUES('${id(7)}');
            INSERT INTO auth.sessions(id,user_id) VALUES('${id(107)}','${id(7)}');
            INSERT INTO public.instance_members(user_id,role) VALUES('${id(7)}','member');
            INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email)
              VALUES('${id(511)}','named','${budget}','${role}','${id(1)}','${id(7)}','synthetic@example.test');`
                : ""),
          );
          const participant = (
            operation: string,
            actor: number | null = 1,
          ) => ({
            prepare: `CREATE FUNCTION pg_temp.change_mode() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
              WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_UNAUTHENTICATED','EB_MEMBERSHIP_REQUIRED') THEN RETURN 'denied';END IF;RAISE;
              WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
              END $test$;GRANT EXECUTE ON FUNCTION pg_temp.change_mode() TO authenticated;`,
            run: `${actor === null ? "" : claims(actor)}SELECT pg_temp.change_mode()`,
          });
          const mode = (input: unknown = command) =>
            `PERFORM public.fn_budget_sharing_mode_set(${json(input)})`;
          const member = (userId: string, nextRole?: string) =>
            `PERFORM public.fn_budget_member_mutate(${json({
              command: nextRole
                ? "budget-member.role.set"
                : "budget-member.remove",
              requestId: id(4701),
              budgetId: budget,
              userId,
              expectedVersion: 1,
              ...(nextRole ? { role: nextRole } : {}),
            })})`;
          const other =
            kind === "owner-loss"
              ? participant(member(id(1), "edit"))
              : kind === "promotion"
                ? participant(member(id(2), "owner"), 4)
                : kind === "removal"
                  ? participant(member(id(2)), 4)
                  : accepting
                    ? participant(
                        `PERFORM public.fn_budget_invitation_respond(${json({ command: "budget-invitation.respond", requestId: id(4701), budgetId: budget, invitationId: id(511), expectedVersion: 1, expectedRole: role, action: "accept", blockInviter: false })})`,
                        7,
                      )
                    : kind === "session-loss"
                      ? participant(
                          `DELETE FROM auth.sessions WHERE id='${id(101)}'`,
                          null,
                        )
                      : kind === "instance-loss"
                        ? participant(
                            `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
                            null,
                          )
                        : participant(
                            mode(
                              kind === "duplicate"
                                ? command
                                : { ...command, requestId: id(4701) },
                            ),
                            kind === "co-owner" ? 4 : 1,
                          );
          const results = await synchronizedSql(database, isolation, [
            participant(mode()),
            other,
          ]);
          expect(results).toContain("committed");
          if (isolation === "REPEATABLE READ")
            expect(
              results.filter((value) => value === "stale-snapshot"),
            ).toHaveLength(1);
          else if (kind === "duplicate")
            expect(results).toEqual(["committed", "committed"]);
          else if (["new-request", "co-owner"].includes(kind))
            expect(
              results.filter((value) => value === "conflict"),
            ).toHaveLength(1);
          else if (["promotion", "removal", "acceptance"].includes(kind))
            expect(results).toEqual(
              results[0] === "committed"
                ? ["committed", "denied"]
                : ["conflict", "committed"],
            );
          else if (kind === "owner-acceptance")
            expect(results).toEqual(
              results[0] === "committed"
                ? ["committed", "committed"]
                : ["conflict", "committed"],
            );
          else
            expect(results).toEqual(
              results[0] === "committed"
                ? ["committed", "committed"]
                : ["denied", "committed"],
            );
          if (kind === "duplicate")
            await database.sql(
              `BEGIN;${claims()}SELECT public.fn_budget_sharing_mode_set(${json(command)});COMMIT;`,
            );
          const modeCommitted =
            kind === "duplicate" ||
            results[0] === "committed" ||
            (["new-request", "co-owner"].includes(kind) &&
              results[1] === "committed");
          const otherCommitted = results[1] === "committed";
          const state: unknown = JSON.parse(
            await database.sql(`SELECT jsonb_build_array(
            (SELECT jsonb_build_array(sharing_mode,version) FROM public.budgets WHERE id='${budget}'),
            (SELECT count(*) FROM public.mutation_receipts WHERE command='budget-sharing-mode.set'),
            (SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'),
            (SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}'),
            (SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(7)}'),
            (SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}'),
            (SELECT jsonb_build_array(balance,version) FROM public.accounts WHERE id='${id(40)}'),
            (SELECT revoked_at IS NOT NULL FROM public.invitations WHERE id='${id(502)}'));`),
          );
          expect(state).toEqual([
            modeCommitted ? ["personal", 2] : ["shared", 1],
            modeCommitted ? 1 : 0,
            modeCommitted || (kind === "removal" && otherCommitted)
              ? null
              : kind === "promotion" && otherCommitted
                ? "owner"
                : "edit",
            kind === "owner-loss" && otherCommitted ? "edit" : "owner",
            accepting && otherCommitted ? role : null,
            "owner",
            [1234, 1],
            false,
          ]);
          if (accepting)
            expect(
              JSON.parse(
                await database.sql(
                  `SELECT jsonb_build_array(accepted_at IS NOT NULL,revoked_at IS NOT NULL) FROM public.invitations WHERE id='${id(511)}'`,
                ),
              ),
            ).toEqual([otherCommitted, kind === "acceptance" && modeCommitted]);
        } finally {
          await database.dispose();
        }
      },
    );
  },
);

function receiptIdentity() {
  return {
    command: command.command,
    requestId: command.requestId,
    budgetId: budget,
    actorId: id(1),
  };
}
