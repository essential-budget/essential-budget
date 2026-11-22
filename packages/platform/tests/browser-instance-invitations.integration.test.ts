import { afterEach, expect, it, vi } from "vitest";
import { browserInstanceInvitationsFixture } from "./browser-instance-invitations-fixture.js";
import {
  authResponse,
  browserConnection,
  browserOrigin,
  deferredAuth,
} from "./browser-auth-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
import { instanceInvitationsId as id } from "./instance-invitations-fixture.js";

const fixtures: ReturnType<typeof browserInstanceInvitationsFixture>[] = [];
function setup(
  options: Parameters<typeof browserInstanceInvitationsFixture>[0] = {},
) {
  const f = browserInstanceInvitationsFixture(options);
  fixtures.push(f);
  return f;
}
function owner(f: ReturnType<typeof setup>) {
  const value = f.controller.ready().instanceInvitations;
  if (!value) throw new Error("Synthetic administration capability required");
  return value;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
const now = "2026-11-16T00:00:00.000Z";
it("creates lazy administration and preserves it across an unchanged bootstrap", async () => {
  const f = setup();
  await f.start();
  const current = owner(f);
  expect(current.getSnapshot().status).toBe("idle");
  expect(
    f.fetch.mock.calls.filter(([url]) =>
      url.includes("fn_instance_invitation"),
    ),
  ).toHaveLength(0);
  await current.refresh();
  await f.controller.refresh();
  expect(owner(f)).toBe(current);
  expect(current.getSnapshot().invitations?.items).toHaveLength(1);
});
it.each(["member", "storage"] as const)(
  "omits administration without current %s eligibility",
  async (kind) => {
    const f = setup({ missingStorage: kind === "storage" });
    if (kind === "member") f.setRole("member");
    await f.start();
    expect(f.controller.ready().instanceInvitations).toBeUndefined();
    expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
    expect(
      f.fetch.mock.calls.filter(([url]) =>
        url.includes("fn_instance_invitation"),
      ),
    ).toHaveLength(0);
  },
);
it("retires raw material on role loss while preserving ordinary member access and creates a fresh owner on elevation", async () => {
  const f = setup();
  await f.start();
  const current = owner(f),
    budgets = f.controller.ready().budgets;
  await current.refresh();
  await current.issue(id(3200));
  expect(current.linkMaterial(id(3200), now).token).toMatch(/^[0-9a-f]{64}$/);
  f.setRole("member");
  await f.controller.refresh();
  expect(f.controller.ready().instanceInvitations).toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(budgets.getSnapshot().rows).toHaveLength(1);
  expect(current.getSnapshot()).toMatchObject({
    status: "closed",
    outcomes: [],
    pending: [],
  });
  f.setRole("administrator");
  await f.controller.refresh();
  const next = owner(f);
  expect(next).not.toBe(current);
  expect(next.getSnapshot().status).toBe("idle");
  expect(() => next.linkMaterial(id(3200), now)).toThrow();
});
it("rechecks bootstrap after an administration denial without revoking ordinary membership", async () => {
  const f = setup();
  await f.start();
  const current = owner(f),
    budgets = f.controller.ready().budgets;
  await current.refresh();
  f.setRole("member");
  await expect(current.refresh()).rejects.toMatchObject({ code: "denied" });
  await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
  expect(f.controller.ready().instanceInvitations).toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(budgets.getSnapshot().rows).toHaveLength(1);
  expect(current.getSnapshot().status).toBe("closed");
});
it.each(["EB_MEMBERSHIP_REQUIRED", "EB_UNAUTHENTICATED"])(
  "retires all private capabilities after %s",
  async (message) => {
    const f = setup();
    await f.start();
    const current = owner(f),
      ready = f.controller.ready();
    f.overrides.set("fn_instance_invitations_read", (url) =>
      authResponse(url, { code: "42501", message }, 403),
    );
    await expect(current.refresh()).rejects.toMatchObject({
      code:
        message === "EB_MEMBERSHIP_REQUIRED"
          ? "membership_required"
          : "unauthenticated",
    });
    expect(f.controller.getSnapshot().status).toBe("auth-error");
    expect(current.getSnapshot().status).toBe("closed");
    expect(ready.budgets.getSnapshot().rows).toEqual([]);
    expect(() => f.controller.ready()).toThrow();
  },
);
it("reconciles the same lost issue after sign-out without storing or regenerating its token", async () => {
  const f = setup();
  await f.start();
  const current = owner(f);
  await current.refresh();
  f.loseInvitationReply();
  await expect(current.issue(id(3200))).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.invitationCalls).toHaveLength(1);
  expect(f.mutationStorage.length).toBe(1);
  await f.controller.signOut();
  expect(current.getSnapshot().status).toBe("closed");
  await f.signIn();
  const next = owner(f);
  expect(next.getSnapshot().pending).toMatchObject([
    { requestId: id(3200), status: "uncertain" },
  ]);
  expect(f.invitationCalls).toHaveLength(1);
  await next.retry(id(3200));
  expect(f.invitationCalls).toEqual([
    f.invitationCalls[0],
    f.invitationCalls[0],
  ]);
  expect(f.invitationReceipts.size).toBe(1);
  expect(next.getSnapshot().outcomes).toMatchObject([{ hasToken: false }]);
  expect(() => next.linkMaterial(id(3200), now)).toThrow();
  expect(f.mutationStorage.length).toBe(0);
});
it.each(["sign-out", "switch"] as const)(
  "suppresses held invitation reads after %s",
  async (action) => {
    const f = setup();
    await f.start();
    const current = owner(f),
      held = deferredAuth<Response>();
    f.overrides.set("fn_instance_invitations_read", () => held.promise);
    const pending = current.refresh(),
      outcome = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() =>
      expect(
        f.fetch.mock.calls.some(([url]) =>
          url.endsWith("fn_instance_invitations_read"),
        ),
      ).toBe(true),
    );
    if (action === "sign-out") await f.controller.signOut();
    else
      f.controller.select({
        ...browserConnection,
        id: id(99),
        projectReference: "b".repeat(20),
      });
    await outcome;
    held.resolve(
      authResponse(
        browserOrigin + "/rest/v1/rpc/fn_instance_invitations_read",
        f.invitationPage(),
      ),
    );
    expect(current.getSnapshot()).toMatchObject({
      status: "closed",
      invitations: null,
    });
  },
);
it("keeps independent observed notification and sharing reads progressing after an invitation failure", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const ready = f.controller.ready(),
    current = owner(f);
  await current.refresh();
  await ready.notifications!.refresh();
  await ready.personalSharing!.invitations.refresh();
  f.overrides.set("fn_instance_invitations_read", () => {
    throw new Error("Synthetic offline read");
  });
  f.server.revision = 5;
  f.broadcast();
  await expect
    .poll(() => ready.notifications!.getSnapshot().inbox?.scopeRevision)
    .toBe(5);
  await expect
    .poll(
      () =>
        ready.personalSharing!.invitations.getSnapshot().inbox?.scopeRevision,
    )
    .toBe(5);
  expect(current.getSnapshot().status).toBe("error");
  expect(f.controller.getSnapshot().status).toBe("ready");
  f.overrides.delete("fn_instance_invitations_read");
});
it("routes hints to the current role owner and keeps closed history unobserved", async () => {
  const f = setup({ realtime: true });
  f.setRole("member");
  await f.start();
  f.setRole("administrator");
  await f.controller.refresh();
  const current = owner(f);
  await current.refresh();
  f.server.revision = 5;
  f.broadcast();
  await expect
    .poll(() => current.getSnapshot().invitations?.scopeRevision)
    .toBe(5);
  current.close();
  const reads = f.fetch.mock.calls.filter(([url]) =>
    url.endsWith("fn_instance_invitations_read"),
  ).length;
  f.server.revision = 6;
  f.broadcast();
  await expect
    .poll(() => f.controller.ready().budgets.getSnapshot().scopeRevision)
    .toBe(6);
  expect(
    f.fetch.mock.calls.filter(([url]) =>
      url.endsWith("fn_instance_invitations_read"),
    ),
  ).toHaveLength(reads);
  expect(current.getSnapshot().status).toBe("idle");
});
it("does not turn observed role withdrawal into a whole-session convergence denial", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const current = owner(f);
  await current.refresh();
  f.setRole("member");
  f.server.revision = 5;
  f.broadcast();
  await expect.poll(() => current.getSnapshot().status).toBe("closed");
  await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
  expect(f.controller.ready().instanceInvitations).toBeUndefined();
  expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
});
