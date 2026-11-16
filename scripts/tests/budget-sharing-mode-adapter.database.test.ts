import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { isDataMutation } from "../../packages/core/src/data-operations.js";
import type { BudgetSharingModeCommand } from "../../packages/core/src/budget-sharing-mode.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

let database: DisposableDatabase;
beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(`${fixture}
    UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';
    INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email)
      VALUES('${id(500)}','named','${budget}','view','${id(1)}','${id(2)}','member@example.test'),
        ('${id(501)}','named','${budget}','owner','${id(1)}','${id(6)}','owner@example.test');
    INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(40)}','${budget}','Synthetic preserved','checking',1234);`);
});
afterAll(async () => database?.dispose());

it("confirms actual committed mode changes and exact lost-reply recovery without rewinding later state", async () => {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(900), mode: "hosted" });
  const calls: unknown[] = [];
  let loseNext = false;
  // This disposable SQL boundary exercises the actual adapter and transaction, not hosted HTTP.
  const names = new Map([
    ["bootstrap", "fn_session_bootstrap"],
    ["budget.list", "fn_budgets_read"],
    ["budget-members.read", "fn_budget_members_read"],
    ["budget-sharing-invitations.read", "fn_budget_sharing_invitations_read"],
    ["budget-sharing-mode.mutate", "fn_budget_sharing_mode_set"],
  ]);
  const adapter = createDataAdapter({
    scope,
    connection,
    timeoutMs: 30000,
    transport: {
      async execute(call) {
        const name = names.get(call.operation);
        if (!name) throw new Error("Unexpected synthetic operation");
        call.dispatched();
        const output = await database.sql(`\\set QUIET on
        BEGIN;${claims()}
        DO $capture$ DECLARE result jsonb; state text; message text; BEGIN
          BEGIN
            result:=public.${name}(${call.operation === "bootstrap" ? "" : json(call.request)});
            PERFORM set_config('synthetic.adapter',jsonb_build_object('ok',true,'value',result)::text,true);
          EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
            PERFORM set_config('synthetic.adapter',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
          END;
        END $capture$;
        SELECT current_setting('synthetic.adapter');COMMIT;`);
        const reply = z
          .discriminatedUnion("ok", [
            z.strictObject({ ok: z.literal(true), value: z.unknown() }),
            z.strictObject({ ok: z.literal(false), error: z.unknown() }),
          ])
          .parse(JSON.parse(output.split("\n").at(-1) ?? ""));
        if (!reply.ok)
          throw databaseFailure(reply.error, {
            authority: "user",
            operation: isDataMutation(call.operation) ? "mutation" : "read",
          });
        if (call.operation === "budget-sharing-mode.mutate") {
          calls.push(call.request);
          if (loseNext) {
            loseNext = false;
            throw new Error("Synthetic committed reply lost");
          }
        }
        return reply.value;
      },
    },
  });
  try {
    const context = scope.bind(connection, await adapter.bootstrap(connection));
    const request = { budgetId: budget };
    const command = {
      command: "budget-sharing-mode.set",
      requestId: id(4700),
      budgetId: budget,
      mode: "personal",
      expectedVersion: 1,
      expectedScopeRevision: 0,
    } satisfies BudgetSharingModeCommand;
    await expect(
      adapter.setBudgetSharingMode(context, {
        ...command,
        expectedScopeRevision: 1,
      }),
    ).rejects.toMatchObject({
      code: "version_conflict",
      requestId: command.requestId,
    });
    expect(calls).toEqual([]);
    const [members, invitations] = await Promise.all([
      adapter.readBudgetMembers(context, request),
      adapter.readBudgetSharingInvitations(context, request),
    ]);
    expect(members).toMatchObject({ budgetVersion: 1, scopeRevision: 0 });
    expect(invitations).toMatchObject({ budgetVersion: 1, scopeRevision: 0 });
    expect(members.members).toHaveLength(4);
    expect(invitations.invitations).toHaveLength(2);
    loseNext = true;
    await expect(
      adapter.setBudgetSharingMode(context, command),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: command.requestId,
    });
    expect(calls).toEqual([command]);
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_array(
      (SELECT jsonb_build_array(sharing_mode,version) FROM public.budgets WHERE id='${budget}'),
      (SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}'),
      (SELECT count(*) FROM public.invitations WHERE revoked_at IS NOT NULL),
      (SELECT count(*) FROM public.mutation_receipts));`),
      ),
    ).toEqual([["personal", 2], 2, 1, 1]);
    const receipt = await adapter.setBudgetSharingMode(context, command);
    expect(receipt).toMatchObject({
      actorId: context.userId,
      previousMode: "shared",
      mode: "personal",
      budgetVersion: 2,
      scopeRevision: 1,
      removedMembers: 2,
      cancelledInvitations: 1,
    });
    expect(calls).toEqual([command, command]);
    expect(
      (await adapter.listBudgets(context)).budgets.find(
        (row) => row.id === budget,
      ),
    ).toMatchObject({ sharingMode: "personal", version: 2 });
    await expect(
      adapter.readBudgetMembers(context, request),
    ).resolves.toMatchObject({
      budgetVersion: 2,
      scopeRevision: 1,
      members: [
        { userId: id(1), role: "owner" },
        { userId: id(4), role: "owner" },
      ],
    });
    await expect(
      adapter.readBudgetSharingInvitations(context, request),
    ).resolves.toMatchObject({
      budgetVersion: 2,
      scopeRevision: 1,
      invitations: [{ id: id(501), role: "owner" }],
    });
    await expect(
      adapter.setBudgetSharingMode(context, {
        ...command,
        requestId: id(4701),
        mode: "shared",
        expectedVersion: 2,
        expectedScopeRevision: 1,
      }),
    ).resolves.toMatchObject({
      mode: "shared",
      budgetVersion: 3,
      scopeRevision: 2,
      removedMembers: 0,
      cancelledInvitations: 0,
    });
    await database.sql(
      `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(2)}','view');`,
    );
    await expect(
      adapter.setBudgetSharingMode(context, command),
    ).resolves.toEqual(receipt);
    expect(
      (await adapter.listBudgets(context)).budgets.find(
        (row) => row.id === budget,
      ),
    ).toMatchObject({ sharingMode: "shared", version: 3 });
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_array(
      (SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'),
      (SELECT jsonb_build_array(balance,version) FROM public.accounts WHERE id='${id(40)}'),
      (SELECT count(*) FROM public.mutation_receipts));`),
      ),
    ).toEqual(["view", [1234, 1], 2]);
    await database.sql(
      `BEGIN;${claims()}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(4702), budgetId: budget, userId: id(1), role: "edit", expectedVersion: 1 })});COMMIT;`,
    );
    await expect(
      adapter.setBudgetSharingMode(context, command),
    ).rejects.toMatchObject({ code: "denied", requestId: command.requestId });
  } finally {
    scope.clear();
  }
});
