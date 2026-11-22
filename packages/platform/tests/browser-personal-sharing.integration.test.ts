import { afterEach, expect, it, vi } from "vitest";
import { browserPersonalSharingFixture } from "./browser-personal-sharing-fixture.js";
import { responseCommand } from "./budget-invitation-response-fixture.js";
import { blockRemove } from "./invitation-blocks-fixture.js";
import {
  authResponse,
  browserConnection,
  browserOrigin,
  deferredAuth,
} from "./browser-auth-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
import { responseInboxFixture } from "./budget-invitation-response-session-fixture.js";

const fixtures: ReturnType<typeof browserPersonalSharingFixture>[] = [];
function setup(
  options: Parameters<typeof browserPersonalSharingFixture>[0] = {},
) {
  const f = browserPersonalSharingFixture(options);
  fixtures.push(f);
  return f;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});

it("constructs optional sharing without another bootstrap prerequisite and preserves owners across refresh", async () => {
  const f = setup();
  await f.start();
  const owner = f.controller.ready().personalSharing;
  if (!owner) throw new Error("Synthetic sharing capability required");
  expect(owner.invitations.getSnapshot().status).toBe("idle");
  expect(owner.blocks.getSnapshot().status).toBe("idle");
  expect(
    f.fetch.mock.calls.filter(([url]) =>
      /fn_(pending_budget_invitations|invitation_blocks)_read/.test(url),
    ),
  ).toHaveLength(0);
  await owner.invitations.refresh();
  await owner.blocks.refresh();
  await f.controller.refresh();
  expect(f.controller.ready().personalSharing).toBe(owner);
  expect(owner.invitations.getSnapshot().rows).toHaveLength(1);
  expect(owner.blocks.getSnapshot().rows).toHaveLength(1);
});

it("keeps the existing ready capability available without durable sharing storage", async () => {
  const f = setup({ missingStorage: true });
  await f.start();
  expect(f.controller.ready().personalSharing).toBeUndefined();
  expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
});

it("refreshes current budget access after a committed acceptance", async () => {
  const f = setup();
  await f.start();
  const ready = f.controller.ready(),
    owner = ready.personalSharing;
  if (!owner) throw new Error("Synthetic sharing capability required");
  await owner.invitations.refresh();
  await owner.blocks.refresh();
  await expect(
    owner.invitations.respond(responseCommand),
  ).resolves.toMatchObject({ action: "accept", scopeRevision: 5 });
  expect(ready.budgets.getSnapshot().rows.map((row) => row.id)).toContain(
    responseCommand.budgetId,
  );
  expect(owner.invitations.getSnapshot().rows).toEqual([]);
  expect(owner.blocks.getSnapshot().listing?.scopeRevision).toBe(5);
  expect(f.mutationStorage.length).toBe(0);
});

it("retains unknown response and block intent through real sign-out and fresh sign-in", async () => {
  const f = setup();
  await f.start();
  const owner = f.controller.ready().personalSharing;
  if (!owner) throw new Error("Synthetic sharing capability required");
  await owner.invitations.refresh();
  await owner.blocks.refresh();
  f.server.lostResponse = true;
  f.server.lostBlock = true;
  await expect(
    owner.invitations.respond(responseCommand),
  ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  await expect(owner.blocks.mutate(blockRemove)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.server.responseCalls).toBe(1);
  expect(f.server.blockCalls).toBe(1);
  expect(f.mutationStorage.length).toBe(2);
  await f.controller.signOut();
  expect(owner.invitations.getSnapshot()).toMatchObject({
    closed: true,
    inbox: null,
    pending: [],
  });
  expect(owner.blocks.getSnapshot()).toMatchObject({
    closed: true,
    listing: null,
    pending: [],
  });
  await f.signIn();
  const current = f.controller.ready().personalSharing;
  if (!current) throw new Error("Synthetic sharing capability required");
  expect(current).not.toBe(owner);
  expect(current.invitations.getSnapshot().pending).toMatchObject([
    { command: responseCommand, status: "uncertain" },
  ]);
  expect(current.blocks.getSnapshot().pending).toMatchObject([
    { command: blockRemove, status: "uncertain" },
  ]);
  expect(f.server.responseCalls).toBe(1);
  expect(f.server.blockCalls).toBe(1);
  await current.invitations.retry(responseCommand.requestId);
  await current.blocks.retry(blockRemove.requestId);
  expect(f.server.responseCalls).toBe(2);
  expect(f.server.blockCalls).toBe(2);
  expect(f.receipts.size).toBe(2);
  expect(f.mutationStorage.length).toBe(0);
});

it.each(["sign-out", "switch"] as const)(
  "fences a held private inbox after %s",
  async (action) => {
    const f = setup();
    await f.start();
    const owner = f.controller.ready().personalSharing;
    if (!owner) throw new Error("Synthetic sharing capability required");
    const held = deferredAuth<Response>();
    f.overrides.set("fn_pending_budget_invitations_read", () => held.promise);
    const pending = owner.invitations.refresh().catch((error) => error);
    await vi.waitFor(() =>
      expect(
        f.fetch.mock.calls.some(([url]) =>
          url.endsWith("fn_pending_budget_invitations_read"),
        ),
      ).toBe(true),
    );
    if (action === "sign-out") await f.controller.signOut();
    else
      f.controller.select({
        ...browserConnection,
        id: "00000000-0000-4000-8000-000000000099",
        projectReference: "b".repeat(20),
      });
    expect(await pending).toMatchObject({ code: "cancelled" });
    held.resolve(
      authResponse(
        browserOrigin + "/rest/v1/rpc/fn_pending_budget_invitations_read",
        { ...responseInboxFixture(), scopeRevision: 4 },
      ),
    );
    expect(owner.invitations.getSnapshot()).toMatchObject({
      closed: true,
      inbox: null,
      rows: [],
    });
    expect(owner.blocks.getSnapshot().closed).toBe(true);
  },
);

it.each(["fn_pending_budget_invitations_read", "fn_invitation_blocks_read"])(
  "retires all data after membership loss from %s",
  async (name) => {
    const f = setup();
    await f.start();
    const ready = f.controller.ready(),
      owner = ready.personalSharing;
    if (!owner) throw new Error("Synthetic sharing capability required");
    f.overrides.set(name, (url) =>
      authResponse(
        url,
        { code: "42501", message: "EB_MEMBERSHIP_REQUIRED" },
        403,
      ),
    );
    const operation =
      name === "fn_pending_budget_invitations_read"
        ? owner.invitations.refresh()
        : owner.blocks.refresh();
    await expect(operation).rejects.toMatchObject({ code: "cancelled" });
    expect(f.controller.getSnapshot()).toMatchObject({
      status: "auth-error",
      error: { code: "membership_required" },
    });
    expect(ready.budgets.getSnapshot().rows).toEqual([]);
    expect(owner.invitations.getSnapshot().closed).toBe(true);
    expect(owner.blocks.getSnapshot().closed).toBe(true);
  },
);

it("keeps the browser session ready after an optional transient sharing read failure", async () => {
  const f = setup();
  await f.start();
  const owner = f.controller.ready().personalSharing;
  if (!owner) throw new Error("Synthetic sharing capability required");
  f.overrides.set("fn_pending_budget_invitations_read", () => {
    throw new Error("Synthetic offline read");
  });
  await expect(owner.invitations.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.controller.getSnapshot().status).toBe("ready");
  expect(f.controller.ready().personalSharing).toBe(owner);
  expect(owner.invitations.getSnapshot()).toMatchObject({
    status: "error",
    inbox: null,
  });
  f.overrides.delete("fn_pending_budget_invitations_read");
  await owner.invitations.refresh();
  expect(owner.invitations.getSnapshot().rows).toHaveLength(1);
});

it.each(["budget", "settings"] as const)(
  "reconciles both observed private capabilities after a %s hint without nested scheduling",
  async (kind) => {
    const f = setup({ realtime: true });
    await f.start();
    const ready = f.controller.ready(),
      owner = ready.personalSharing;
    if (!owner) throw new Error("Synthetic sharing capability required");
    await expect.poll(() => ready.convergence?.getSnapshot().revision).toBe(4);
    await expect.poll(() => ready.budgets.getSnapshot().readGeneration).toBe(1);
    await owner.invitations.refresh();
    await owner.blocks.refresh();
    const held = deferredAuth<void>(),
      started = new Set<string>();
    for (const name of [
      "fn_pending_budget_invitations_read",
      "fn_invitation_blocks_read",
    ]) {
      f.overrides.set(name, async (url, init) => {
        started.add(name);
        await held.promise;
        return f.execute(url, init);
      });
    }
    f.server.offer = false;
    f.server.blocked = false;
    f.server.revision = 5;
    f.broadcast(kind);
    await vi.waitFor(() => expect(started.size).toBe(2));
    expect(f.controller.getSnapshot().status).toBe("ready");
    held.resolve();
    await expect.poll(() => ready.convergence?.getSnapshot().revision).toBe(5);
    expect(owner.invitations.getSnapshot()).toMatchObject({
      status: "ready",
      rows: [],
      inbox: { scopeRevision: 5 },
    });
    expect(owner.blocks.getSnapshot()).toMatchObject({
      status: "ready",
      rows: [],
      listing: { scopeRevision: 5 },
    });
    expect(f.controller.ready().personalSharing).toBe(owner);
  },
);
