import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { isDataMutation } from "../../packages/core/src/data-operations.js";
import { platformError } from "../../packages/core/src/errors.js";
import type { BudgetSharingModeCommand } from "../../packages/core/src/budget-sharing-mode.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { createBudgetCollection } from "../../packages/platform/src/budget-collection.js";
import { createBrowserBudgetSharingModeJournal } from "../../packages/platform/src/budget-sharing-mode-journal.js";
import { createBudgetSharingModeSession } from "../../packages/platform/src/budget-sharing-mode-session.js";
import { createReadBatches } from "../../packages/platform/src/read-batches.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

let database: DisposableDatabase,
  sequence = 0;
const cleanup: Array<() => void> = [];
beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(fixture);
});
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
afterAll(async () => database?.dispose());

async function setup() {
  const number = ++sequence,
    next = (n: number) => id(48000 + number * 100 + n),
    budgetId = next(0);
  await database.sql(`INSERT INTO public.budgets(id,name,currency,sharing_mode) VALUES('${budgetId}','Synthetic mode ${number}','JPY','shared');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(1)}','owner'),('${budgetId}','${id(2)}','edit'),('${budgetId}','${id(4)}','owner'),('${budgetId}','${id(6)}','view');
    INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email)
      VALUES('${next(1)}','named','${budgetId}','view','${id(1)}','${id(2)}','member@example.test'),
        ('${next(2)}','named','${budgetId}','owner','${id(1)}','${id(6)}','owner@example.test');
    INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${next(3)}','${budgetId}','Synthetic preserved','checking',1234);`);
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: next(4), mode: "hosted" });
  const lost = new Set<string>(),
    readsFailed = new Set<string>(),
    writes: unknown[] = [];
  const names = new Map([
    ["bootstrap", "fn_session_bootstrap"],
    ["budget.list", "fn_budgets_read"],
    ["budget-members.read", "fn_budget_members_read"],
    ["budget-sharing-invitations.read", "fn_budget_sharing_invitations_read"],
    ["budget-sharing-mode.mutate", "fn_budget_sharing_mode_set"],
    ["budget-member.mutate", "fn_budget_member_mutate"],
  ]);
  const data = createDataAdapter({
    scope,
    connection,
    timeoutMs: 30000,
    transport: {
      async execute(call) {
        const name = names.get(call.operation);
        if (!name) throw new Error("Unexpected synthetic operation");
        call.dispatched();
        if (readsFailed.has(call.operation)) throw platformError("retry_later");
        if (call.operation === "budget-sharing-mode.mutate")
          writes.push(call.request);
        // Actual migrated SQL behind the real adapter; Auth and transport are disposable fixtures.
        const output = await database.sql(`\\set QUIET on
        BEGIN;${claims()}
        DO $capture$ DECLARE result jsonb; state text; message text; BEGIN BEGIN
          result:=public.${name}(${name === "fn_session_bootstrap" ? "" : json(call.request)});
          PERFORM set_config('synthetic.mode',jsonb_build_object('ok',true,'value',result)::text,true);
        EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
          PERFORM set_config('synthetic.mode',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
        END; END $capture$; SELECT current_setting('synthetic.mode');COMMIT;`);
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
        if (lost.delete(call.operation))
          throw new Error("Synthetic committed reply lost");
        return reply.value;
      },
    },
  });
  const bootstrap = await data.bootstrap(connection);
  if (bootstrap.state !== "ready")
    throw new Error("Synthetic ready bootstrap required");
  const context = scope.bind(connection, bootstrap),
    lifetime = new AbortController();
  const budgets = createBudgetCollection({
    context,
    lifetime: lifetime.signal,
    data,
    initial: bootstrap.budgets,
    scopeRevision: bootstrap.scopeRevision,
  });
  const storage = memoryStorage(),
    journal = createBrowserBudgetSharingModeJournal(
      storage,
      "a".repeat(20),
      context,
      budgetId,
    ),
    readBatches = createReadBatches();
  const sessions: ReturnType<typeof createBudgetSharingModeSession>[] = [];
  function create() {
    const owner = createBudgetSharingModeSession({
      context,
      lifetime: lifetime.signal,
      budgetId,
      data,
      budgets,
      journal,
      readBatches,
    });
    sessions.push(owner);
    return owner;
  }
  const session = create();
  cleanup.push(() => {
    for (const owner of sessions) owner.dispose();
    budgets.dispose();
    lifetime.abort();
    scope.clear();
  });
  const command = {
    command: "budget-sharing-mode.set",
    requestId: next(10),
    budgetId,
    mode: "personal",
    expectedVersion: 1,
    expectedScopeRevision: 0,
  } satisfies BudgetSharingModeCommand;
  return {
    budgetId,
    next,
    data,
    context,
    budgets,
    journal,
    session,
    create,
    command,
    lost,
    readsFailed,
    writes,
  };
}

it("recovers actual committed intent across reload and does not rewind later grouping or access", async () => {
  const f = await setup();
  await f.session.refresh();
  expect(f.session.getSnapshot()).toMatchObject({
    mode: "shared",
    review: {
      expectedVersion: 1,
      expectedScopeRevision: 0,
      removedMembers: 2,
      cancelledInvitations: 1,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
  f.lost.add("budget-sharing-mode.mutate");
  await expect(f.session.set(f.command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.session.getSnapshot()).toMatchObject({
    mode: "personal",
    pending: [{ status: "uncertain" }],
    review: {
      removedMembers: 0,
      cancelledInvitations: 0,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
  expect(f.journal.read()).toEqual([f.command]);
  f.session.dispose();
  const replacement = f.create();
  await replacement.refresh();
  expect(f.writes).toEqual([f.command]);
  await f.data.setBudgetSharingMode(f.context, {
    ...f.command,
    requestId: f.next(11),
    mode: "shared",
    expectedVersion: 2,
    expectedScopeRevision: 1,
  });
  // Seed a later independent grant with its budget revision, then replay the earlier receipt.
  await database.sql(`BEGIN; INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${f.budgetId}','${id(2)}','view');
    UPDATE public.scope_revisions SET revision=revision+1 WHERE kind='budget' AND id='${f.budgetId}'; COMMIT;`);
  const historical = await replacement.retry(f.command.requestId);
  expect(historical).toMatchObject({
    mode: "personal",
    budgetVersion: 2,
    scopeRevision: 1,
    removedMembers: 2,
    cancelledInvitations: 1,
  });
  expect(replacement.getSnapshot()).toMatchObject({
    mode: "shared",
    pending: [],
    review: {
      expectedVersion: 3,
      expectedScopeRevision: 3,
      removedMembers: 1,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
  expect(f.journal.read()).toEqual([]);
  expect(f.writes[2]).toEqual(f.command);
  expect(
    JSON.parse(
      await database.sql(`SELECT jsonb_build_array(
    (SELECT role FROM public.budget_access WHERE budget_id='${f.budgetId}' AND user_id='${id(2)}'),
    (SELECT jsonb_build_array(balance,version) FROM public.accounts WHERE id='${f.next(3)}'),
    (SELECT count(*) FROM public.mutation_receipts WHERE scope_kind='budget' AND scope_id='${f.budgetId}'));`),
    ),
  ).toEqual(["view", [1234, 1], 2]);
});

it("reports an actual reviewed-scope conflict, confirms a write despite read failure, and permits a true no-op", async () => {
  const f = await setup();
  await f.session.refresh();
  await f.data.mutateBudgetMember(f.context, {
    command: "budget-member.role.set",
    requestId: f.next(12),
    budgetId: f.budgetId,
    userId: id(2),
    role: "view",
    expectedVersion: 1,
  });
  await expect(f.session.set(f.command)).rejects.toMatchObject({
    code: "version_conflict",
  });
  expect(f.session.getSnapshot()).toMatchObject({
    pending: [],
    conflicts: [{ command: f.command }],
    review: { expectedScopeRevision: 1, removedMembers: 2, retainedOwners: 2 },
  });
  f.session.dismissConflict(f.command.requestId);
  f.readsFailed.add("budget-members.read");
  const receipt = await f.session.set({
    ...f.command,
    requestId: f.next(13),
    expectedScopeRevision: 1,
  });
  expect(receipt).toMatchObject({
    mode: "personal",
    budgetVersion: 2,
    scopeRevision: 2,
    removedMembers: 2,
    cancelledInvitations: 1,
  });
  expect(f.session.getSnapshot()).toMatchObject({
    status: "error",
    pending: [],
    review: null,
    refreshError: { code: "retry_later" },
  });
  expect(f.journal.read()).toEqual([]);
  f.readsFailed.clear();
  await f.session.refresh();
  expect(f.writes).toHaveLength(2);
  await expect(
    f.session.set({
      ...f.command,
      requestId: f.next(14),
      expectedVersion: 2,
      expectedScopeRevision: 2,
    }),
  ).resolves.toMatchObject({
    previousMode: "personal",
    mode: "personal",
    budgetVersion: 2,
    scopeRevision: 3,
    removedMembers: 0,
    cancelledInvitations: 0,
  });
  expect(f.session.getSnapshot().review).toMatchObject({
    expectedVersion: 2,
    expectedScopeRevision: 3,
  });
});

it("keeps the original uncertain intent when current ownership is lost before exact retry", async () => {
  const f = await setup();
  await f.session.refresh();
  f.lost.add("budget-sharing-mode.mutate");
  await expect(f.session.set(f.command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await database.sql(
    `BEGIN;${claims()}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: f.next(15), budgetId: f.budgetId, userId: id(1), role: "edit", expectedVersion: 1 })});COMMIT;`,
  );
  await expect(f.session.retry(f.command.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.session.getSnapshot()).toMatchObject({
    status: "denied",
    mode: null,
    review: null,
    pending: [
      {
        command: f.command,
        status: "uncertain",
        retryError: { code: "denied" },
      },
    ],
  });
  expect(f.journal.read()).toEqual([f.command]);
  expect(
    await database.sql(
      `SELECT count(*) FROM public.mutation_receipts WHERE request_id='${f.command.requestId}';`,
    ),
  ).toBe("1");
});
