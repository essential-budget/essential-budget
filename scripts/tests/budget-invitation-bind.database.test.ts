import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetInvitationBindReceiptSchema,
  matchesBudgetInvitationBindReceipt,
} from "../../packages/core/src/budget-invitation-bind.js";
import { pendingBudgetInvitationsResultSchema } from "../../packages/core/src/budget-invitations.js";
import { requireNotificationNotice } from "../../packages/core/src/notification-notice.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const command = {
  command: "budget-invitation.bind",
  requestId: id(2500),
  budgetId: budget,
  invitationId: id(500),
  expectedVersion: 1,
};
const seed = `INSERT INTO auth.users(id,email) VALUES('${id(7)}','recipient@example.invalid'),('${id(8)}',NULL);
  INSERT INTO auth.sessions(id,user_id) VALUES('${id(107)}','${id(7)}'),('${id(108)}','${id(8)}');
  INSERT INTO public.instance_members(user_id,role) VALUES('${id(7)}','member');
  UPDATE auth.users SET email='owner@example.invalid' WHERE id='${id(1)}';
  INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_email,created_at)
    VALUES('${id(500)}','named','${budget}','view','${id(1)}','recipient@example.invalid',CURRENT_TIMESTAMP-interval '1 day');`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.mutation_receipts),
  (SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.notification_dedup),
  (SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const save = (input: unknown = command, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_budget_invitation_bind(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (input: unknown, message: string, code: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_bind(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected invitation binding refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("explicit transactional named recipient binding", () => {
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
  ) => {
    expect(
      await run(refuse(input, message, code), counts, actor, setup),
    ).toEqual([0, 0, 0, 0, 0, 0]);
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each([1, 4])(
    "allows current owner %i with exact replay and original issuer",
    async (actor) => {
      const receipt = budgetInvitationBindReceiptSchema.parse(
        await run(save(), saved(), actor),
      );
      expect(
        matchesBudgetInvitationBindReceipt(command, receipt, id(actor)),
      ).toBe(true);
      expect(receipt).toMatchObject({
        recipientId: id(7),
        invitationVersion: 2,
        scopeRevision: 1,
      });
      expect(
        await run(
          `${save()}${save(command, "again")}`,
          `jsonb_build_array(${saved()}=${saved("again")},${counts},
      (SELECT jsonb_build_array(recipient_id,recipient_email,budget_role,created_by,version,token_digest,expires_at,accepted_at,declined_at,revoked_at,created_at<CURRENT_TIMESTAMP) FROM public.invitations))`,
          actor,
        ),
      ).toEqual([
        true,
        [1, 1, 1, 1, 2, 2],
        [
          id(7),
          "recipient@example.invalid",
          "view",
          id(1),
          2,
          null,
          null,
          null,
          null,
          null,
          true,
        ],
      ]);
    },
  );
  it("does not bind when an account appears until the owner acts explicitly", async () => {
    expect(
      await run(
        `RESET ROLE;UPDATE auth.users SET email=NULL WHERE id='${id(7)}';UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(8)}';`,
        `(SELECT jsonb_build_array(recipient_id,version) FROM public.invitations)`,
      ),
    ).toEqual([null, 1]);
    expect(
      await run(
        save(),
        `(SELECT recipient_id FROM public.invitations)`,
        1,
        `UPDATE auth.users SET email=NULL WHERE id='${id(7)}';UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(8)}';`,
      ),
    ).toBe(id(8));
  });
  it.each(["view", "edit", "owner"])(
    "preserves %s intent and independent accepted grants",
    async (role) => {
      expect(
        await run(
          save(),
          `jsonb_build_array((SELECT budget_role FROM public.invitations),
      (SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access),
      (SELECT jsonb_build_array(version,sharing_mode) FROM public.budgets WHERE id='${budget}'),
      (SELECT jsonb_build_array(actor_id,subject_id,action,previous_role,next_role) FROM public.access_audit))`,
          4,
          `UPDATE public.invitations SET budget_role='${role}';`,
        ),
      ).toEqual([
        role,
        [
          [id(1), "owner", 1],
          [id(2), "edit", 1],
          [id(4), "owner", 1],
          [id(6), "view", 1],
        ],
        [1, "personal"],
        [id(4), id(7), "invite", role, role],
      ]);
    },
  );
  it("creates a canonical recipient-only notice and exposes the bound pending invitation", async () => {
    const result = await run(
      `${save()}RESET ROLE;${claims(7)}SELECT set_config('synthetic.pending',public.fn_pending_budget_invitations_read('{}')::text,true);`,
      `jsonb_build_array(current_setting('synthetic.pending')::jsonb,(SELECT parameters FROM public.notifications),
      (SELECT jsonb_build_array(scope_kind,scope_id) FROM public.scope_changes WHERE scope_kind='personal'),
      (SELECT count(*) FROM public.notification_deliveries))`,
    );
    const [pending, notice, scope, deliveries] = result as [
      unknown,
      unknown,
      unknown,
      unknown,
    ];
    expect(pendingBudgetInvitationsResultSchema.parse(pending)).toMatchObject({
      actorId: id(7),
      invitations: [{ id: id(500), role: "view", version: 2 }],
    });
    expect(requireNotificationNotice("budget-invite", notice)).toMatchObject({
      kind: "budget-invite",
      parameters: {
        permission: "view",
        actor: { id: id(1), label: "owner@example.invalid" },
      },
    });
    expect(scope).toEqual(["personal", id(7)]);
    expect(deliveries).toBe(0);
  });
  it.each([1, 4])(
    "keeps blocking owner %i private and preserves inbox eligibility",
    async (blocked) => {
      const receipt = budgetInvitationBindReceiptSchema.parse(
        await run(
          save(),
          saved(),
          4,
          `INSERT INTO public.invitation_blocks(owner_user_id,blocked_user_id) VALUES('${id(7)}','${id(blocked)}');`,
        ),
      );
      expect(matchesBudgetInvitationBindReceipt(command, receipt, id(4))).toBe(
        true,
      );
      expect(
        await run(
          save(),
          counts,
          4,
          `INSERT INTO public.invitation_blocks(owner_user_id,blocked_user_id) VALUES('${id(7)}','${id(blocked)}');`,
        ),
      ).toEqual([1, 1, 0, 0, 2, 2]);
    },
  );
  it.each(["unactioned", "deduplicated"])(
    "retains %s notification history",
    async (kind) => {
      const setup =
        kind === "unactioned"
          ? `INSERT INTO public.notifications(recipient_id,kind,budget_id,invitation_id) VALUES('${id(7)}','budget-invite','${budget}','${id(500)}');`
          : `INSERT INTO public.notification_dedup(recipient_id,kind,key) VALUES('${id(7)}','budget-invite','budget-invite:${id(500)}');`;
      expect(await run(save(), counts, 1, setup)).toEqual([
        1,
        1,
        kind === "unactioned" ? 1 : 0,
        kind === "deduplicated" ? 1 : 0,
        2,
        2,
      ]);
    },
  );
  it("does not provision membership, Auth or accepted access for an existing nonmember", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array((SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.instance_members WHERE user_id='${id(7)}'),(SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'))`,
        1,
        `DELETE FROM public.instance_members WHERE user_id='${id(7)}';`,
      ),
    ).toEqual([8, 0, 0]);
    expect(
      await run(
        `${save()}RESET ROLE;${claims(7)}DO $assert$ BEGIN BEGIN PERFORM public.fn_pending_budget_invitations_read('{}');EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='EB_MEMBERSHIP_REQUIRED' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected separate membership gate';END $assert$;`,
        `(SELECT recipient_id FROM public.invitations)`,
        1,
        `DELETE FROM public.instance_members WHERE user_id='${id(7)}';`,
      ),
    ).toBe(id(7));
  });
  it("retains disabled identity without granting access or an authenticated session", async () => {
    expect(
      await run(
        save(),
        `(SELECT jsonb_build_array(recipient_id,version) FROM public.invitations)`,
        1,
        `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(7)}';`,
      ),
    ).toEqual([id(7), 2]);
  });
  it.each([
    `DELETE FROM auth.users WHERE id='${id(7)}';`,
    `UPDATE auth.users SET email='changed@example.invalid' WHERE id='${id(7)}';`,
    `UPDATE public.users SET email='recipient@example.invalid' WHERE id='${id(8)}';`,
    `UPDATE public.invitations SET recipient_email='owner@example.invalid';`,
    `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(7)}','view');`,
  ])(
    "refuses missing, ambiguous, self or accepted identity %#",
    async (setup) => {
      await rejected(command, "EB_INVALID_INPUT", "22023", 1, setup);
    },
  );
  it("refuses an overlapping bound named identity without replacing either invitation", async () => {
    await rejected(
      command,
      "EB_VERSION_CONFLICT",
      "P0001",
      1,
      `INSERT INTO public.invitations(invitation_kind,budget_id,budget_role,created_by,recipient_email,recipient_id) VALUES('named','${budget}','edit','${id(4)}','previous@example.invalid','${id(7)}');`,
    );
  });
  it.each(["accepted_at", "declined_at", "revoked_at"])(
    "refuses terminal %s",
    async (column) => {
      await rejected(
        command,
        "EB_DENIED",
        "42501",
        1,
        `UPDATE public.invitations SET ${column}=CURRENT_TIMESTAMP;`,
      );
    },
  );
  it.each([
    `UPDATE public.invitations SET recipient_id='${id(7)}';`,
    `UPDATE public.invitations SET invitation_kind='join-link',token_digest=repeat('a',64),expires_at=CURRENT_TIMESTAMP+interval '1 day';`,
    `UPDATE public.invitations SET expires_at=CURRENT_TIMESTAMP-interval '1 second';`,
    `DELETE FROM public.invitations;`,
  ])("refuses bound, copied, expired or missing intent %#", async (setup) => {
    await rejected(command, "EB_DENIED", "42501", 1, setup);
  });
  it("refuses stale versions and exact safe-integer overflow", async () => {
    await rejected(
      { ...command, expectedVersion: 2 },
      "EB_VERSION_CONFLICT",
      "P0001",
    );
    await rejected(
      { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
      "EB_VERSION_OVERFLOW",
      "22003",
      1,
      "UPDATE public.invitations SET version=9007199254740991;",
    );
  });
  it.each([2, 5, 6, 7])(
    "denies nonowner %i including instance administration and recipient",
    async (actor) => {
      await rejected(command, "EB_DENIED", "42501", actor);
    },
  );
  it("refuses absent membership and invalid sessions", async () => {
    await rejected(command, "EB_MEMBERSHIP_REQUIRED", "42501", 3);
    await rejected(
      command,
      "EB_UNAUTHENTICATED",
      "42501",
      1,
      `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-interval '1 day' WHERE id='${id(101)}';`,
    );
  });
  it.each([
    null,
    [],
    {},
    { ...command, command: "budget-invitation.issue" },
    { ...command, requestId: "bad" },
    { ...command, budgetId: null },
    { ...command, invitationId: "bad" },
    { ...command, expectedVersion: 0 },
    { ...command, expectedVersion: 1.5 },
    { ...command, expectedVersion: "1" },
    { ...command, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...command, recipientId: id(7) },
    { ...command, email: "other@example.invalid" },
    { ...command, role: "owner" },
    { ...command, actorId: id(1) },
    { ...command, blocked: false },
  ])("refuses strict malformed command %#", async (input) => {
    await rejected(input);
  });
  it("binds idempotency to command, invitation and version", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...command, expectedVersion: 2 }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}${refuse({ ...command, invitationId: id(501) }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
        counts,
      ),
    ).toEqual([1, 1, 1, 1, 2, 2]);
    expect(
      await run(
        refuse(command, "EB_DUPLICATE_REQUEST_MISMATCH", "22023"),
        counts,
        1,
        `INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision) VALUES('${id(1)}','${id(2500)}','budget','${budget}','other',repeat('a',64),'{}',1);`,
      ),
    ).toEqual([0, 1, 0, 0, 0, 0]);
  });
  it("replays historical binding without replacing a later role, cancel or email change", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE public.invitations SET budget_role='owner',revoked_at=CURRENT_TIMESTAMP,version=4;UPDATE auth.users SET email='changed@example.invalid' WHERE id='${id(7)}';${claims()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT jsonb_build_array(recipient_id,budget_role,version,revoked_at IS NOT NULL) FROM public.invitations),${counts})`,
      ),
    ).toEqual([true, [id(7), "owner", 4, true], [1, 1, 1, 1, 2, 2]]);
  });
  it("never rebinds an existing identity after its email changes", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE auth.users SET email=NULL WHERE id='${id(7)}';UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(8)}';${claims()}${refuse({ ...command, requestId: id(2501), expectedVersion: 2 }, "EB_DENIED", "42501")}`,
        `(SELECT jsonb_build_array(recipient_id,version) FROM public.invitations)`,
      ),
    ).toEqual([id(7), 2]);
  });
  it("replays after recipient deletion without resurrecting identity or intent", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.users WHERE id='${id(7)}';${claims()}${save(command, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([true, 0, 1]);
  });
  it.each([
    [
      `UPDATE public.budget_access SET role='edit' WHERE user_id='${id(1)}';`,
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
    "checks current authority before historical replay %#",
    async (change, message) => {
      expect(
        await run(
          `${save()}RESET ROLE;${change}${claims()}${refuse(command, message, "42501")}`,
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(1);
    },
  );
  it.each(["budget", "personal"] as const)(
    "rolls back identity, notice and audit after %s overflow",
    async (scope) => {
      expect(
        await run(
          refuse(command, "EB_REVISION_OVERFLOW", "22003"),
          `jsonb_build_array(${counts},(SELECT jsonb_build_array(recipient_id,version) FROM public.invitations))`,
          1,
          `INSERT INTO public.scope_revisions(kind,id,revision) VALUES('${scope}','${scope === "budget" ? budget : id(7)}',9007199254740991) ON CONFLICT(kind,id) DO UPDATE SET revision=EXCLUDED.revision;`,
        ),
      ).toEqual([
        [0, 0, 0, 0, 0, 0],
        [null, 1],
      ]);
    },
  );
  it("restricts execution, protects table DML and hardens the definer", async () => {
    for (const role of ["anon", "service_role"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_invitation_bind(${json(command)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected execution grant';END $assert$;ROLLBACK;`,
      );
    expect(
      await run(
        `DO $assert$ BEGIN BEGIN UPDATE public.invitations SET recipient_id='${id(7)}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected direct DML';END $assert$;`,
        counts,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0]);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_budget_invitation_bind(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "explicit binding races under %s",
  (isolation) => {
    it.each([
      "duplicate",
      "second-bind",
      "role",
      "cancel",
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
          prepare: `CREATE FUNCTION pg_temp.bind_invitation() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;WHEN SQLSTATE '22023' THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN 'invalid';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.bind_invitation() TO authenticated;`,
          run: `${claims(actor)}SELECT pg_temp.bind_invitation()`,
        });
        const bind = (input: unknown = command) =>
          `PERFORM public.fn_budget_invitation_bind(${json(input)})`;
        const competing =
          kind === "owner-loss"
            ? participant(
                `PERFORM public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(2501), budgetId: budget, userId: id(1), expectedVersion: 1, role: "edit" })})`,
                1,
              )
            : kind === "block"
              ? participant(
                  `PERFORM public.fn_invitation_block_mutate(${json({ command: "invitation-block.add", requestId: id(2501), blockedUserId: id(1), reason: "manual" })})`,
                  7,
                )
              : kind === "role"
                ? participant(
                    `PERFORM public.fn_budget_invitation_role_set(${json({ ...command, command: "budget-invitation.role.set", requestId: id(2501), role: "owner" })})`,
                    4,
                  )
                : kind === "cancel"
                  ? participant(
                      `PERFORM public.fn_budget_invitation_cancel(${json({ ...command, command: "budget-invitation.cancel", requestId: id(2501) })})`,
                      4,
                    )
                  : kind === "public-email" || kind === "auth-email"
                    ? {
                        prepare: `CREATE FUNCTION pg_temp.change_email() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN UPDATE ${kind === "auth-email" ? "auth" : "public"}.users SET email='changed@example.invalid' WHERE id='${id(7)}';RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;`,
                        run: "SELECT pg_temp.change_email()",
                      }
                    : participant(
                        bind(
                          kind === "duplicate"
                            ? command
                            : { ...command, requestId: id(2501) },
                        ),
                      );
        const results = await synchronizedSql(database, isolation, [
          participant(bind()),
          competing,
        ]);
        expect(results).toContain("committed");
        if (isolation === "REPEATABLE READ")
          expect(results.filter((v) => v === "stale-snapshot")).toHaveLength(1);
        else if (kind === "duplicate" || kind === "block")
          expect(results).toEqual(["committed", "committed"]);
        else if (kind === "second-bind")
          expect(results.filter((v) => v === "denied")).toHaveLength(1);
        else if (kind === "role")
          expect(results.filter((v) => v === "conflict")).toHaveLength(1);
        else if (kind === "cancel")
          expect(results.some((v) => v === "denied" || v === "conflict")).toBe(
            true,
          );
        else
          expect(
            results.every((v) =>
              ["committed", "invalid", "denied"].includes(v),
            ),
          ).toBe(true);
        if (kind === "duplicate")
          await database.sql(
            `BEGIN;${claims()}SELECT public.fn_budget_invitation_bind(${json(command)});COMMIT;`,
          );
        const state = JSON.parse(
          await database.sql(`SELECT jsonb_build_array((SELECT recipient_id FROM public.invitations),
        (SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.bind'),(SELECT count(*) FROM public.budget_access WHERE user_id='${id(7)}'),
        (SELECT count(*) FROM public.notifications),(SELECT version FROM public.invitations));`),
        );
        expect([
          [id(7), 1, 0, 1, 2],
          [id(7), 1, 0, 0, 2],
          [null, 0, 0, 0, 1],
          [null, 0, 0, 0, 2],
        ]).toContainEqual(state);
        if (kind === "duplicate" || kind === "second-bind")
          expect(state).toEqual([id(7), 1, 0, 1, 2]);
        if (kind === "block" && isolation === "READ COMMITTED")
          expect(state.slice(0, 3)).toEqual([id(7), 1, 0]);
      } finally {
        await database.dispose();
      }
    });
  },
);
