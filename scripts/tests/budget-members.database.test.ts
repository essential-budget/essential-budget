import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetMembersResultSchema,
  matchesBudgetMembersRequest,
} from "../../packages/core/src/budget-members.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createBudgetMembersSession } from "../../packages/platform/src/budget-members-session.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const request = { budgetId: budget };
const seed = `
  UPDATE auth.users SET email=CASE id WHEN '${id(1)}' THEN 'Zed@example.invalid'
    WHEN '${id(2)}' THEN 'amy@example.invalid' WHEN '${id(4)}' THEN 'Bea@example.invalid'
    WHEN '${id(5)}' THEN 'unrelated@example.invalid' ELSE NULL END;
  UPDATE public.budget_access SET created_at='2026-01-02T03:04:05.678Z';
  INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic unrelated','USD');
  INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(5)}','owner');
  INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,expires_at)
    VALUES('${id(500)}',repeat('a',64),'${budget}','owner','${id(1)}',CURRENT_TIMESTAMP+INTERVAL '1 day');`;

describe("authorized accepted budget members", () => {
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
      `BEGIN;${fixture}${seed}${setup}${claims(actor)}
       SELECT public.fn_budget_members_read(${json(input)});ROLLBACK;`,
    );
    return budgetMembersResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    actor: number | null = 1,
    setup = "",
    input: unknown = request,
  ) {
    await database.sql(`BEGIN;${fixture}${seed}${setup}
      ${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_members_read(${json(input)});
        EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${message === "EB_INVALID_INPUT" ? "22023" : "42501"}'
          AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
        RAISE EXCEPTION 'Expected member read rejection';END $assert$;ROLLBACK;`);
  }
  it("reads the existing revision with zero fallback without changing budget metadata", async () => {
    expect((await read()).scopeRevision).toBe(0);
    const advanced = await read(
      1,
      `UPDATE public.scope_revisions SET revision=19 WHERE kind='budget' AND id='${budget}';`,
    );
    expect(advanced.scopeRevision).toBe(19);
    expect(advanced.budgetVersion).toBe(1);
    expect(
      (
        await read(
          1,
          `DELETE FROM public.scope_revisions WHERE kind='budget' AND id='${budget}';`,
        )
      ).scopeRevision,
    ).toBe(0);
  });
  it("distinguishes a new grant from an older removal receipt even when member versions reset", async () => {
    const remove = {
      command: "budget-member.remove",
      requestId: id(700),
      budgetId: budget,
      userId: id(2),
      expectedVersion: 1,
    };
    const output = await database.sql(`BEGIN;${fixture}${seed}${claims(1)}
      SELECT set_config('synthetic.removed',public.fn_budget_member_mutate(${json(remove)})::text,true);
      RESET ROLE;
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(2)}','view');
      SELECT eb_private.fn_record_budget_change('${budget}',1,'upsert','${id(701)}',ARRAY['${id(2)}'::uuid]);
      ${claims(1)}
      SELECT jsonb_build_array(current_setting('synthetic.removed')::jsonb,
        public.fn_budget_members_read(${json(request)}),public.fn_budget_member_mutate(${json(remove)}));ROLLBACK;`);
    const rows: unknown[] = JSON.parse(output.split("\n").at(-2) ?? "");
    const current = budgetMembersResultSchema.parse(rows[1]);
    expect(rows[0]).toEqual(rows[2]);
    expect(rows[0]).toMatchObject({
      role: null,
      memberVersion: 2,
      scopeRevision: 1,
    });
    expect(current.scopeRevision).toBe(2);
    expect(current.budgetVersion).toBe(1);
    expect(
      current.members.find((member) => member.userId === id(2)),
    ).toMatchObject({ role: "view", version: 1 });
  });
  it.each([
    [
      "hidden roster",
      "denied",
      `UPDATE public.budgets SET share_details_visible_to_all=false WHERE id='${budget}';`,
    ],
    [
      "budget removal",
      "denied",
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
    ],
    [
      "instance removal",
      "membership_required",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    ],
    [
      "session removal",
      "unauthenticated",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
    ],
  ])(
    "clears the scoped owner after actual SQL %s",
    async (_kind, code, revokedSetup) => {
      const scope = createAdapterScope(),
        lifetime = new AbortController();
      const connection = scope.select({
        connectionId: id(900),
        mode: "hosted",
      });
      let revoked = false;
      const calls: string[] = [];
      const visible = `UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${budget}';`;
      const data = createDataAdapter({
        connection,
        scope,
        transport: {
          async execute(call) {
            call.signal.throwIfAborted();
            expect(["bootstrap", "budget-members.read"]).toContain(
              call.operation,
            );
            calls.push(call.operation);
            const query =
              call.operation === "bootstrap"
                ? "public.fn_session_bootstrap()"
                : `public.fn_budget_members_read(${json(call.request)})`;
            const output =
              await database.sql(`BEGIN;${fixture}${seed}${visible}${revoked ? revokedSetup : ""}${claims(2)}
          DO $capture$ DECLARE result jsonb; BEGIN
            BEGIN result:=jsonb_build_object('data',${query});
            EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
            PERFORM set_config('synthetic.result',result::text,true);
          END $capture$;
          SELECT current_setting('synthetic.result');ROLLBACK;`);
            const response: unknown = JSON.parse(
              output.split("\n").at(-2) ?? "",
            );
            if (typeof response === "object" && response !== null) {
              if ("error" in response)
                throw databaseFailure(response.error, {
                  authority: "user",
                  operation: "read",
                });
              if ("data" in response) return response.data;
            }
            throw new Error("Malformed synthetic SQL response");
          },
        },
      });
      try {
        const context = scope.bind(
          connection,
          await data.bootstrap(connection),
        );
        const owner = createBudgetMembersSession({
          context,
          lifetime: lifetime.signal,
          data,
          request,
        });
        const first = await owner.refresh();
        expect(first).toEqual(await read(2, visible));
        expect(owner.getSnapshot()).toEqual({
          status: "ready",
          roster: first,
          error: null,
        });
        revoked = true;
        await expect(owner.refresh()).rejects.toMatchObject({ code });
        expect(owner.getSnapshot()).toMatchObject({
          status: "denied",
          roster: null,
          error: { code },
        });
        expect(calls).toEqual([
          "bootstrap",
          "budget-members.read",
          "budget-members.read",
        ]);
        lifetime.abort();
        expect(owner.getSnapshot()).toEqual({
          status: "closed",
          roster: null,
          error: null,
        });
      } finally {
        lifetime.abort();
        scope.clear();
      }
    },
  );
  it.each([1, 4])(
    "owner %i reads the complete accepted roster",
    async (actor) => {
      const result = await read(actor);
      expect(matchesBudgetMembersRequest(request, result, id(actor))).toBe(
        true,
      );
      expect(result.budgetVersion).toBe(1);
      expect(result.shareDetailsVisibleToAll).toBe(false);
      expect(
        result.members.map(({ userId, email, role, active }) => ({
          userId,
          email,
          role,
          active,
        })),
      ).toEqual([
        {
          userId: id(2),
          email: "amy@example.invalid",
          role: "edit",
          active: true,
        },
        {
          userId: id(4),
          email: "Bea@example.invalid",
          role: "owner",
          active: true,
        },
        {
          userId: id(1),
          email: "Zed@example.invalid",
          role: "owner",
          active: true,
        },
        { userId: id(6), email: null, role: "view", active: true },
      ]);
      expect(JSON.stringify(result)).not.toContain("unrelated@example.invalid");
      expect(JSON.stringify(result)).not.toContain("a".repeat(64));
      expect(
        result.members.every(
          (member) =>
            member.createdAt === "2026-01-02T03:04:05.678Z" &&
            member.version === 1,
        ),
      ).toBe(true);
    },
  );
  it.each([2, 6])(
    "member %i needs explicit sharing-detail visibility",
    async (actor) => {
      await refuses("EB_DENIED", actor);
      const result = await read(
        actor,
        `UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${budget}';`,
      );
      expect(result.members).toHaveLength(4);
      expect(result.shareDetailsVisibleToAll).toBe(true);
      expect(result.actorId).toBe(id(actor));
    },
  );
  it("instance administration does not confer budget visibility", async () => {
    await refuses("EB_DENIED", 5);
    await refuses(
      "EB_DENIED",
      5,
      `UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${budget}';`,
    );
    await refuses("EB_DENIED", 1, "", { budgetId: id(21) });
    await refuses("EB_DENIED", 1, "", { budgetId: id(999) });
  });
  it("checks current authentication and membership before input shape", async () => {
    await refuses("EB_UNAUTHENTICATED", null, "", {});
    await refuses("EB_MEMBERSHIP_REQUIRED", 3, "", {});
  });
  it.each([
    null,
    [],
    {},
    { budgetId: null },
    { budgetId: 20 },
    { budgetId: "not-a-uuid" },
    { budgetId: budget, actorId: id(4) },
    { budgetId: budget, includeInvitations: true },
  ])("rejects malformed or forged request %#", async (input) => {
    await refuses("EB_INVALID_INPUT", 1, "", input);
  });
  it.each([
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id='${id(1)}';`,
    `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
    `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
  ])("refuses a retired caller identity or session %#", async (setup) => {
    await refuses("EB_UNAUTHENTICATED", 1, setup);
  });
  it("rechecks removed instance and budget access on every read", async () => {
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      1,
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
    );
    await refuses(
      "EB_DENIED",
      2,
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
    );
    const result = await read(
      1,
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
    );
    expect(result.members.map((member) => member.userId)).not.toContain(id(2));
  });
  it("marks retained inactive grants without treating them as active owners", async () => {
    const result = await read(
      1,
      `
      UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';
      DELETE FROM public.instance_members WHERE user_id='${id(4)}';
      UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(6)}';`,
    );
    expect(
      result.members
        .filter((member) => member.active)
        .map((member) => member.userId),
    ).toEqual([id(1)]);
    expect(
      result.members.find((member) => member.userId === id(2))?.email,
    ).toBeNull();
    expect(result.members.find((member) => member.userId === id(4))?.role).toBe(
      "owner",
    );
    expect(result.members).toHaveLength(4);
  });
  it("an expired temporary ban no longer marks a member inactive", async () => {
    const result = await read(
      1,
      `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE id='${id(2)}';`,
    );
    expect(
      result.members.find((member) => member.userId === id(2))?.active,
    ).toBe(true);
  });
  it("returns truthful retained owners after their instance membership is removed", async () => {
    const result = await read(
      6,
      `
      UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${budget}';
      DELETE FROM public.instance_members WHERE user_id IN ('${id(1)}','${id(4)}');`,
    );
    expect(result.actorId).toBe(id(6));
    expect(result.members.filter((member) => member.role === "owner")).toEqual([
      expect.objectContaining({ userId: id(4), active: false }),
      expect.objectContaining({ userId: id(1), active: false }),
    ]);
    expect(result.members.find((member) => member.userId === id(6))?.role).toBe(
      "view",
    );
  });
  it("keeps exact safe versions and UTC timestamps across session display settings", async () => {
    const result = await read(
      1,
      `
      UPDATE public.budgets SET version=9007199254740991 WHERE id='${budget}';
      UPDATE public.budget_access SET version=9007199254740991 WHERE budget_id='${budget}';
      SET LOCAL DateStyle='SQL,DMY';SET LOCAL TimeZone='Pacific/Auckland';`,
    );
    expect(result.budgetVersion).toBe(Number.MAX_SAFE_INTEGER);
    expect(
      result.members.every(
        (member) =>
          member.version === Number.MAX_SAFE_INTEGER &&
          member.createdAt === "2026-01-02T03:04:05.678Z",
      ),
    ).toBe(true);
  });
  it("returns all accepted members without recreating commercial limits", async () => {
    const result = await read(
      1,
      `
      INSERT INTO auth.users(id,email) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'member'||n||'@example.invalid' FROM generate_series(1000,1500) n;
      INSERT INTO public.instance_members(user_id,role) SELECT id,'member' FROM public.users WHERE email LIKE 'member%@example.invalid';
      INSERT INTO public.budget_access(budget_id,user_id,role) SELECT '${budget}',id,'view' FROM public.users WHERE email LIKE 'member%@example.invalid';`,
    );
    expect(result.members).toHaveLength(505);
    expect(new Set(result.members.map((member) => member.userId)).size).toBe(
      505,
    );
  });
  it("grants only authenticated execution and hardens the stable definer", async () => {
    expect(
      await database.sql(`SELECT p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=pg_catalog']
      FROM pg_proc p WHERE p.oid='public.fn_budget_members_read(jsonb)'::regprocedure;`),
    ).toBe("t");
    for (const role of ["anon", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','public.fn_budget_members_read(jsonb)','EXECUTE');`,
        ),
      ).toBe("f");
    expect(
      await database.sql(
        "SELECT has_function_privilege('authenticated','public.fn_budget_members_read(jsonb)','EXECUTE');",
      ),
    ).toBe("t");
    await database.sql(`BEGIN;${fixture}${claims()}
      DO $assert$ BEGIN BEGIN PERFORM 1 FROM public.budget_access;
        EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
        RAISE EXCEPTION 'Direct membership access leaked';END $assert$;ROLLBACK;`);
  });
});
