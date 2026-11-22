import { readFileSync } from "node:fs";
import { z } from "zod";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { createBudgetCollection } from "../../packages/platform/src/budget-collection.js";
import { createBudgetSharingSession } from "../../packages/platform/src/budget-sharing-session.js";
import { createReadBatches } from "../../packages/platform/src/read-batches.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { isDataMutation } from "../../packages/core/src/data-operations.js";
import { budgetSharingModeCommandSchema } from "../../packages/core/src/budget-sharing-mode.js";
import { platformError } from "../../packages/core/src/errors.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json } from "./mutation-fixture.js";

let database: DisposableDatabase;
let sequence = 0;
const cleanup: Array<() => void> = [];
beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(fixture);
  await database.sql(`UPDATE auth.users SET email='owner@example.invalid' WHERE id='${id(1)}';
    INSERT INTO auth.users(id,email) VALUES('${id(7)}','recipient@example.invalid');
    INSERT INTO auth.sessions(id,user_id) VALUES('${id(107)}','${id(7)}');
    INSERT INTO public.instance_members(user_id,role) VALUES('${id(7)}','member');`);
});
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
afterAll(async () => {
  if (database) await database.dispose();
});
const rpc = async (
  name: string,
  command: unknown,
  actor = 1,
): Promise<unknown> => {
  if (
    !/^fn_budget_(member_mutate|invitation_issue|invitation_cancel)$/.test(name)
  )
    throw new Error("Unexpected synthetic command");
  const output = await database.sql(`\\set QUIET on
    BEGIN;${claims(actor)}SELECT public.${name}(${json(command)});COMMIT;`);
  return JSON.parse(output.split("\n").at(-1) ?? "");
};
async function setup() {
  const number = ++sequence,
    budgetId = id(31000 + number),
    next = (n: number) => id(32000 + number * 100 + n);
  await database.sql(`INSERT INTO public.budgets(id,name,currency,sharing_mode) VALUES('${budgetId}','Synthetic sharing ${number}','USD','shared');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(1)}','owner'),('${budgetId}','${id(2)}','edit'),('${budgetId}','${id(4)}','owner'),('${budgetId}','${id(6)}','view');`);
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: next(0), mode: "hosted" });
  const lost = new Set<string>(),
    readsFailed = new Set<string>(),
    calls: string[] = [];
  const names = new Map([
    ["bootstrap", "fn_session_bootstrap"],
    ["bootstrap.refresh", "fn_session_bootstrap"],
    ["budget.list", "fn_budgets_read"],
    ["budget-members.read", "fn_budget_members_read"],
    ["budget-sharing-invitations.read", "fn_budget_sharing_invitations_read"],
    ["budget-member.mutate", "fn_budget_member_mutate"],
    ["budget-sharing-mode.mutate", "fn_budget_sharing_mode_set"],
    ["budget-invitation-issue.mutate", "fn_budget_invitation_issue"],
    ["budget-invitation-role.mutate", "fn_budget_invitation_role_set"],
    ["budget-invitation-bind.mutate", "fn_budget_invitation_bind"],
    ["budget-invitation-cancel.mutate", "fn_budget_invitation_cancel"],
    ["changes.read", "fn_changes_read"],
  ]);
  const data = createDataAdapter({
    connection,
    scope,
    timeoutMs: 30000,
    transport: {
      async execute(call) {
        const name = names.get(call.operation);
        if (!name) throw new Error("Unexpected synthetic sharing operation");
        calls.push(call.operation);
        call.dispatched();
        if (readsFailed.has(call.operation)) throw platformError("retry_later");
        const output = await database.sql(`\\set QUIET on
        BEGIN;${claims()}
        DO $capture$ DECLARE result jsonb; state text; message text; BEGIN BEGIN
          result := public.${name}(${name === "fn_session_bootstrap" ? "" : json(call.request)});
          PERFORM set_config('synthetic.sharing',jsonb_build_object('ok',true,'value',result)::text,true);
        EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE, message=MESSAGE_TEXT;
          PERFORM set_config('synthetic.sharing',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
        END; END $capture$; SELECT current_setting('synthetic.sharing');COMMIT;`);
        const response = z
          .discriminatedUnion("ok", [
            z.object({ ok: z.literal(true), value: z.unknown() }),
            z.object({ ok: z.literal(false), error: z.unknown() }),
          ])
          .parse(JSON.parse(output.split("\n").at(-1) ?? ""));
        if (!response.ok)
          throw databaseFailure(response.error, {
            authority: "user",
            operation: isDataMutation(call.operation) ? "mutation" : "read",
          });
        const intent = z
          .object({ requestId: z.string().uuid() })
          .safeParse(call.request);
        if (
          isDataMutation(call.operation) &&
          intent.success &&
          lost.delete(intent.data.requestId)
        )
          throw new Error("Synthetic committed sharing reply lost");
        return response.value;
      },
    },
  });
  const bootstrap = await data.bootstrap(connection);
  if (bootstrap.state !== "ready")
    throw new Error("Synthetic ready bootstrap required");
  const context = scope.bind(connection, bootstrap),
    lifetime = new AbortController(),
    storage = memoryStorage();
  const budgets = createBudgetCollection({
    context,
    lifetime: lifetime.signal,
    data,
    initial: bootstrap.budgets,
    scopeRevision: bootstrap.scopeRevision,
  });
  const invalidations: unknown[] = [];
  const options = {
    context,
    lifetime: lifetime.signal,
    projectReference: "a".repeat(20),
    storage,
    data,
    budgets,
    readBatches: createReadBatches(),
    invalidated: (error: unknown) => {
      invalidations.push(error);
    },
  };
  const sharing = createBudgetSharingSession(options),
    owner = sharing.forBudget(budgetId);
  cleanup.push(() => {
    sharing.dispose();
    budgets.dispose();
    lifetime.abort();
    scope.clear();
  });
  return {
    budgetId,
    next,
    data,
    context,
    budgets,
    sharing,
    owner,
    options,
    lost,
    readsFailed,
    calls,
    storage,
    invalidations,
  };
}
async function issue(
  f: Awaited<ReturnType<typeof setup>>,
  email = "recipient@example.invalid",
) {
  const receipt = await f.owner.invitations.mutate({
    command: "budget-invitation.issue",
    requestId: f.next(1),
    budgetId: f.budgetId,
    email,
    role: "view",
  });
  if (receipt.command !== "budget-invitation.issue")
    throw new Error("Synthetic issue receipt required");
  return receipt;
}

it("reconciles named issuance, explicit binding, offered role and accepted member role from committed SQL", async () => {
  const f = await setup();
  await f.owner.refresh();
  const issued = await issue(f, "unbound-sharing@example.invalid");
  expect(issued.recipientId).toBeNull();
  expect(f.owner.cancellations.getSnapshot().rows[0]?.id).toBe(
    issued.invitationId,
  );
  await database.sql(
    `INSERT INTO auth.users(id,email) VALUES('${id(8)}','unbound-sharing@example.invalid');INSERT INTO public.instance_members(user_id,role) VALUES('${id(8)}','member');`,
  );
  const bound = await f.owner.invitations.mutate({
    command: "budget-invitation.bind",
    requestId: f.next(2),
    budgetId: f.budgetId,
    invitationId: issued.invitationId,
    expectedVersion: 1,
  });
  expect(bound).toMatchObject({ recipientId: id(8), invitationVersion: 2 });
  const offered = await f.owner.invitations.mutate({
    command: "budget-invitation.role.set",
    requestId: f.next(3),
    budgetId: f.budgetId,
    invitationId: issued.invitationId,
    expectedVersion: 2,
    role: "owner",
  });
  expect(f.owner.cancellations.getSnapshot().rows[0]).toMatchObject({
    role: "owner",
    recipientId: id(8),
    version: 3,
  });
  expect(
    f.owner.members.getSnapshot().rows.some((row) => row.userId === id(8)),
  ).toBe(false);
  const member = await f.owner.members.mutate({
    command: "budget-member.role.set",
    requestId: f.next(4),
    budgetId: f.budgetId,
    userId: id(2),
    expectedVersion: 1,
    role: "view",
  });
  expect(member.scopeRevision).toBeGreaterThan(offered.scopeRevision);
  expect(f.owner.invitations.getSnapshot().sharing?.scopeRevision).toBe(
    member.scopeRevision,
  );
  expect(f.owner.cancellations.getSnapshot().sharing?.scopeRevision).toBe(
    member.scopeRevision,
  );
  expect(
    f.owner.members.getSnapshot().rows.find((row) => row.userId === id(2))
      ?.role,
  ).toBe("view");
  expect(f.storage.length).toBe(0);
});

it("recovers a lost cancellation after replacement without removing the new invitation", async () => {
  const f = await setup();
  await f.owner.refresh();
  const issued = await issue(f);
  const command = {
    command: "budget-invitation.cancel",
    requestId: f.next(2),
    budgetId: f.budgetId,
    invitationId: issued.invitationId,
    expectedVersion: 1,
  };
  f.lost.add(command.requestId);
  await expect(f.owner.cancellations.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  f.sharing.dispose();
  const replacement = await rpc(
    "fn_budget_invitation_issue",
    {
      command: "budget-invitation.issue",
      requestId: f.next(3),
      budgetId: f.budgetId,
      email: "recipient@example.invalid",
      role: "edit",
    },
    4,
  );
  const replacementId = z
    .object({ invitationId: z.string().uuid() })
    .parse(replacement).invitationId;
  const resumed = createBudgetSharingSession(f.options);
  cleanup.push(() => resumed.dispose());
  const owner = resumed.forBudget(f.budgetId);
  expect(owner.cancellations.getSnapshot().pending).toMatchObject([
    { command, status: "uncertain" },
  ]);
  await owner.refresh();
  await expect(
    owner.cancellations.retry(command.requestId),
  ).resolves.toMatchObject({
    invitationId: issued.invitationId,
    invitationVersion: 2,
  });
  expect(owner.invitations.getSnapshot().rows).toMatchObject([
    { id: replacementId, role: "edit", version: 1 },
  ]);
  expect(owner.cancellations.getSnapshot().rows).toMatchObject([
    { id: replacementId },
  ]);
  const count = await database.sql(
    `SELECT count(*) FROM public.mutation_receipts WHERE actor_id='${id(1)}' AND request_id='${command.requestId}';`,
  );
  expect(Number(count)).toBe(1);
  expect(f.storage.length).toBe(0);
});

it("replays an unknown self-demotion receipt after later removal without restoring access", async () => {
  const f = await setup();
  await f.owner.refresh();
  await issue(f);
  const command = {
    command: "budget-member.role.set",
    requestId: f.next(2),
    budgetId: f.budgetId,
    userId: id(1),
    expectedVersion: 1,
    role: "view",
  };
  f.lost.add(command.requestId);
  await expect(f.owner.members.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.owner.members.getSnapshot().rows).toEqual([]);
  expect(f.owner.invitations.getSnapshot().rows).toEqual([]);
  await rpc(
    "fn_budget_member_mutate",
    {
      command: "budget-member.remove",
      requestId: f.next(3),
      budgetId: f.budgetId,
      userId: id(1),
      expectedVersion: 2,
    },
    4,
  );
  f.sharing.dispose();
  const resumed = createBudgetSharingSession(f.options);
  cleanup.push(() => resumed.dispose());
  const owner = resumed.forBudget(f.budgetId);
  await expect(owner.members.retry(command.requestId)).resolves.toMatchObject({
    requestId: command.requestId,
    role: "view",
    memberVersion: 2,
  });
  expect(owner.members.getSnapshot()).toMatchObject({
    permission: null,
    rows: [],
    pending: [],
  });
  expect(owner.invitations.getSnapshot().rows).toEqual([]);
  expect(
    f.budgets.getSnapshot().rows.some((row) => row.id === f.budgetId),
  ).toBe(false);
  expect(
    Number(
      await database.sql(
        `SELECT count(*) FROM public.budget_access WHERE budget_id='${f.budgetId}' AND user_id='${id(1)}';`,
      ),
    ),
  ).toBe(0);
  expect(f.invalidations).toEqual([]);
  expect(f.storage.length).toBe(0);
});

it("preserves co-owner and last-owner protection through composed member actions", async () => {
  const f = await setup();
  await f.owner.refresh();
  await expect(
    f.owner.members.mutate({
      command: "budget-member.remove",
      requestId: f.next(1),
      budgetId: f.budgetId,
      userId: id(4),
      expectedVersion: 1,
    }),
  ).rejects.toMatchObject({ code: "denied" });
  await rpc(
    "fn_budget_member_mutate",
    {
      command: "budget-member.role.set",
      requestId: f.next(3),
      budgetId: f.budgetId,
      userId: id(4),
      expectedVersion: 1,
      role: "view",
    },
    4,
  );
  await f.owner.refresh();
  await expect(
    f.owner.members.mutate({
      command: "budget-member.role.set",
      requestId: f.next(2),
      budgetId: f.budgetId,
      userId: id(1),
      expectedVersion: 1,
      role: "view",
    }),
  ).rejects.toMatchObject({ code: "dependency_conflict" });
  expect(
    f.owner.members.getSnapshot().rows.find((row) => row.userId === id(1))
      ?.role,
  ).toBe("owner");
  expect(f.storage.length).toBe(0);
  expect(f.invalidations).toEqual([]);
});

it("keeps a committed cancellation distinct from a failed current sharing read", async () => {
  const f = await setup();
  await f.owner.refresh();
  const issued = await issue(f);
  f.readsFailed.add("budget-sharing-invitations.read");
  await expect(
    f.owner.cancellations.mutate({
      command: "budget-invitation.cancel",
      requestId: f.next(2),
      budgetId: f.budgetId,
      invitationId: issued.invitationId,
      expectedVersion: 1,
    }),
  ).resolves.toMatchObject({ invitationVersion: 2 });
  expect(f.owner.cancellations.getSnapshot()).toMatchObject({
    pending: [],
    rows: [],
    refreshError: { code: "retry_later" },
  });
  expect(f.storage.length).toBe(0);
  f.readsFailed.clear();
  await f.owner.refresh();
  expect(f.owner.cancellations.getSnapshot()).toMatchObject({
    rows: [],
    refreshError: null,
  });
});

it("reconciles actual Personal cleanup across mode, members and both invitation views", async () => {
  const f = await setup();
  await f.owner.refresh();
  await issue(f, "ordinary-mode@example.invalid");
  await f.owner.invitations.mutate({
    command: "budget-invitation.issue",
    requestId: f.next(30),
    budgetId: f.budgetId,
    email: "owner-mode@example.invalid",
    role: "owner",
  });
  expect(f.owner.mode.getSnapshot().review).toMatchObject({
    expectedScopeRevision: 2,
    removedMembers: 2,
    cancelledInvitations: 1,
    retainedOwners: 2,
    retainedOwnerInvitations: 1,
  });
  const receipt = await f.owner.mode.set({
    command: "budget-sharing-mode.set",
    requestId: f.next(31),
    budgetId: f.budgetId,
    mode: "personal",
    expectedVersion: 1,
    expectedScopeRevision: 2,
  });
  expect(receipt).toMatchObject({
    budgetVersion: 2,
    scopeRevision: 3,
    removedMembers: 2,
    cancelledInvitations: 1,
  });
  expect(f.owner.mode.getSnapshot()).toMatchObject({
    mode: "personal",
    pending: [],
    review: {
      expectedScopeRevision: 3,
      removedMembers: 0,
      cancelledInvitations: 0,
    },
  });
  expect(f.owner.members.getSnapshot().rows.map((row) => row.role)).toEqual([
    "owner",
    "owner",
  ]);
  for (const child of [f.owner.invitations, f.owner.cancellations]) {
    expect(child.getSnapshot().rows.map((row) => row.role)).toEqual(["owner"]);
    expect(child.getSnapshot().sharing?.scopeRevision).toBe(3);
  }
  expect(f.owner.revision()).toBe(3);
  expect(f.storage.length).toBe(0);
  expect(f.invalidations).toEqual([]);
});

it("recovers an actual lost mode receipt through sharing replacement and retains later current grouping", async () => {
  const f = await setup();
  await f.owner.refresh();
  const command = budgetSharingModeCommandSchema.parse({
    command: "budget-sharing-mode.set",
    requestId: f.next(31),
    budgetId: f.budgetId,
    mode: "personal",
    expectedVersion: 1,
    expectedScopeRevision: 0,
  });
  f.lost.add(command.requestId);
  await expect(f.owner.mode.set(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.sharing.dispose();
  const replacement = createBudgetSharingSession(f.options);
  cleanup.push(replacement.dispose);
  const owner = replacement.forBudget(f.budgetId);
  await owner.refresh();
  expect(
    f.calls.filter((name) => name === "budget-sharing-mode.mutate"),
  ).toHaveLength(1);
  await f.data.setBudgetSharingMode(f.context, {
    ...command,
    requestId: f.next(32),
    mode: "shared",
    expectedVersion: 2,
    expectedScopeRevision: 1,
  });
  await owner.mode.retry(command.requestId);
  expect(owner.mode.getSnapshot()).toMatchObject({
    mode: "shared",
    pending: [],
    review: { expectedVersion: 3, expectedScopeRevision: 2, retainedOwners: 2 },
  });
  expect(owner.members.getSnapshot().roster?.scopeRevision).toBe(2);
  expect(f.storage.length).toBe(0);
  expect(
    f.calls.filter((name) => name === "budget-sharing-mode.mutate"),
  ).toHaveLength(3);
});
