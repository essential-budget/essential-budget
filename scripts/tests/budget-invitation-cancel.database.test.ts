import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetInvitationCancelReceiptSchema,
  matchesBudgetInvitationCancelReceipt,
} from "../../packages/core/src/budget-invitation-cancel.js";
import { pendingBudgetInvitationsResultSchema } from "../../packages/core/src/budget-invitations.js";
import { changeReadResultSchema } from "../../packages/core/src/change-cursor.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const command = {
  command: "budget-invitation.cancel",
  requestId: id(1800),
  budgetId: budget,
  invitationId: id(500),
  expectedVersion: 1,
};
const seed = `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';
  INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at,expires_at)
    VALUES('${id(500)}',repeat('a',64),'${budget}','owner','${id(1)}','${id(2)}','recipient@example.invalid',CURRENT_TIMESTAMP-interval '1 day',CURRENT_TIMESTAMP+interval '1 day'),
    ('${id(501)}',repeat('b',64),'${budget}','view','${id(4)}','${id(2)}','recipient@example.invalid',CURRENT_TIMESTAMP-interval '1 day',CURRENT_TIMESTAMP+interval '1 day');
  INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id)
    VALUES('${id(600)}','${id(2)}','budget-invite','${budget}','${id(500)}'),
    ('${id(601)}','${id(6)}','budget-invite','${budget}','${id(500)}'),
    ('${id(602)}','${id(2)}','budget-invite','${budget}','${id(501)}'),
    ('${id(603)}','${id(2)}','system','${budget}','${id(500)}');
  INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id)
    VALUES('${id(2)}','budget-invite','synthetic-invite','${id(600)}');
  INSERT INTO public.notification_deliveries(id,recipient_id,notification_id,channel,target_key)
    VALUES('${id(700)}','${id(2)}','${id(600)}','email','synthetic-target'),
    ('${id(701)}','${id(6)}','${id(601)}','email','synthetic-target');
  INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(40)}','${budget}','Synthetic checking','checking',1234);
  UPDATE public.user_settings SET last_selected_budget_id='${budget}' WHERE user_id='${id(2)}';
  INSERT INTO public.user_budget_sort(user_id,budget_id,sort_order) VALUES('${id(2)}','${budget}',1);`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit),
  (SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const save = (input: unknown = command, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_budget_invitation_cancel(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (
  input: unknown,
  message: string,
  code: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_budget_invitation_cancel(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected invitation cancellation refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("transactional pending invitation cancellation", () => {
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
    message = "EB_DENIED",
    code = "42501",
    actor = 1,
    setup = "",
  ) => {
    expect(
      await run(refuse(input, message, code), counts, actor, setup),
    ).toEqual([0, 0, 0, 0]);
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each([1, 4])(
    "allows current owner %i and commits an exact historical receipt",
    async (actor) => {
      const receipt = budgetInvitationCancelReceiptSchema.parse(
        await run(save(), saved(), actor),
      );
      expect(
        matchesBudgetInvitationCancelReceipt(command, receipt, id(actor)),
      ).toBe(true);
      expect(receipt).toMatchObject({
        command: command.command,
        requestId: command.requestId,
        budgetId: budget,
        invitationId: command.invitationId,
        actorId: id(actor),
      });
      expect(receipt.invitationVersion).toBe(2);
      expect(receipt.scopeRevision).toBe(1);
      expect(
        await run(
          `${save()}${save(command, "again")}`,
          `jsonb_build_array(${saved()}=${saved("again")},${counts},
      (SELECT revoked_at=(${saved()}->>'revokedAt')::timestamptz FROM public.invitations WHERE id='${id(500)}'))`,
          actor,
        ),
      ).toEqual([true, [1, 1, 2, 2], true]);
    },
  );
  it("preserves accepted access, financial state, grouping, selection and other invitations", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object(
      'grant',(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'),
      'budget',(SELECT jsonb_build_array(version,sharing_mode) FROM public.budgets WHERE id='${budget}'),
      'selection',(SELECT jsonb_build_array(last_selected_budget_id,version) FROM public.user_settings WHERE user_id='${id(2)}'),
      'sort',(SELECT count(*) FROM public.user_budget_sort),'balance',(SELECT balance FROM public.accounts WHERE id='${id(40)}'),
      'other',(SELECT jsonb_build_array(version,revoked_at) FROM public.invitations WHERE id='${id(501)}'),
      'audit',(SELECT jsonb_build_array(actor_id,subject_id,action,previous_role,next_role) FROM public.access_audit))`,
      ),
    ).toEqual({
      grant: ["edit", 1],
      budget: [1, "shared"],
      selection: [budget, 1],
      sort: 1,
      balance: 1234,
      other: [1, null],
      audit: [id(1), id(2), "revoke", null, null],
    });
  });
  it("closes only matching actionable notices and pending delivery without inventing a response", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array(
      (SELECT jsonb_agg(jsonb_build_array(id,actioned_at IS NOT NULL,read_at,response,version) ORDER BY id) FROM public.notifications),
      (SELECT jsonb_agg(jsonb_build_array(id,state,error_code) ORDER BY id) FROM public.notification_deliveries),
      (SELECT count(*) FROM public.notification_dedup))`,
      ),
    ).toEqual([
      [
        [id(600), true, null, null, 2],
        [id(601), false, null, null, 1],
        [id(602), false, null, null, 1],
        [id(603), false, null, null, 1],
      ],
      [
        [id(700), "skipped", "invitation_cancelled"],
        [id(701), "pending", null],
      ],
      1,
    ]);
  });
  it.each(["sent", "uncertain", "failed", "skipped"])(
    "preserves %s delivery history and actioned notices",
    async (state) => {
      expect(
        await run(
          save(),
          `jsonb_build_array((SELECT jsonb_build_array(version,response,read_at IS NOT NULL) FROM public.notifications WHERE id='${id(600)}'),
      (SELECT state FROM public.notification_deliveries WHERE id='${id(700)}'))`,
          1,
          `UPDATE public.notifications SET actioned_at=CURRENT_TIMESTAMP,read_at=CURRENT_TIMESTAMP,response='declined',version=4 WHERE id='${id(600)}';
       UPDATE public.notification_deliveries SET state='${state}',sent_at=${state === "sent" ? "CURRENT_TIMESTAMP" : "NULL"} WHERE id='${id(700)}';`,
        ),
      ).toEqual([[4, "declined", true], state]);
    },
  );
  it("allows expired pending cancellation and unbound email targets without guessing an identity", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array((SELECT revoked_at IS NOT NULL FROM public.invitations WHERE id='${id(500)}'),
      (SELECT subject_id FROM public.access_audit),(SELECT version FROM public.notifications WHERE id='${id(600)}'),
      (SELECT scope_id FROM public.scope_changes WHERE scope_kind='personal'))`,
        1,
        `UPDATE public.invitations SET expires_at=CURRENT_TIMESTAMP,recipient_id=NULL WHERE id='${id(500)}';`,
      ),
    ).toEqual([true, null, 1, id(1)]);
  });
  it("reconciles the recipient inbox and personal cursor without an accepted grant", async () => {
    const result = await run(
      `${save()}RESET ROLE;${claims(2)}SELECT set_config('synthetic.inbox',public.fn_pending_budget_invitations_read('{}')::text,true);`,
      saved("inbox"),
      1,
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
    );
    const inbox = pendingBudgetInvitationsResultSchema.parse(result);
    expect(inbox.scopeRevision).toBe(1);
    expect(inbox.invitations.map((row) => row.id)).toEqual([id(501)]);
  });
  it.each([2, 5, 6])(
    "denies nonowner %i, including instance administration",
    async (actor) => {
      await rejected(command, "EB_DENIED", "42501", actor);
    },
  );
  it("requires current instance membership independently of budget ownership", async () => {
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
  ])("rejects retired current identity %#", async (setup) => {
    await rejected(command, "EB_UNAUTHENTICATED", "42501", 1, setup);
  });
  it.each(["accepted_at", "declined_at", "revoked_at"])(
    "does not cancel a row completed through %s",
    async (column) => {
      await rejected(
        command,
        "EB_DENIED",
        "42501",
        1,
        `UPDATE public.invitations SET ${column}=CURRENT_TIMESTAMP WHERE id='${id(500)}';`,
      );
    },
  );
  it("hides missing, foreign-budget and instance invitations behind the same denial", async () => {
    await rejected({ ...command, invitationId: id(599) });
    await rejected({ ...command, budgetId: id(999) });
    await rejected(
      command,
      "EB_DENIED",
      "42501",
      1,
      `UPDATE public.invitations SET budget_id=NULL,budget_role=NULL WHERE id='${id(500)}';`,
    );
  });
  it("rejects stale versions and fresh retries of a canceled invitation", async () => {
    await rejected(
      { ...command, expectedVersion: 2 },
      "EB_VERSION_CONFLICT",
      "P0001",
    );
    expect(
      await run(
        `${save()}${refuse({ ...command, requestId: id(1801), expectedVersion: 2 }, "EB_DENIED", "42501")}`,
        counts,
      ),
    ).toEqual([1, 1, 2, 2]);
  });
  it.each([
    null,
    [],
    {},
    { ...command, command: "budget-member.remove" },
    { ...command, actorId: id(4) },
    { ...command, requestId: "invalid" },
    { ...command, budgetId: "invalid" },
    { ...command, invitationId: "invalid" },
    { ...command, expectedVersion: "1" },
    { ...command, expectedVersion: 0 },
    { ...command, expectedVersion: 1.5 },
    { ...command, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
  ])("rejects malformed or expanded input %#", async (input) => {
    await rejected(input, "EB_INVALID_INPUT", "22023");
  });
  it("binds request reuse to exact normalized input and preserves later invitation state", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...command, invitationId: id(501) }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}
      ${refuse({ ...command, expectedVersion: 2 }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}
      RESET ROLE;UPDATE public.invitations SET version=3 WHERE id='${id(500)}';${claims()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT version FROM public.invitations WHERE id='${id(500)}'),${counts})`,
      ),
    ).toEqual([true, 3, [1, 1, 2, 2]]);
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.again',public.fn_budget_invitation_cancel(${json(command)} || '{"expectedVersion":1.0}')::text,true);`,
        `${saved()}=${saved("again")}`,
      ),
    ).toBe(true);
  });
  it("denies exact replay after owner loss and after budget deletion", async () => {
    for (const change of [
      `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
      `DELETE FROM public.budgets WHERE id='${budget}';`,
    ])
      expect(
        await run(
          `${save()}RESET ROLE;${change}${claims()}${refuse(command, "EB_DENIED", "42501")}`,
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(1);
  });
  it("records cursor-only hints with no tokens, email, block status or financial records", async () => {
    const result = await run(
      `${save()}RESET ROLE;${claims(2)}SELECT set_config('synthetic.changes',public.fn_changes_read(${json({ scope: { kind: "personal", id: id(2) }, afterRevision: 0 })})::text,true);`,
      saved("changes"),
    );
    const changes = changeReadResultSchema.parse(result);
    if (changes.state !== "changes")
      throw new Error("Expected personal invalidation");
    expect(changes.changes).toEqual([
      {
        entityKind: "budget",
        entityId: budget,
        entityVersion: 1,
        operation: "invalidate",
        requestId: command.requestId,
        scopeRevision: 1,
      },
    ]);
  });
  it("rolls back cancellation, notices, audit, delivery and receipts after late overflow", async () => {
    for (const [setup, input, message] of [
      [
        `UPDATE public.invitations SET version=9007199254740991 WHERE id='${id(500)}';`,
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.notifications SET version=9007199254740991 WHERE id='${id(600)}';`,
        command,
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
        command,
        "EB_REVISION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(2)}';`,
        command,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const)
      expect(
        await run(
          refuse(input, message, "22003"),
          `jsonb_build_array((SELECT revoked_at FROM public.invitations WHERE id='${id(500)}'),
      (SELECT actioned_at FROM public.notifications WHERE id='${id(600)}'),(SELECT state FROM public.notification_deliveries WHERE id='${id(700)}'),${counts})`,
          1,
          setup,
        ),
      ).toEqual([null, null, "pending", [0, 0, 0, 0]]);
  });
  it("keeps the complete recovery schema valid without changing portable format", async () => {
    expect(
      await run(save(), `eb_private.fn_backup_snapshot_schema_valid()`),
    ).toBe(true);
  });
  it("cannot cancel another budget's invitation through an owned budget selector", async () => {
    await rejected(
      { ...command, budgetId: id(21) },
      "EB_DENIED",
      "42501",
      1,
      `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic separate','JPY');
       INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');`,
    );
  });
  it("preserves exact confirmation after the target account and its invitation disappear", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.users WHERE id='${id(2)}';${claims()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT count(*) FROM public.invitations WHERE id='${id(500)}'),(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([true, 0, 1]);
  });
  it("rejects request reuse from another command in the shared receipt ledger", async () => {
    expect(
      await run(
        `SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: command.requestId, budgetId: budget, userId: id(2), expectedVersion: 1, role: "edit" })});
         ${refuse(command, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
        `jsonb_build_array((SELECT revoked_at FROM public.invitations WHERE id='${id(500)}'),${counts})`,
      ),
    ).toEqual([null, [1, 0, 2, 2]]);
  });
  it("commits the maximum safe invitation version without rounding", async () => {
    const input = { ...command, expectedVersion: Number.MAX_SAFE_INTEGER - 1 };
    const receipt = budgetInvitationCancelReceiptSchema.parse(
      await run(
        save(input),
        saved(),
        1,
        `UPDATE public.invitations SET version=9007199254740990 WHERE id='${id(500)}';`,
      ),
    );
    expect(receipt.invitationVersion).toBe(Number.MAX_SAFE_INTEGER);
    expect(matchesBudgetInvitationCancelReceipt(input, receipt, id(1))).toBe(
      true,
    );
  });
  it("restricts execution to authenticated callers and keeps direct invitation/notice DML closed", async () => {
    for (const role of ["anon", "service_role"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_cancel(${json(command)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected execution grant';END $assert$;ROLLBACK;`,
      );
    for (const table of [
      "invitations",
      "notifications",
      "notification_deliveries",
    ])
      expect(
        await run(
          `DO $assert$ BEGIN BEGIN DELETE FROM public.${table};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct table DML';END $assert$;`,
          counts,
        ),
      ).toEqual([0, 0, 0, 0]);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_budget_invitation_cancel(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "invitation cancellation races under %s",
  (isolation) => {
    it.each(["duplicate", "new-request", "co-owner", "owner-loss"] as const)(
      "serializes %s with current authority",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(fixture + seed);
          const participant = (operation: string, actor = 1) => ({
            prepare: `CREATE FUNCTION pg_temp.cancel_invitation() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.cancel_invitation() TO authenticated;`,
            run: `${claims(actor)}SELECT pg_temp.cancel_invitation()`,
          });
          const cancel = (input: unknown = command) =>
            `PERFORM public.fn_budget_invitation_cancel(${json(input)})`;
          const other =
            kind === "owner-loss"
              ? participant(
                  `PERFORM public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(1801), budgetId: budget, userId: id(1), expectedVersion: 1, role: "edit" })})`,
                )
              : participant(
                  cancel(
                    kind === "duplicate"
                      ? command
                      : { ...command, requestId: id(1801) },
                  ),
                  kind === "co-owner" ? 4 : 1,
                );
          const results = await synchronizedSql(database, isolation, [
            participant(cancel()),
            other,
          ]);
          expect(results).toContain("committed");
          if (isolation === "REPEATABLE READ")
            expect(
              results.filter((value) => value === "stale-snapshot"),
            ).toHaveLength(1);
          else if (kind === "duplicate")
            expect(results).toEqual(["committed", "committed"]);
          else if (kind !== "owner-loss")
            expect(results.filter((value) => value === "denied")).toHaveLength(
              1,
            );
          else
            expect(
              results.every((value) => ["committed", "denied"].includes(value)),
            ).toBe(true);
          if (kind === "duplicate")
            await database.sql(
              `BEGIN;${claims()}SELECT public.fn_budget_invitation_cancel(${json(command)});COMMIT;`,
            );
          const state: unknown = JSON.parse(
            await database.sql(`SELECT jsonb_build_array(
        (SELECT revoked_at IS NOT NULL FROM public.invitations WHERE id='${id(500)}'),
        (SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.cancel'),
        (SELECT version FROM public.invitations WHERE id='${id(500)}'),
        (SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'));`),
          );
          expect([
            [true, 1, 2, ["edit", 1]],
            ...(kind === "owner-loss" ? [[false, 0, 1, ["edit", 1]]] : []),
          ]).toContainEqual(state);
        } finally {
          await database.dispose();
        }
      },
    );
  },
);
