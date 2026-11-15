import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetInvitationResponseReceiptSchema,
  matchesBudgetInvitationResponseReceipt,
} from "../../packages/core/src/budget-invitation-response.js";
import { pendingBudgetInvitationsResultSchema } from "../../packages/core/src/budget-invitations.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const command = {
  command: "budget-invitation.respond",
  requestId: id(2700),
  budgetId: budget,
  invitationId: id(500),
  expectedVersion: 1,
  expectedRole: "view",
  action: "accept",
  blockInviter: false,
};
const decline = { ...command, action: "decline" };
const blocked = { ...decline, blockInviter: true };
const seed = `INSERT INTO auth.users(id,email) VALUES('${id(7)}','recipient@example.invalid');
  INSERT INTO auth.sessions(id,user_id) VALUES('${id(107)}','${id(7)}');
  INSERT INTO public.instance_members(user_id,role) VALUES('${id(7)}','member');
  INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at)
    VALUES('${id(500)}','named','${budget}','view','${id(1)}','${id(7)}','recipient@example.invalid',CURRENT_TIMESTAMP-interval '1 day');
  INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id)
    VALUES('${id(600)}','${id(7)}','budget-invite','${budget}','${id(500)}');
  INSERT INTO public.notification_deliveries(recipient_id,notification_id,channel,target_key)
    VALUES('${id(7)}','${id(600)}','email','synthetic');`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.mutation_receipts),
  (SELECT count(*) FROM public.invitation_blocks),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const save = (input: unknown = command, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_budget_invitation_respond(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (input: unknown, message = "EB_INVALID_INPUT", code = "22023") =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_respond(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected response refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("atomic recipient response", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query = saved(),
    actor = 7,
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
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each(["view", "edit", "owner"])(
    "accepts the consented %s offer once without changing independent grants",
    async (role) => {
      const input = { ...command, expectedRole: role };
      const setup = `UPDATE public.invitations SET budget_role='${role}';`;
      const receipt = budgetInvitationResponseReceiptSchema.parse(
        await run(save(input), saved(), 7, setup),
      );
      expect(
        matchesBudgetInvitationResponseReceipt(input, receipt, id(7)),
      ).toBe(true);
      expect(receipt).toMatchObject({
        role,
        memberVersion: 1,
        invitationVersion: 2,
        scopeRevision: 1,
      });
      expect(
        await run(
          `${save(input)}${save(input, "again")}`,
          `jsonb_build_array(${saved()}=${saved("again")},${counts},
      (SELECT jsonb_build_array(accepted_by,accepted_at IS NOT NULL,declined_at,revoked_at,version,budget_role) FROM public.invitations),
      (SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access),
      (SELECT jsonb_build_array(version,sharing_mode) FROM public.budgets),
      (SELECT jsonb_build_array(scope_kind,scope_id,committed_revision) FROM public.mutation_receipts),
      (SELECT jsonb_build_array(actor_id,subject_id,action,previous_role,next_role) FROM public.access_audit))`,
          7,
          setup,
        ),
      ).toEqual([
        true,
        [1, 1, 0, 2, 2],
        [id(7), true, null, null, 2, role],
        [
          [id(1), "owner", 1],
          [id(2), "edit", 1],
          [id(4), "owner", 1],
          [id(6), "view", 1],
          [id(7), role, 1],
        ],
        [1, "personal"],
        ["personal", id(7), 1],
        [id(7), id(7), "accept", null, role],
      ]);
    },
  );
  it.each([false, true])(
    "declines with blocking %s and the same owner-visible outcome",
    async (blockInviter) => {
      const input = { ...decline, blockInviter };
      const receipt = budgetInvitationResponseReceiptSchema.parse(
        await run(save(input)),
      );
      expect(
        matchesBudgetInvitationResponseReceipt(input, receipt, id(7)),
      ).toBe(true);
      expect(receipt).toMatchObject({
        memberVersion: null,
        scopeRevision: blockInviter ? 2 : 1,
      });
      expect(
        await run(
          `${save(input)}${save(input, "again")}`,
          `jsonb_build_array(${saved()}=${saved("again")},${counts},
      (SELECT jsonb_build_array(accepted_by,accepted_at,declined_at IS NOT NULL,revoked_at,version) FROM public.invitations),
      (SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'),
      (SELECT jsonb_build_array(actor_id,subject_id,action,previous_role,next_role) FROM public.access_audit),
      (SELECT jsonb_build_array(entity_kind,entity_id,entity_version,operation,revision) FROM public.scope_changes WHERE scope_kind='budget'),
      (SELECT jsonb_build_array(response,read_at=actioned_at,version) FROM public.notifications),
      (SELECT jsonb_build_array(state,error_code) FROM public.notification_deliveries))`,
        ),
      ).toEqual([
        true,
        [
          1,
          1,
          blockInviter ? 1 : 0,
          blockInviter ? 3 : 2,
          blockInviter ? 3 : 2,
        ],
        [null, null, true, null, 2],
        0,
        [id(7), id(7), "decline", "view", null],
        ["budget", budget, 1, "upsert", 1],
        [blockInviter ? "declined_blocked" : "declined", true, 2],
        ["skipped", "invitation_responded"],
      ]);
    },
  );
  it.each([command, decline, blocked])(
    "removes responded intent from the personal pending read %#",
    async (input) => {
      const result = await run(
        `${save(input)}SELECT set_config('synthetic.pending',public.fn_pending_budget_invitations_read('{}')::text,true);`,
        `current_setting('synthetic.pending')::jsonb`,
      );
      expect(
        pendingBudgetInvitationsResultSchema.parse(result).invitations,
      ).toEqual([]);
    },
  );
  it("preserves an earlier read time and already actioned history", async () => {
    expect(
      await run(
        save(),
        `(SELECT jsonb_agg(jsonb_build_array(id,response,version,read_at<actioned_at) ORDER BY id) FROM public.notifications)`,
        7,
        `UPDATE public.notifications SET read_at=CURRENT_TIMESTAMP-interval '1 day';
      INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id,read_at,actioned_at,response,version)
      VALUES('${id(601)}','${id(7)}','budget-invite','${budget}','${id(500)}',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP-interval '1 day','declined',9);`,
      ),
    ).toEqual([
      [id(600), "accepted", 2, true],
      [id(601), "declined", 9, true],
    ]);
  });
  it("matches every notice selector and leaves nonpending delivery history intact", async () => {
    const setup = `INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id) VALUES
      ('${id(601)}','${id(7)}','budget-invite','${id(21)}','${id(500)}'),
      ('${id(602)}','${id(7)}','instance-invite','${budget}','${id(500)}'),
      ('${id(603)}','${id(2)}','budget-invite','${budget}','${id(500)}'),
      ('${id(604)}','${id(7)}','budget-invite','${budget}',NULL);
      INSERT INTO public.notification_deliveries(recipient_id,notification_id,channel,target_key,state,sent_at)
      VALUES('${id(7)}','${id(600)}','email','sent','sent',CURRENT_TIMESTAMP),
      ('${id(7)}','${id(600)}','email','uncertain','uncertain',NULL),
      ('${id(7)}','${id(601)}','email','wrong-budget','pending',NULL);`;
    expect(
      await run(
        save(blocked),
        `jsonb_build_array((SELECT count(*) FROM public.notifications WHERE actioned_at IS NOT NULL),
      (SELECT jsonb_agg(jsonb_build_array(target_key,state) ORDER BY target_key) FROM public.notification_deliveries))`,
        7,
        setup,
      ),
    ).toEqual([
      1,
      [
        ["sent", "sent"],
        ["synthetic", "skipped"],
        ["uncertain", "uncertain"],
        ["wrong-budget", "pending"],
      ],
    ]);
  });
  it("blocks the original issuer, suppresses other pending offers and retains an existing block", async () => {
    const setup = `INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,declined_at)
      VALUES('${id(501)}','named','${budget}','edit','${id(1)}','${id(7)}','prior@example.invalid',CURRENT_TIMESTAMP);
      INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id) VALUES('${id(601)}','${id(7)}','budget-invite','${budget}','${id(501)}');
      INSERT INTO public.notification_deliveries(recipient_id,notification_id,channel,target_key) VALUES('${id(7)}','${id(601)}','email','other');`;
    expect(
      await run(
        save(blocked),
        `jsonb_build_array((SELECT jsonb_build_array(owner_user_id,blocked_user_id,reason,version) FROM public.invitation_blocks),
      (SELECT jsonb_build_array(state,error_code) FROM public.notification_deliveries WHERE target_key='other'),
      (SELECT actioned_at FROM public.notifications WHERE id='${id(601)}'))`,
        7,
        setup,
      ),
    ).toEqual([
      [id(7), id(1), "declined-invitation", 1],
      ["skipped", "invitation_blocked"],
      null,
    ]);
    expect(
      await run(
        save(blocked),
        `jsonb_build_array((SELECT jsonb_build_array(id,reason,version) FROM public.invitation_blocks),${saved()}->'scopeRevision')`,
        7,
        `INSERT INTO public.invitation_blocks(id,owner_user_id,blocked_user_id,reason,version) VALUES('${id(800)}','${id(7)}','${id(1)}','manual',9);`,
      ),
    ).toEqual([[id(800), "manual", 9], 1]);
  });
  it.each([decline, blocked])(
    "decline preserves an independent accepted grant %#",
    async (input) => {
      expect(
        await run(
          save(input),
          `(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE user_id='${id(7)}')`,
          7,
          `INSERT INTO public.budget_access(budget_id,user_id,role,version) VALUES('${budget}','${id(7)}','owner',9);`,
        ),
      ).toEqual(["owner", 9]);
    },
  );
  it.each([
    null,
    [],
    {},
    { ...command, command: "budget-member.remove" },
    { ...command, requestId: "invalid" },
    { ...command, budgetId: null },
    { ...command, invitationId: "invalid" },
    { ...command, expectedVersion: 0 },
    { ...command, expectedVersion: 1.5 },
    { ...command, expectedVersion: "1" },
    { ...command, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...command, expectedRole: null },
    { ...command, expectedRole: "administrator" },
    { ...command, action: "reject" },
    { ...command, blockInviter: true },
    { ...command, blockInviter: null },
    { ...command, blockInviter: "false" },
    { ...command, actorId: id(7) },
    { ...command, notificationId: id(600) },
    { ...command, blockedUserId: id(2) },
  ])("rejects malformed and forged intent atomically %#", async (input) => {
    expect(await run(refuse(input), counts)).toEqual([0, 0, 0, 0, 0]);
  });
  it.each([
    [1, "EB_DENIED"],
    [2, "EB_DENIED"],
    [3, "EB_MEMBERSHIP_REQUIRED"],
    [5, "EB_DENIED"],
  ] as const)(
    "refuses actor %i without explicit recipient authority",
    async (actor, message) => {
      expect(
        await run(refuse(command, message, "42501"), counts, actor),
      ).toEqual([0, 0, 0, 0, 0]);
    },
  );
  it.each([
    "UPDATE public.invitations SET recipient_id=NULL;",
    `UPDATE public.invitations SET recipient_id='${id(2)}';`,
    "UPDATE public.invitations SET declined_at=CURRENT_TIMESTAMP;",
    "UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP;",
    `UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP,accepted_by='${id(7)}';`,
    "UPDATE public.invitations SET expires_at=CURRENT_TIMESTAMP-interval '1 hour';",
    "DELETE FROM public.invitations;",
    `DELETE FROM public.budgets WHERE id='${budget}';`,
  ])("refuses ineligible intent %#", async (setup) => {
    expect(
      await run(refuse(command, "EB_DENIED", "42501"), counts, 7, setup),
    ).toEqual([0, 0, 0, 0, 0]);
  });
  it.each([{ budgetId: id(21) }, { invitationId: id(501) }])(
    "refuses a foreign resource selector %#",
    async (patch) => {
      expect(
        await run(
          refuse({ ...command, ...patch }, "EB_DENIED", "42501"),
          counts,
        ),
      ).toEqual([0, 0, 0, 0, 0]);
    },
  );
  it.each([{ expectedVersion: 2 }, { expectedRole: "owner" }])(
    "requires current version and role consent %#",
    async (patch) => {
      expect(
        await run(
          refuse({ ...command, ...patch }, "EB_VERSION_CONFLICT", "P0001"),
          counts,
        ),
      ).toEqual([0, 0, 0, 0, 0]);
    },
  );
  it.each(["view", "edit", "owner"])(
    "refuses to overwrite existing %s membership",
    async (role) => {
      expect(
        await run(
          refuse(command),
          `jsonb_build_array(${counts},(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE user_id='${id(7)}'))`,
          7,
          `INSERT INTO public.budget_access(budget_id,user_id,role,version) VALUES('${budget}','${id(7)}','${role}',9);`,
        ),
      ).toEqual([
        [0, 0, 0, 0, 0],
        [role, 9],
      ]);
    },
  );
  it.each([
    ["DELETE FROM auth.sessions WHERE user_id", "EB_UNAUTHENTICATED"],
    [
      "DELETE FROM public.instance_members WHERE user_id",
      "EB_MEMBERSHIP_REQUIRED",
    ],
  ])(
    "requires current session and membership before replay: %s",
    async (change, message) => {
      expect(
        await run(
          `${save()}RESET ROLE;${change}='${id(7)}';${claims(7)}${refuse(command, message, "42501")}`,
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(1);
    },
  );
  it("rejects a disabled actor and expired session", async () => {
    for (const setup of [
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(7)}';`,
      `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-interval '1 hour' WHERE user_id='${id(7)}';`,
    ]) {
      expect(
        await run(
          refuse(command, "EB_UNAUTHENTICATED", "42501"),
          counts,
          7,
          setup,
        ),
      ).toEqual([0, 0, 0, 0, 0]);
    }
  });
  it.each([
    { action: "decline" },
    { expectedRole: "owner" },
    { expectedVersion: 2 },
    { invitationId: id(501) },
    { budgetId: id(21) },
  ])("rejects changed intent under a used request ID %#", async (patch) => {
    expect(
      await run(
        `${save()}${refuse({ ...command, ...patch }, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });
  it("binds blocking intent even when a historical block no longer exists", async () => {
    expect(
      await run(
        `${save(blocked)}RESET ROLE;DELETE FROM public.invitation_blocks;${claims(7)}${refuse(decline, "EB_DUPLICATE_REQUEST_MISMATCH")}${save(blocked, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT count(*) FROM public.invitation_blocks),(SELECT response FROM public.notifications))`,
      ),
    ).toEqual([true, 0, "declined_blocked"]);
  });
  it.each([
    `UPDATE public.budget_access SET role='edit',version=version+1 WHERE user_id='${id(7)}';`,
    `DELETE FROM public.budget_access WHERE user_id='${id(7)}';`,
    "DELETE FROM public.invitations;",
    `DELETE FROM public.budgets WHERE id='${budget}';`,
  ])(
    "replays historical acceptance after later change without restoring it %#",
    async (change) => {
      expect(
        await run(
          `${save()}RESET ROLE;${change}SELECT set_config('synthetic.before',(SELECT jsonb_agg(to_jsonb(a) ORDER BY user_id)::text FROM public.budget_access a),true);${claims(7)}${save(command, "again")}`,
          `jsonb_build_array(${saved()}=${saved("again")},COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY user_id) FROM public.budget_access a),'null'::jsonb)=COALESCE(NULLIF(current_setting('synthetic.before'),'')::jsonb,'null'::jsonb),(SELECT count(*) FROM public.mutation_receipts))`,
        ),
      ).toEqual([true, true, 1]);
    },
  );
  it("keeps linked identity authoritative after email and issuer authority change", async () => {
    expect(
      await run(
        save(),
        `(SELECT accepted_by FROM public.invitations)`,
        7,
        `UPDATE auth.users SET email='changed@example.invalid' WHERE id='${id(7)}';UPDATE public.budget_access SET role='edit' WHERE user_id='${id(1)}';`,
      ),
    ).toBe(id(7));
  });
  it.each([
    "invitation",
    "notification",
    "budget",
    "personal",
    "after-block",
  ] as const)("rolls back all effects at %s overflow", async (kind) => {
    const setup =
      kind === "invitation"
        ? "UPDATE public.invitations SET version=9007199254740991;"
        : kind === "notification"
          ? "UPDATE public.notifications SET version=9007199254740991;"
          : `UPDATE public.scope_revisions SET revision=${kind === "after-block" ? "9007199254740990" : "9007199254740991"} WHERE kind='${kind === "budget" ? "budget" : "personal"}' AND id='${kind === "budget" ? budget : id(7)}';`;
    const input = {
      ...blocked,
      expectedVersion: kind === "invitation" ? Number.MAX_SAFE_INTEGER : 1,
    };
    const versionOverflow = kind === "invitation" || kind === "notification";
    expect(
      await run(
        refuse(
          input,
          versionOverflow ? "EB_VERSION_OVERFLOW" : "EB_REVISION_OVERFLOW",
          "22003",
        ),
        `jsonb_build_array(${counts},(SELECT declined_at FROM public.invitations),(SELECT response FROM public.notifications),(SELECT state FROM public.notification_deliveries))`,
        7,
        setup,
      ),
    ).toEqual([[0, 0, 0, 0, 0], null, null, "pending"]);
  });
  it.each(["budget", "personal"])(
    "rolls back a new accepted grant at %s overflow",
    async (scope) => {
      expect(
        await run(
          refuse(command, "EB_REVISION_OVERFLOW", "22003"),
          `jsonb_build_array(${counts},(SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'),
      (SELECT accepted_at FROM public.invitations),(SELECT response FROM public.notifications),
      (SELECT state FROM public.notification_deliveries))`,
          7,
          `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='${scope}' AND id='${scope === "budget" ? budget : id(7)}';`,
        ),
      ).toEqual([[0, 0, 0, 0, 0], 0, null, null, "pending"]);
    },
  );
  it("refuses self-blocking without changing legacy self-addressed intent", async () => {
    expect(
      await run(
        refuse(blocked),
        counts,
        7,
        `UPDATE public.invitations SET created_by='${id(7)}';`,
      ),
    ).toEqual([0, 0, 0, 0, 0]);
  });
  it("accepts only the explicitly bound identity on a live single-use link", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...command, requestId: id(2701) }, "EB_DENIED", "42501")}`,
        `(SELECT jsonb_build_array(invitation_kind,token_digest,accepted_by,version) FROM public.invitations)`,
        7,
        `UPDATE public.invitations SET invitation_kind='join-link',token_digest=repeat('a',64),expires_at=CURRENT_TIMESTAMP+interval '1 hour';`,
      ),
    ).toEqual(["join-link", "a".repeat(64), id(7), 2]);
  });

  it("refuses direct DML and helper execution and hardens the public routine", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM eb_private.fn_add_invitation_block('${id(7)}','${id(1)}',NULL,CURRENT_TIMESTAMP);EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected helper grant';END $assert$;ROLLBACK;`,
      );
      if (role !== "authenticated")
        await sql(
          `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_respond(${json(command)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected command grant';END $assert$;ROLLBACK;`,
        );
    }
    for (const statement of [
      "UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP",
      `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(7)}','owner')`,
      "DELETE FROM public.invitation_blocks",
      "UPDATE public.notifications SET response='accepted',actioned_at=CURRENT_TIMESTAMP",
    ])
      expect(
        await run(
          `DO $assert$ BEGIN BEGIN ${statement};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected direct DML';END $assert$;`,
          counts,
        ),
      ).toEqual([0, 0, 0, 0, 0]);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_budget_invitation_respond(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "recipient response races under %s",
  (isolation) => {
    it.each([
      "duplicate",
      "second-accept",
      "decline",
      "role",
      "cancel",
      "block",
      "session",
      "membership",
      "account",
      "expiry",
    ] as const)("serializes %s", async (kind) => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        await database.sql(fixture + seed);
        const participant = (operation: string, actor: number | null = 7) => ({
          prepare: `CREATE FUNCTION pg_temp.respond() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN insufficient_privilege THEN IF SQLERRM=ANY(ARRAY['EB_DENIED','EB_UNAUTHENTICATED','EB_MEMBERSHIP_REQUIRED']) THEN RETURN 'denied';END IF;RAISE;
          WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
          END $test$;GRANT EXECUTE ON FUNCTION pg_temp.respond() TO authenticated;`,
          run: `${actor === null ? "" : claims(actor)}SELECT pg_temp.respond()`,
        });
        const response = (input: unknown) =>
          `PERFORM public.fn_budget_invitation_respond(${json(input)})`;
        const first = kind === "block" ? blocked : command;
        const management = {
          requestId: id(2701),
          budgetId: budget,
          invitationId: id(500),
          expectedVersion: 1,
        };
        let competing;
        switch (kind) {
          case "role":
            competing = participant(
              `PERFORM public.fn_budget_invitation_role_set(${json({ ...management, command: "budget-invitation.role.set", role: "owner" })})`,
              4,
            );
            break;
          case "cancel":
            competing = participant(
              `PERFORM public.fn_budget_invitation_cancel(${json({ ...management, command: "budget-invitation.cancel" })})`,
              4,
            );
            break;
          case "block":
            competing = participant(
              `PERFORM public.fn_invitation_block_mutate(${json({ command: "invitation-block.add", requestId: id(2701), blockedUserId: id(1), reason: "manual" })})`,
            );
            break;
          case "session":
            competing = participant(
              `DELETE FROM auth.sessions WHERE user_id='${id(7)}'`,
              null,
            );
            break;
          case "membership":
            competing = participant(
              `DELETE FROM public.instance_members WHERE user_id='${id(7)}'`,
              null,
            );
            break;
          case "account":
            competing = participant(
              `DELETE FROM auth.users WHERE id='${id(7)}'`,
              null,
            );
            break;
          case "expiry":
            competing = participant(
              `PERFORM eb_private.fn_lock_identity();UPDATE public.invitations SET expires_at=CURRENT_TIMESTAMP-interval '1 hour' WHERE accepted_at IS NULL`,
              null,
            );
            break;
          default:
            competing = participant(
              response(
                kind === "duplicate"
                  ? command
                  : {
                      ...command,
                      requestId: id(2701),
                      action: kind === "decline" ? "decline" : "accept",
                    },
              ),
            );
        }
        const results = await synchronizedSql(database, isolation, [
          participant(response(first)),
          competing,
        ]);
        expect(results).toContain("committed");
        if (isolation === "REPEATABLE READ")
          expect(results.filter((v) => v === "stale-snapshot")).toHaveLength(1);
        else if (kind === "duplicate" || kind === "block")
          expect(results).toEqual(["committed", "committed"]);
        else if (kind === "second-accept" || kind === "decline")
          expect(results.filter((v) => v === "denied")).toHaveLength(1);
        else if (kind === "role")
          expect(results.some((v) => v === "denied" || v === "conflict")).toBe(
            true,
          );
        else if (kind === "cancel")
          expect(results.some((v) => v === "denied" || v === "conflict")).toBe(
            true,
          );
        else
          expect(
            results.every((v) => v === "committed" || v === "denied"),
          ).toBe(true);
        if (kind === "duplicate")
          await database.sql(
            `BEGIN;${claims(7)}SELECT public.fn_budget_invitation_respond(${json(command)});COMMIT;`,
          );
        const state = JSON.parse(
          await database.sql(`SELECT jsonb_build_array(
        (SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'),
        (SELECT count(*) FROM public.invitations WHERE accepted_at IS NOT NULL),
        (SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.respond'),
        (SELECT count(*) FROM public.access_audit WHERE action='accept'),
        (SELECT count(*) FROM public.access_audit WHERE action='decline'));`),
        );
        if (kind === "account") {
          const accepted = results[0] === "committed";
          const deleted = results[1] === "committed";
          expect(state).toEqual(
            accepted
              ? [deleted ? 0 : 1, deleted ? 0 : 1, 1, 1, 0]
              : [0, 0, 0, 0, 0],
          );
        } else if (kind === "block") {
          expect([
            [0, 0, 1, 0, 1],
            [0, 0, 0, 0, 0],
          ]).toContainEqual(state);
        } else {
          expect([
            [1, 1, 1, 1, 0],
            [0, 0, 1, 0, 1],
            [0, 0, 0, 0, 0],
          ]).toContainEqual(state);
        }
        if (kind === "duplicate" || kind === "second-accept")
          expect(state).toEqual([1, 1, 1, 1, 0]);
        if (kind === "block" && isolation === "READ COMMITTED")
          expect(state).toEqual([0, 0, 1, 0, 1]);
      } finally {
        await database.dispose();
      }
    });
  },
);
