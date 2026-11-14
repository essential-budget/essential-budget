import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  pendingBudgetInvitationsResultSchema,
  matchesPendingBudgetInvitationsRequest,
} from "../../packages/core/src/budget-invitations.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createPendingBudgetInvitationsSession } from "../../packages/platform/src/pending-budget-invitations-session.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const seed = `
  UPDATE auth.users SET email=CASE id WHEN '${id(1)}' THEN 'Owner@example.invalid'
    WHEN '${id(2)}' THEN 'recipient@example.invalid' ELSE NULL END;
  DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';
  INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at,expires_at)
  SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,64,'0'),
    CASE WHEN n=503 THEN NULL ELSE '${budget}'::uuid END,
    CASE WHEN n=503 THEN NULL WHEN n=509 THEN 'owner' WHEN n=510 THEN 'edit' ELSE 'view' END,
    CASE WHEN n=509 THEN '${id(4)}'::uuid ELSE '${id(1)}'::uuid END,
    CASE WHEN n=501 THEN '${id(6)}'::uuid WHEN n=502 THEN NULL ELSE '${id(2)}'::uuid END,
    'recipient@example.invalid',
    CASE WHEN n IN (509,510) THEN '2000-02-01T00:00:00.000Z'::timestamptz ELSE '2000-01-01T00:00:00.000Z'::timestamptz END,
    CASE WHEN n=507 THEN CURRENT_TIMESTAMP-INTERVAL '1 day' WHEN n=508 THEN CURRENT_TIMESTAMP ELSE CURRENT_TIMESTAMP+INTERVAL '1 day' END
  FROM generate_series(500,510) n;
  UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP,accepted_by='${id(2)}' WHERE id='${id(504)}';
  UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP WHERE id='${id(505)}';
  UPDATE public.invitations SET declined_at=CURRENT_TIMESTAMP WHERE id='${id(506)}';
  UPDATE public.scope_revisions SET revision=17 WHERE kind='personal' AND id='${id(2)}';`;

describe("recipient pending budget invitations", () => {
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
  it.each([
    [
      "completion",
      null,
      `UPDATE public.invitations SET declined_at=CURRENT_TIMESTAMP WHERE recipient_id='${id(2)}' AND accepted_at IS NULL AND revoked_at IS NULL;`,
    ],
    [
      "expiry",
      null,
      `UPDATE public.invitations SET expires_at=CURRENT_TIMESTAMP WHERE recipient_id='${id(2)}';`,
    ],
    [
      "cancellation",
      null,
      `UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP WHERE recipient_id='${id(2)}' AND accepted_at IS NULL AND declined_at IS NULL;`,
    ],
    [
      "instance removal",
      "membership_required",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    ],
    [
      "session loss",
      "unauthenticated",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
    ],
    [
      "identity retirement",
      "unauthenticated",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
    ],
  ])(
    "clears the actual scoped adapter inbox after %s",
    async (_name, code, changedSetup) => {
      const scope = createAdapterScope(),
        lifetime = new AbortController(),
        connection = scope.select({ connectionId: id(901), mode: "hosted" });
      let changed = false;
      const calls: string[] = [];
      const data = createDataAdapter({
        connection,
        scope,
        transport: {
          async execute(call) {
            call.signal.throwIfAborted();
            expect(["bootstrap", "pending-budget-invitations.read"]).toContain(
              call.operation,
            );
            calls.push(call.operation);
            const query =
              call.operation === "bootstrap"
                ? "public.fn_session_bootstrap()"
                : `public.fn_pending_budget_invitations_read(${json(call.request)})`;
            const output =
              await database.sql(`BEGIN;${fixture}${seed}${changed ? changedSetup : ""}${claims(2)}
        DO $capture$ DECLARE result jsonb;BEGIN
          BEGIN result:=jsonb_build_object('data',${query});
          EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
          PERFORM set_config('synthetic.result',result::text,true);END $capture$;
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
        const owner = createPendingBudgetInvitationsSession({
          context,
          lifetime: lifetime.signal,
          data,
        });
        const first = await owner.refresh();
        expect(first.invitations).toHaveLength(3);
        expect(first.scopeRevision).toBe(17);
        changed = true;
        if (code === null) {
          await expect(owner.refresh()).resolves.toMatchObject({
            invitations: [],
          });
          expect(owner.getSnapshot()).toMatchObject({
            status: "ready",
            inbox: { invitations: [] },
            error: null,
          });
        } else {
          await expect(owner.refresh()).rejects.toMatchObject({ code });
          expect(owner.getSnapshot()).toMatchObject({
            status: "denied",
            inbox: null,
            error: { code },
          });
        }
        expect(calls).toEqual([
          "bootstrap",
          "pending-budget-invitations.read",
          "pending-budget-invitations.read",
        ]);
        lifetime.abort();
        expect(owner.getSnapshot()).toEqual({
          status: "closed",
          inbox: null,
          error: null,
        });
      } finally {
        lifetime.abort();
        scope.clear();
      }
    },
  );
  it("binds excluded invitation fields without allowing an unknown recovery column", async () => {
    const output = await database.sql(`BEGIN;
      SELECT set_config('synthetic.schema_before',eb_private.fn_backup_snapshot_schema_valid()::text,true);
      ALTER TABLE public.invitations ADD COLUMN synthetic_unclassified text;
      SELECT set_config('synthetic.schema_unknown',eb_private.fn_backup_snapshot_schema_valid()::text,true);
      ALTER TABLE public.invitations DROP COLUMN synthetic_unclassified;
      SELECT jsonb_build_array(current_setting('synthetic.schema_before')::boolean,
        current_setting('synthetic.schema_unknown')::boolean,eb_private.fn_backup_snapshot_schema_valid());ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual([
      true,
      false,
      true,
    ]);
  });
  async function read(actor = 2, setup = "") {
    const output =
      await database.sql(`BEGIN;${fixture}${seed}${setup}${claims(actor)}
      SELECT public.fn_pending_budget_invitations_read('{}');ROLLBACK;`);
    return pendingBudgetInvitationsResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    setup = "",
    input: unknown = {},
    actor: number | null = 2,
  ) {
    await database.sql(`BEGIN;${fixture}${seed}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_pending_budget_invitations_read(${json(input)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${message === "EB_INVALID_INPUT" ? "22023" : "42501"}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected invitation read rejection';END $assert$;ROLLBACK;`);
  }
  it("returns only this recipient's nonterminal unexpired budget invitations without a budget grant", async () => {
    const result = await read();
    expect(result).toMatchObject({ actorId: id(2), scopeRevision: 17 });
    expect(result.invitations.map(({ id }) => id)).toEqual([
      id(509),
      id(510),
      id(500),
    ]);
    expect(result.invitations[0]).toMatchObject({
      budgetId: budget,
      budgetName: "Synthetic original",
      inviterId: id(4),
      inviterEmail: null,
      role: "owner",
      version: 1,
    });
    expect(result.invitations[2]).toMatchObject({
      inviterId: id(1),
      inviterEmail: "Owner@example.invalid",
      role: "view",
    });
    expect(matchesPendingBudgetInvitationsRequest({}, result, id(2))).toBe(
      true,
    );
    expect(matchesPendingBudgetInvitationsRequest({}, result, id(1))).toBe(
      false,
    );
    const text = JSON.stringify(result);
    for (const field of [
      "token",
      "digest",
      "recipientEmail",
      "blocked",
      "username",
      "acceptedBy",
    ])
      expect(text).not.toContain(field);
  });
  it("isolates another recipient, empty owners and unrelated instance administrators", async () => {
    expect((await read(6)).invitations.map(({ id }) => id)).toEqual([id(501)]);
    for (const actor of [1, 4, 5])
      expect((await read(actor)).invitations).toEqual([]);
  });
  it("does not bind legacy or email-only invitations by a matching current email", async () => {
    const result = await read(
      5,
      `UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(5)}';`,
    );
    expect(result.invitations).toEqual([]);
  });
  it("keeps explicit recipient identity across email changes and nullable email", async () => {
    for (const email of ["'new@example.invalid'", "NULL"])
      expect(
        (
          await read(
            2,
            `UPDATE auth.users SET email=${email} WHERE id='${id(2)}';`,
          )
        ).invitations,
      ).toHaveLength(3);
  });
  it("uses the personal revision with zero fallback and never writes during a read", async () => {
    expect(
      (
        await read(
          2,
          `DELETE FROM public.scope_revisions WHERE kind='personal' AND id='${id(2)}';`,
        )
      ).scopeRevision,
    ).toBe(0);
    await database.sql(`BEGIN;${fixture}${seed}${claims(2)}
      SET TRANSACTION READ ONLY;
      SELECT public.fn_pending_budget_invitations_read('{}');ROLLBACK;`);
  });
  it.each([
    null,
    [],
    "text",
    { userId: id(1) },
    { budgetId: budget },
    { includeExpired: true },
  ])("rejects malformed or recipient-selecting request %#", async (input) => {
    await refuses("EB_INVALID_INPUT", "", input);
  });
  it("rejects missing identity and an authenticated account without instance membership", async () => {
    await refuses("EB_UNAUTHENTICATED", "", {}, null);
    await refuses("EB_MEMBERSHIP_REQUIRED", "", {}, 3);
  });
  it.each([
    ["deleted session", `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`],
    [
      "expired session",
      `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP WHERE user_id='${id(2)}';`,
    ],
    [
      "disabled identity",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
    ],
    [
      "banned Auth account",
      `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id='${id(2)}';`,
    ],
    [
      "soft-deleted Auth account",
      `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
    ],
  ])("rejects %s", async (_name, setup) => {
    await refuses("EB_UNAUTHENTICATED", setup);
  });
  it("rejects removed instance membership even when invitations remain", async () => {
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    );
  });
  it("removes invitation rows on recipient deletion without erasing another recipient's notification history", async () => {
    const output = await database.sql(`BEGIN;${fixture}${seed}
      INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id,parameters)
        VALUES('${id(900)}','${id(1)}','budget-invite','${budget}','${id(500)}','{}');
      DELETE FROM auth.users WHERE id='${id(2)}';
      SELECT jsonb_build_object('targeted',(SELECT count(*) FROM public.invitations WHERE recipient_id='${id(2)}'),
        'history',(SELECT count(*) FROM public.notifications WHERE id='${id(900)}' AND invitation_id IS NULL),
        'unbound',(SELECT count(*) FROM public.invitations WHERE id='${id(502)}'));
      ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual({
      targeted: 0,
      history: 1,
      unbound: 1,
    });
  });
  it("returns empty after budget deletion and reflects current budget metadata", async () => {
    expect(
      (
        await read(
          2,
          `UPDATE public.budgets SET name='Updated synthetic' WHERE id='${budget}';`,
        )
      ).invitations.every((item) => item.budgetName === "Updated synthetic"),
    ).toBe(true);
    expect(
      (await read(2, `DELETE FROM public.budgets WHERE id='${budget}';`))
        .invitations,
    ).toEqual([]);
  });
  it.each(["accepted_at", "revoked_at"])(
    "rejects declined invitations with another terminal %s",
    async (field) => {
      await database.sql(`BEGIN;${fixture}${seed}
      DO $assert$ BEGIN BEGIN UPDATE public.invitations SET ${field}=CURRENT_TIMESTAMP WHERE id='${id(506)}';
        EXCEPTION WHEN check_violation THEN RETURN;END;RAISE EXCEPTION 'Expected conflicting lifecycle rejection';END $assert$;ROLLBACK;`);
    },
  );
  it("rejects unknown recipients and invalid target-email storage", async () => {
    for (const assignment of [
      `recipient_id='${id(999)}'`,
      "recipient_email=' x@x '",
      "recipient_email='x'",
    ])
      await database.sql(`BEGIN;${fixture}${seed}
        DO $assert$ BEGIN BEGIN UPDATE public.invitations SET ${assignment} WHERE id='${id(500)}';
        EXCEPTION WHEN foreign_key_violation OR check_violation THEN RETURN;END;RAISE EXCEPTION 'Expected invalid target rejection';END $assert$;ROLLBACK;`);
  });
  it("exposes only authenticated execution and no direct invitation table DML", async () => {
    const output = await database.sql(`SELECT jsonb_build_object(
      'authenticated',has_function_privilege('authenticated','public.fn_pending_budget_invitations_read(jsonb)','EXECUTE'),
      'anon',has_function_privilege('anon','public.fn_pending_budget_invitations_read(jsonb)','EXECUTE'),
      'service',has_function_privilege('service_role','public.fn_pending_budget_invitations_read(jsonb)','EXECUTE'),
      'unsafeTableGrants',EXISTS(SELECT 1 FROM (VALUES('anon'),('authenticated'),('service_role')) r(name)
        CROSS JOIN (VALUES('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(privilege)
        WHERE has_table_privilege(r.name,'public.invitations',p.privilege)));`);
    expect(JSON.parse(output)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      unsafeTableGrants: false,
    });
  });
});
