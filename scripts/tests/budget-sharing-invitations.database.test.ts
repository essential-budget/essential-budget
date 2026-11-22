import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetSharingInvitationsResultSchema,
  matchesBudgetSharingInvitationsRequest,
} from "../../packages/core/src/budget-sharing-invitations.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const request = { budgetId: budget };
const seed = `
  UPDATE auth.users SET email=CASE id WHEN '${id(1)}' THEN 'Owner@example.invalid'
    WHEN '${id(2)}' THEN 'current@example.invalid' WHEN '${id(6)}' THEN 'viewer@example.invalid' ELSE NULL END;
  INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic unrelated','USD');
  INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(5)}','owner');
  INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at,expires_at)
  SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,64,'0'),
    CASE WHEN n=507 THEN NULL WHEN n=508 THEN '${id(21)}'::uuid ELSE '${budget}'::uuid END,
    CASE WHEN n=507 THEN NULL WHEN n IN (500,508,509) THEN 'owner' WHEN n IN (501,510) THEN 'edit' ELSE 'view' END,
    CASE WHEN n=509 THEN '${id(4)}'::uuid ELSE '${id(1)}'::uuid END,
    CASE WHEN n IN (501,503) THEN NULL WHEN n=509 THEN '${id(6)}'::uuid WHEN n=510 THEN '${id(3)}'::uuid ELSE '${id(2)}'::uuid END,
    CASE WHEN n=503 THEN NULL ELSE 'original@example.invalid' END,
    CASE WHEN n=502 THEN '2000-02-01T00:00:00.000Z'::timestamptz ELSE '2000-01-01T00:00:00.000Z'::timestamptz END,
    CASE WHEN n=502 THEN CURRENT_TIMESTAMP-INTERVAL '1 day' WHEN n=511 THEN CURRENT_TIMESTAMP ELSE CURRENT_TIMESTAMP+INTERVAL '1 day' END
  FROM generate_series(500,511) n;
  UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP,accepted_by='${id(2)}' WHERE id='${id(504)}';
  UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP WHERE id='${id(505)}';
  UPDATE public.invitations SET declined_at=CURRENT_TIMESTAMP WHERE id='${id(506)}';
  UPDATE public.scope_revisions SET revision=17 WHERE kind='budget' AND id='${budget}';
  UPDATE public.scope_revisions SET revision=91 WHERE kind='personal' AND id='${id(1)}';`;

describe("authorized budget-scoped pending sharing list", () => {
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
  async function read(actor = 1, setup = "", input: unknown = request) {
    const output = await database.sql(
      `BEGIN;${fixture}${seed}${setup}${claims(actor)}SELECT public.fn_budget_sharing_invitations_read(${json(input)});ROLLBACK;`,
    );
    return budgetSharingInvitationsResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    actor: number | null = 1,
    setup = "",
    input: unknown = request,
  ) {
    await database.sql(`BEGIN;${fixture}${seed}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_sharing_invitations_read(${json(input)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${message === "EB_INVALID_INPUT" ? "22023" : "42501"}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected pending sharing-list refusal';END $assert$;ROLLBACK;`);
  }
  it.each([1, 4])(
    "allows current owner %i without public profiles or full visibility",
    async (actor) => {
      const result = await read(actor);
      expect(
        matchesBudgetSharingInvitationsRequest(request, result, id(actor)),
      ).toBe(true);
      expect(result).toMatchObject({
        budgetId: budget,
        actorId: id(actor),
        permission: "owner",
        budgetVersion: 1,
        scopeRevision: 17,
        shareDetailsVisibleToAll: false,
      });
      expect(result.invitations.map((row) => row.id)).toEqual(
        [500, 509, 501, 510, 503, 511, 502].map(id),
      );
    },
  );
  it.each([
    [2, "edit"],
    [6, "view"],
  ] as const)(
    "allows %s only when saved full visibility permits it",
    async (actor, permission) => {
      await refuses("EB_DENIED", actor);
      const result = await read(
        actor,
        `UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${budget}';`,
      );
      expect(result.permission).toBe(permission);
      expect(result.invitations).toHaveLength(7);
    },
  );
  it("keeps the recipient personal inbox distinct from budget sharing authority", async () => {
    await refuses(
      "EB_DENIED",
      2,
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
    );
    await refuses(
      "EB_DENIED",
      5,
      `UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${budget}';`,
    );
    const unrelated = await read(5, "", { budgetId: id(21) });
    expect(unrelated.invitations.map((row) => row.id)).toEqual([id(508)]);
  });
  it("includes expired/unbound pending targets but excludes completed, foreign and instance rows", async () => {
    const result = await read();
    expect(result.invitations.find((row) => row.id === id(501))).toMatchObject({
      recipientId: null,
      recipientEmail: "original@example.invalid",
    });
    expect(result.invitations.find((row) => row.id === id(503))).toMatchObject({
      recipientId: null,
      recipientEmail: null,
    });
    expect(result.invitations.find((row) => row.id === id(510))).toMatchObject({
      recipientId: id(3),
      recipientEmail: "original@example.invalid",
    });
    expect(result.invitations.find((row) => row.id === id(509))).toMatchObject({
      inviterId: id(4),
      inviterEmail: null,
    });
    expect(result.invitations.map((row) => row.id)).toContain(id(502));
    expect(result.invitations.map((row) => row.id)).toContain(id(511));
    for (const excluded of [504, 505, 506, 507, 508])
      expect(result.invitations.map((row) => row.id)).not.toContain(
        id(excluded),
      );
    expect(JSON.stringify(result)).not.toMatch(
      /token|digest|blocked|username|account|balance/i,
    );
  });
  it("uses current recipient email with retained fallback without rebinding identity", async () => {
    const initial = await read();
    expect(initial.invitations.find((row) => row.id === id(500))).toMatchObject(
      { recipientId: id(2), recipientEmail: "current@example.invalid" },
    );
    const changed = await read(
      1,
      `UPDATE auth.users SET email='changed@example.invalid' WHERE id='${id(2)}';`,
    );
    expect(changed.invitations.find((row) => row.id === id(500))).toMatchObject(
      { recipientId: id(2), recipientEmail: "changed@example.invalid" },
    );
    const fallback = await read(
      1,
      `UPDATE auth.users SET email=NULL WHERE id='${id(2)}';`,
    );
    expect(
      fallback.invitations.find((row) => row.id === id(500)),
    ).toMatchObject({
      recipientId: id(2),
      recipientEmail: "original@example.invalid",
    });
    const coincident = await read(
      1,
      `UPDATE auth.users SET email='original@example.invalid' WHERE id='${id(2)}';`,
    );
    expect(
      coincident.invitations.find((row) => row.id === id(501)),
    ).toMatchObject({
      recipientId: null,
      recipientEmail: "original@example.invalid",
    });
  });
  it("returns a valid empty list without changing accepted grants", async () => {
    const result = await read(
      1,
      `DELETE FROM public.invitations WHERE budget_id='${budget}';`,
    );
    expect(result.invitations).toEqual([]);
    expect(result.permission).toBe("owner");
  });
  it("reads the budget revision with zero fallback independently of personal revision", async () => {
    expect((await read()).scopeRevision).toBe(17);
    expect(
      (
        await read(
          1,
          `DELETE FROM public.scope_revisions WHERE kind='budget' AND id='${budget}';`,
        )
      ).scopeRevision,
    ).toBe(0);
    expect(
      (
        await read(
          1,
          `UPDATE public.budgets SET version=4 WHERE id='${budget}';`,
        )
      ).budgetVersion,
    ).toBe(4);
  });
  it("reflects the committed cancellation and budget revision without removing accepted membership", async () => {
    const output = await database.sql(`BEGIN;${fixture}${seed}${claims()}
      SELECT public.fn_budget_invitation_cancel(${json({ command: "budget-invitation.cancel", requestId: id(1800), budgetId: budget, invitationId: id(500), expectedVersion: 1 })});
      SELECT public.fn_budget_sharing_invitations_read(${json(request)});ROLLBACK;`);
    const result = budgetSharingInvitationsResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
    expect(result.scopeRevision).toBe(18);
    expect(result.budgetVersion).toBe(1);
    expect(result.invitations.map((row) => row.id)).not.toContain(id(500));
  });
  it("preserves pending rows for inactive targets and removes only a deleted recipient's rows", async () => {
    expect(
      (
        await read(
          1,
          `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
        )
      ).invitations.map((row) => row.id),
    ).toContain(id(500));
    const result = await read(1, `DELETE FROM auth.users WHERE id='${id(2)}';`);
    expect(result.invitations.map((row) => row.id)).toEqual(
      [509, 501, 510, 503].map(id),
    );
  });
  it.each([
    null,
    [],
    {},
    "text",
    { budgetId: "invalid" },
    { ...request, actorId: id(4) },
    { ...request, includeCompleted: true },
    { ...request, includeTokens: true },
  ])("rejects malformed or expanded request %#", async (input) => {
    await refuses("EB_INVALID_INPUT", 1, "", input);
  });
  it("requires current identity and instance membership before input and budget checks", async () => {
    await refuses("EB_UNAUTHENTICATED", null, "", null);
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      3,
      `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(3)}','owner');`,
      null,
    );
  });
  it.each([
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP WHERE user_id='${id(1)}';`,
    `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
    `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id='${id(1)}';`,
  ])("refuses retired identity/session %#", async (setup) => {
    await refuses("EB_UNAUTHENTICATED", 1, setup);
  });
  it("refuses current instance/access loss, hidden details and deleted budgets", async () => {
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      1,
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
    );
    await refuses(
      "EB_DENIED",
      1,
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
    await refuses(
      "EB_DENIED",
      1,
      `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
    );
    await refuses(
      "EB_DENIED",
      1,
      `DELETE FROM public.budgets WHERE id='${budget}';`,
    );
    await refuses("EB_DENIED", 1, "", { budgetId: id(999) });
  });
  it("executes inside a read-only transaction without rows, revisions or receipts changing", async () => {
    const output =
      await database.sql(`BEGIN;${fixture}${seed}${claims()}SET TRANSACTION READ ONLY;
      SELECT public.fn_budget_sharing_invitations_read(${json(request)});RESET ROLE;
      SELECT jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),
        (SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}'),
        (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'));ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual([
      0, 0, 0, 4, 17,
    ]);
  });
  it("keeps narrow authenticated execution, strict recovery schema and direct-DML denial", async () => {
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_sharing_invitations_read(${json(request)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected execution grant';END $assert$;ROLLBACK;`,
      );
    await database.sql(
      `BEGIN;${fixture}${seed}${claims()}DO $assert$ BEGIN BEGIN DELETE FROM public.invitations;EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct invitation DML';END $assert$;ROLLBACK;`,
    );
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig,eb_private.fn_backup_snapshot_schema_valid()) FROM pg_proc WHERE oid='public.fn_budget_sharing_invitations_read(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "s", ["search_path=pg_catalog"], true]);
  });
});
