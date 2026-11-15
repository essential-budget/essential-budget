import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetInvitationIssueReceiptSchema,
  matchesBudgetInvitationIssueReceipt,
} from "../../packages/core/src/budget-invitation-issue.js";
import { pendingBudgetInvitationsResultSchema } from "../../packages/core/src/budget-invitations.js";
import { budgetSharingInvitationsResultSchema } from "../../packages/core/src/budget-sharing-invitations.js";
import { requireNotificationNotice } from "../../packages/core/src/notification-notice.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
const command = {
  command: "budget-invitation.issue",
  requestId: id(2200),
  budgetId: budget,
  email: "recipient@example.invalid",
  role: "view",
};
const seed = `INSERT INTO auth.users(id,email) VALUES('${id(7)}','recipient@example.invalid'),('${id(8)}',NULL);
  INSERT INTO auth.sessions(id,user_id) VALUES('${id(107)}','${id(7)}'),('${id(108)}','${id(8)}');
  INSERT INTO public.instance_members(user_id,role) VALUES('${id(7)}','member');
  UPDATE auth.users SET email='owner@example.invalid' WHERE id='${id(1)}';`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.notification_dedup),(SELECT count(*) FROM public.scope_changes))`;
const save = (input: unknown = command, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_budget_invitation_issue(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (input: unknown, message: string, code: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_issue(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected invitation issue refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}
describe("transactional named invitation issuance", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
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
    input: unknown,
    message = "EB_INVALID_INPUT",
    code = "22023",
    actor = 1,
    setup = "",
  ) =>
    expect(
      await run(refuse(input, message, code), counts, actor, setup),
    ).toEqual([0, 0, 0, 0, 0, 0]);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it.each(["view", "edit", "owner"])(
    "creates named %s intent without expiry or accepted access",
    async (role) => {
      const input = { ...command, role };
      const receipt = budgetInvitationIssueReceiptSchema.parse(
        await run(save(input)),
      );
      expect(matchesBudgetInvitationIssueReceipt(input, receipt, id(1))).toBe(
        true,
      );
      expect(receipt).toMatchObject({
        created: true,
        recipientId: id(7),
        invitationVersion: 1,
        expiresAt: null,
        scopeRevision: 1,
      });
      expect(
        await run(
          save(input),
          `jsonb_build_array((SELECT jsonb_build_array(invitation_kind,token_digest,expires_at,budget_role,recipient_id) FROM public.invitations),(SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'),(SELECT jsonb_build_array(version,sharing_mode) FROM public.budgets WHERE id='${budget}'),${counts})`,
        ),
      ).toEqual([
        ["named", null, null, role, id(7)],
        0,
        [1, "personal"],
        [1, 1, 1, 1, 1, 2],
      ]);
    },
  );
  it("keeps exact historical retries and canonical email input idempotent", async () => {
    expect(
      await run(
        `${save()}${save({ ...command, email: "  RECIPIENT@EXAMPLE.INVALID  " }, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},${counts})`,
      ),
    ).toEqual([true, [1, 1, 1, 1, 1, 2]]);
  });
  it("returns existing same-role intent to another owner without another notice or audit", async () => {
    const result = await run(
      `${save()}RESET ROLE;${claims(4)}${save({ ...command, requestId: id(2201) }, "again")}`,
      `jsonb_build_array(${saved("again")},${counts},(SELECT created_by FROM public.invitations),${saved()}->>'invitationId'=${saved("again")}->>'invitationId')`,
    );
    const [receipt, state, issuer, same] = result as [
      unknown,
      unknown,
      unknown,
      unknown,
    ];
    expect(
      matchesBudgetInvitationIssueReceipt(
        { ...command, requestId: id(2201) },
        receipt,
        id(4),
      ),
    ).toBe(true);
    expect(receipt).toMatchObject({
      created: false,
      invitationVersion: 1,
      scopeRevision: 2,
    });
    expect(state).toEqual([1, 1, 2, 1, 1, 4]);
    expect(issuer).toBe(id(1));
    expect(same).toBe(true);
  });
  it("requires a versioned role edit instead of replacing different pending intent", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...command, requestId: id(2201), role: "edit" }, "EB_VERSION_CONFLICT", "P0001")}`,
        `jsonb_build_array((SELECT jsonb_build_array(budget_role,version) FROM public.invitations),${counts})`,
      ),
    ).toEqual([
      ["view", 1],
      [1, 1, 1, 1, 1, 2],
    ]);
  });
  it("does not reset accepted membership and preserves an older exact receipt after acceptance", async () => {
    await rejected(
      command,
      "EB_INVALID_INPUT",
      "22023",
      1,
      `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(7)}','owner');`,
    );
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP,accepted_by='${id(7)}';INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(7)}','edit');${claims()}${save(command, "again")}${refuse({ ...command, requestId: id(2201), role: "owner" }, "EB_INVALID_INPUT", "22023")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE user_id='${id(7)}'),${counts})`,
      ),
    ).toEqual([true, ["edit", 1], [1, 1, 1, 1, 1, 2]]);
  });
  it.each(["declined_at", "revoked_at"])(
    "creates a new identity after %s while preserving terminal history",
    async (column) => {
      expect(
        await run(
          `${save()}RESET ROLE;UPDATE public.invitations SET ${column}=CURRENT_TIMESTAMP;${claims()}${save({ ...command, requestId: id(2201), role: "edit" }, "again")}${save(command, "original")}`,
          `jsonb_build_array(${saved()}=${saved("original")},${saved()}->>'invitationId'<>${saved("again")}->>'invitationId',(SELECT count(*) FROM public.invitations WHERE ${column} IS NOT NULL),${counts},${saved("again")}->>'role')`,
        ),
      ).toEqual([true, true, 1, [2, 2, 2, 2, 2, 4], "edit"]);
    },
  );
  it("retains unknown email without provisioning any account or membership", async () => {
    const input = { ...command, email: "unknown@example.invalid" };
    const result = await run(
      save(input),
      `jsonb_build_array(${saved()},(SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.users),(SELECT count(*) FROM public.instance_members),${counts})`,
    );
    const [receipt, auth, users, members, state] = result as [
      unknown,
      unknown,
      unknown,
      unknown,
      unknown,
    ];
    expect(matchesBudgetInvitationIssueReceipt(input, receipt, id(1))).toBe(
      true,
    );
    expect(receipt).toMatchObject({ recipientId: null, expiresAt: null });
    expect([auth, users, members]).toEqual([8, 8, 6]);
    expect(state).toEqual([1, 1, 1, 0, 0, 2]);
  });
  it("does not silently bind an old unknown-email invitation when an account later appears", async () => {
    const input = { ...command, email: "later@example.invalid" };
    expect(
      await run(
        `${save(input)}RESET ROLE;INSERT INTO auth.users(id,email) VALUES('${id(9)}','later@example.invalid');${claims()}${save({ ...input, requestId: id(2201) }, "again")}`,
        `jsonb_build_array(${saved("again")}->'recipientId',(SELECT recipient_id FROM public.invitations),${counts})`,
      ),
    ).toEqual([null, null, [1, 1, 2, 0, 0, 4]]);
  });
  it.each(["owner@example.invalid", "  OWNER@EXAMPLE.INVALID  "])(
    "refuses self email %s",
    async (email) => {
      await rejected({ ...command, email });
    },
  );
  it("refuses ambiguous email without choosing an arbitrary account", async () => {
    await rejected(
      command,
      "EB_INVALID_INPUT",
      "22023",
      1,
      `UPDATE public.users SET email='RECIPIENT@EXAMPLE.INVALID' WHERE id='${id(8)}';`,
    );
  });
  it.each([false, true])(
    "keeps bound identity after email moves, including replacement account %s",
    async (replacement) => {
      expect(
        await run(
          `${save()}RESET ROLE;UPDATE auth.users SET email='changed@example.invalid' WHERE id='${id(7)}';${replacement ? `UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(8)}';` : ""}${claims()}${refuse({ ...command, requestId: id(2201) }, "EB_VERSION_CONFLICT", "P0001")}${refuse({ ...command, requestId: id(2202), email: "changed@example.invalid" }, "EB_VERSION_CONFLICT", "P0001")}`,
          `jsonb_build_array((SELECT recipient_id FROM public.invitations),${counts})`,
        ),
      ).toEqual([id(7), [1, 1, 1, 1, 1, 2]]);
    },
  );
  it("creates typed notice and permanent dedup with minimal historical actor attribution", async () => {
    const result = await run(
      save(),
      `jsonb_build_array((SELECT parameters FROM public.notifications),(SELECT key='budget-invite:'||(${saved()}->>'invitationId') FROM public.notification_dedup),(SELECT count(*) FROM public.notification_deliveries),(SELECT jsonb_build_array(action,previous_role,next_role) FROM public.access_audit))`,
    );
    const [notice, dedup, delivery, audit] = result as [
      unknown,
      unknown,
      unknown,
      unknown,
    ];
    expect(requireNotificationNotice("budget-invite", notice)).toEqual({
      kind: "budget-invite",
      parameters: {
        version: 1,
        budgetName: "Synthetic original",
        permission: "view",
        actor: {
          kind: "historical-user",
          id: id(1),
          label: "owner@example.invalid",
        },
      },
    });
    expect([dedup, delivery, audit]).toEqual([
      true,
      0,
      ["invite", null, "view"],
    ]);
  });
  it("suppresses privately blocked notice without disclosing blocking and restores it on unblock", async () => {
    const result = await run(
      `${save()}RESET ROLE;${claims(7)}SELECT set_config('synthetic.unblock',public.fn_invitation_block_mutate(${json({ command: "invitation-block.remove", requestId: id(2201), blockedUserId: id(1), blockId: id(700), expectedVersion: 1 })})::text,true);`,
      `jsonb_build_array(${saved()},current_setting('synthetic.unblock')::jsonb->'restoredNotices',(SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.notification_dedup))`,
      1,
      `INSERT INTO public.invitation_blocks(id,owner_user_id,blocked_user_id) VALUES('${id(700)}','${id(7)}','${id(1)}');`,
    );
    const [receipt, restored, notices, dedup] = result as [
      unknown,
      unknown,
      unknown,
      unknown,
    ];
    expect(matchesBudgetInvitationIssueReceipt(command, receipt, id(1))).toBe(
      true,
    );
    expect([restored, notices, dedup]).toEqual([1, 1, 1]);
    expect(
      await run(
        save(),
        counts,
        1,
        `INSERT INTO public.invitation_blocks(owner_user_id,blocked_user_id) VALUES('${id(7)}','${id(1)}');`,
      ),
    ).toEqual([1, 1, 1, 0, 0, 2]);
  });
  it("does not recreate deleted notices on duplicate issue", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.notifications;${claims()}${save({ ...command, requestId: id(2201) }, "again")}`,
        counts,
      ),
    ).toEqual([1, 1, 2, 0, 1, 4]);
  });
  it.each([null, "future", "expired"] as const)(
    "reads %s named expiry consistently without changing join semantics",
    async (expiry) => {
      const update =
        expiry === null
          ? ""
          : `UPDATE public.invitations SET created_at=CURRENT_TIMESTAMP-interval '2 days',expires_at=CURRENT_TIMESTAMP${expiry === "future" ? "+interval '1 day'" : "-interval '1 day'"};`;
      const result = await run(
        `${save()}RESET ROLE;${update}${claims(7)}SELECT set_config('synthetic.inbox',public.fn_pending_budget_invitations_read('{}')::text,true);RESET ROLE;${claims()}SELECT set_config('synthetic.sharing',public.fn_budget_sharing_invitations_read(${json({ budgetId: budget })})::text,true);`,
        `jsonb_build_array(current_setting('synthetic.inbox')::jsonb,current_setting('synthetic.sharing')::jsonb)`,
      );
      const [inbox, sharing] = result as [unknown, unknown];
      const pending = pendingBudgetInvitationsResultSchema.parse(inbox),
        managed = budgetSharingInvitationsResultSchema.parse(sharing);
      expect(pending.invitations).toHaveLength(expiry === "expired" ? 0 : 1);
      expect(managed.invitations).toHaveLength(1);
      if (expiry === null) expect(managed.invitations[0]!.expiresAt).toBeNull();
    },
  );
  it.each([2, 5, 6, 7])(
    "requires actual budget ownership for caller %i",
    async (actor) => {
      await rejected(command, "EB_DENIED", "42501", actor);
    },
  );
  it("requires current instance membership independently of a retained owner grant", async () => {
    await rejected(
      command,
      "EB_MEMBERSHIP_REQUIRED",
      "42501",
      3,
      `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(3)}','owner');`,
    );
  });
  it.each([
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
    `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+interval '1 day' WHERE id='${id(1)}';`,
  ])("refuses inactive identity %#", async (setup) => {
    await rejected(command, "EB_UNAUTHENTICATED", "42501", 1, setup);
  });
  it.each([
    null,
    [],
    {},
    { ...command, command: "budget-invitation.accept" },
    { ...command, requestId: "invalid" },
    { ...command, budgetId: "invalid" },
    { ...command, email: null },
    { ...command, email: "invalid" },
    { ...command, email: "a".repeat(245) + "@example.invalid" },
    { ...command, email: ".bad@example.invalid" },
    { ...command, email: "bad..dots@example.invalid" },
    { ...command, role: null },
    { ...command, role: "administrator" },
    { ...command, recipientId: id(7) },
    { ...command, actorId: id(1) },
    { ...command, expiresAt: null },
    { ...command, token: "private" },
    { ...command, blocked: false },
  ])("refuses strict malformed command %#", async (input) => {
    await rejected(input);
  });
  it("binds request reuse to exact normalized intent", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...command, role: "owner" }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}${refuse({ ...command, email: "other@example.invalid" }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
        counts,
      ),
    ).toEqual([1, 1, 1, 1, 1, 2]);
  });
  it.each([
    [
      `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      "EB_DENIED",
    ],
    [`DELETE FROM public.budgets WHERE id='${budget}';`, "EB_DENIED"],
    [
      `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      "EB_MEMBERSHIP_REQUIRED",
    ],
  ] as const)(
    "requires current authority for historical retry %#",
    async (change, message) => {
      expect(
        await run(
          `${save()}RESET ROLE;${change}${claims()}${refuse(command, message, "42501")}`,
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(1);
    },
  );
  it("returns an existing historical receipt after recipient deletion without recreating intent", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.users WHERE id='${id(7)}';${claims()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([true, 0, 1]);
  });
  it.each(["budget", "personal"] as const)(
    "rolls back every effect after %s cursor overflow",
    async (scope) => {
      await rejected(
        command,
        "EB_REVISION_OVERFLOW",
        "22003",
        1,
        `INSERT INTO public.scope_revisions(kind,id,revision) VALUES('${scope}','${scope === "budget" ? budget : id(7)}',9007199254740991) ON CONFLICT(kind,id) DO UPDATE SET revision=EXCLUDED.revision;`,
      );
    },
  );
  it("binds all changed excluded columns in the complete recovery guard", async () => {
    expect(
      await run(save(), `eb_private.fn_backup_snapshot_schema_valid()`),
    ).toBe(true);
    expect(
      await run(
        "RESET ROLE;ALTER TABLE public.invitations ADD COLUMN synthetic_unknown text;",
        `eb_private.fn_backup_snapshot_schema_valid()`,
      ),
    ).toBe(false);
  });
  it("enforces named identity and join-link expiry constraints behind closed DML", async () => {
    for (const setup of [
      `INSERT INTO public.invitations(token_digest,budget_id,budget_role,created_by,expires_at) VALUES(NULL,'${budget}','view','${id(1)}',CURRENT_TIMESTAMP+interval '1 day');`,
      `INSERT INTO public.invitations(token_digest,budget_id,budget_role,created_by,expires_at) VALUES(repeat('a',64),'${budget}','view','${id(1)}',NULL);`,
      `INSERT INTO public.invitations(invitation_kind,token_digest,budget_id,budget_role,created_by,recipient_email) VALUES('named',repeat('a',64),'${budget}','view','${id(1)}','recipient@example.invalid');`,
      `INSERT INTO public.invitations(invitation_kind,created_by,recipient_email) VALUES('named','${id(1)}','recipient@example.invalid');`,
    ]) {
      expect(
        await run(
          `RESET ROLE;DO $assert$ BEGIN BEGIN ${setup} EXCEPTION WHEN check_violation THEN RETURN;END;RAISE EXCEPTION 'Expected invitation identity constraint';END $assert$;`,
          counts,
        ),
      ).toEqual([0, 0, 0, 0, 0, 0]);
    }
  });
  it("limits execution to authenticated callers and leaves invitation writes closed", async () => {
    for (const role of ["anon", "service_role"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_issue(${json(command)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected execution grant';END $assert$;ROLLBACK;`,
      );
    expect(
      await run(
        `DO $assert$ BEGIN BEGIN DELETE FROM public.invitations;EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected direct DML';END $assert$;`,
        counts,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0]);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_budget_invitation_issue(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "named issuance races under %s",
  (isolation) => {
    it.each([
      "duplicate",
      "different-role",
      "block",
      "owner-loss",
      "public-email",
      "auth-email",
    ] as const)("serializes %s", async (kind) => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        await database.sql(fixture + seed);
        const participant = (operation: string, actor = 1) => ({
          prepare: `CREATE FUNCTION pg_temp.issue_invitation() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.issue_invitation() TO authenticated;`,
          run: `${claims(actor)}SELECT pg_temp.issue_invitation()`,
        });
        const issue = (input: unknown = command) =>
          `PERFORM public.fn_budget_invitation_issue(${json(input)})`;
        const other =
          kind === "owner-loss"
            ? participant(
                `PERFORM public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(2201), budgetId: budget, userId: id(1), expectedVersion: 1, role: "edit" })})`,
              )
            : kind === "block"
              ? participant(
                  `PERFORM public.fn_invitation_block_mutate(${json({ command: "invitation-block.add", requestId: id(2201), blockedUserId: id(1), reason: "manual" })})`,
                  7,
                )
              : ["public-email", "auth-email"].includes(kind)
                ? {
                    prepare: `CREATE FUNCTION pg_temp.change_email() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN UPDATE ${kind === "auth-email" ? "auth" : "public"}.users SET email='changed@example.invalid' WHERE id='${id(7)}';RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;`,
                    run: "SELECT pg_temp.change_email()",
                  }
                : participant(
                    issue(
                      kind === "duplicate"
                        ? command
                        : { ...command, requestId: id(2201), role: "edit" },
                    ),
                    kind === "different-role" ? 4 : 1,
                  );
        const results = await synchronizedSql(database, isolation, [
          participant(issue()),
          other,
        ]);
        expect(results).toContain("committed");
        if (isolation === "REPEATABLE READ")
          expect(
            results.filter((value) => value === "stale-snapshot"),
          ).toHaveLength(1);
        else if (kind === "different-role")
          expect(results.filter((value) => value === "conflict")).toHaveLength(
            1,
          );
        else if (kind === "owner-loss")
          expect(
            results.every((value) => ["committed", "denied"].includes(value)),
          ).toBe(true);
        else expect(results).toEqual(["committed", "committed"]);
        if (kind === "duplicate")
          await database.sql(
            `BEGIN;${claims()}SELECT public.fn_budget_invitation_issue(${json(command)});COMMIT;`,
          );
        const state = JSON.parse(
          await database.sql(
            `SELECT jsonb_build_array((SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.issue'),(SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'),(SELECT count(*) FROM public.notifications));`,
          ),
        );
        expect([
          [1, 1, 0, 1],
          [1, 1, 0, 0],
          ...(["owner-loss", "block", "public-email", "auth-email"].includes(
            kind,
          )
            ? [[0, 0, 0, 0]]
            : []),
        ]).toContainEqual(state);
        if (kind === "block" && isolation === "READ COMMITTED")
          expect(
            (
              await database.sql(`SELECT count(*) FROM public.notifications`)
            ).trim(),
          ).toMatch(/^[01]$/);
        if (["public-email", "auth-email"].includes(kind))
          expect(
            JSON.parse(
              await database.sql(
                `SELECT COALESCE(jsonb_agg(recipient_id),'[]'::jsonb) FROM public.invitations;`,
              ),
            ),
          ).toSatisfy(
            (ids: unknown) =>
              Array.isArray(ids) &&
              ids.every((value) => value === null || value === id(7)),
          );
      } finally {
        await database.dispose();
      }
    });
  },
);

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "duplicate issuance versus existing intent under %s",
  (isolation) => {
    it.each(["role", "cancel"] as const)(
      "serializes %s without resetting historical state",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(
            fixture +
              seed +
              `INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at) VALUES('${id(500)}','named','${budget}','view','${id(1)}','${id(7)}','recipient@example.invalid',NULL);`,
          );
          const participant = (operation: string, actor = 1) => ({
            prepare: `CREATE FUNCTION pg_temp.update_intent() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.update_intent() TO authenticated;`,
            run: `${claims(actor)}SELECT pg_temp.update_intent()`,
          });
          const edit =
            kind === "role"
              ? `PERFORM public.fn_budget_invitation_role_set(${json({ command: "budget-invitation.role.set", requestId: id(2201), budgetId: budget, invitationId: id(500), expectedVersion: 1, role: "edit" })})`
              : `PERFORM public.fn_budget_invitation_cancel(${json({ command: "budget-invitation.cancel", requestId: id(2201), budgetId: budget, invitationId: id(500), expectedVersion: 1 })})`;
          const results = await synchronizedSql(database, isolation, [
            participant(
              `PERFORM public.fn_budget_invitation_issue(${json(command)})`,
            ),
            participant(edit, 4),
          ]);
          expect(results).toContain("committed");
          if (isolation === "REPEATABLE READ")
            expect(
              results.filter((value) => value === "stale-snapshot"),
            ).toHaveLength(1);
          else
            expect(
              results.every((value) =>
                [
                  "committed",
                  ...(kind === "role" ? ["conflict"] : []),
                ].includes(value),
              ),
            ).toBe(true);
          const state = JSON.parse(
            await database.sql(
              `SELECT jsonb_build_array((SELECT jsonb_build_array(budget_role,version,revoked_at IS NOT NULL) FROM public.invitations WHERE id='${id(500)}'),(SELECT count(*) FROM public.invitations WHERE revoked_at IS NULL),(SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'));`,
            ),
          );
          expect(
            kind === "role"
              ? [
                  [["edit", 2, false], 1, 0],
                  ...(isolation === "REPEATABLE READ"
                    ? [[["view", 1, false], 1, 0]]
                    : []),
                ]
              : [
                  [["view", 2, true], 0, 0],
                  [["view", 2, true], 1, 0],
                  ...(isolation === "REPEATABLE READ"
                    ? [[["view", 1, false], 1, 0]]
                    : []),
                ],
          ).toContainEqual(state);
        } finally {
          await database.dispose();
        }
      },
    );
  },
);
