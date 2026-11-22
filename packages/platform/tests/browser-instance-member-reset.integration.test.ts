import { afterEach, expect, it, vi } from "vitest";
import { browserInstanceMemberResetFixture } from "./browser-instance-member-reset-fixture.js";
import {
  memberLookupId as id,
  memberLookupResult,
} from "./instance-member-lookup-fixture.js";
import {
  authResponse,
  browserConnection,
  browserOrigin,
  deferredAuth,
} from "./browser-auth-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";

const fixtures: ReturnType<typeof browserInstanceMemberResetFixture>[] = [];
function setup(
  options: Parameters<typeof browserInstanceMemberResetFixture>[0] = {},
) {
  const f = browserInstanceMemberResetFixture(options);
  fixtures.push(f);
  return f;
}
function owner(f: ReturnType<typeof setup>) {
  const value = f.controller.ready().instanceMemberResets;
  if (!value)
    throw new Error("Synthetic administrator reset capability required");
  return value;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
const now = "2026-11-16T12:00:00.000Z";
it("constructs lazy administration and requires a current selection before issuance", async () => {
  const f = setup();
  await f.start();
  const current = owner(f);
  expect(current.memberLookup.getSnapshot().status).toBe("idle");
  expect(current.getSnapshot()).toMatchObject({ entries: [], busy: false });
  expect(
    f.fetch.mock.calls.filter(([url]) => url.includes("fn_instance_member")),
  ).toHaveLength(0);
  await expect(current.issue(id(4800))).rejects.toMatchObject({
    code: "retry_later",
  });
  await current.memberLookup.lookup({ email: " MEMBER2@EXAMPLE.TEST " });
  await expect(current.issue(id(4800))).resolves.toMatchObject({
    requestId: id(4800),
    target: { email: "member2@example.test" },
  });
  expect(current.issuedMaterial(id(4800), now).token).toMatch(/^[a-f0-9]{64}$/);
  await f.controller.refresh();
  expect(owner(f)).toBe(current);
  expect(f.resetWrites).toHaveLength(1);
});
it.each(["member", "storage"] as const)(
  "omits reset administration without current %s eligibility",
  async (kind) => {
    const f = setup({ missingStorage: kind === "storage" });
    if (kind === "member") f.setRole("member");
    await f.start();
    expect(f.controller.ready().instanceMemberResets).toBeUndefined();
    expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
    expect(f.resetWrites).toHaveLength(0);
  },
);
it("withdraws previous material and selection while changing member lookup", async () => {
  const f = setup();
  await f.start();
  const current = owner(f);
  await current.memberLookup.lookup({ email: "member2@example.test" });
  await current.issue(id(4800));
  const held = deferredAuth<Response>();
  f.overrides.set("fn_instance_member_lookup", () => held.promise);
  const reading = current.memberLookup.lookup({
    email: "different@example.test",
  });
  expect(current.getSnapshot().entries).toEqual([]);
  expect(() => current.issuedMaterial(id(4800), now)).toThrow();
  await expect(current.issue(id(4801))).rejects.toMatchObject({
    code: "retry_later",
  });
  held.resolve(
    authResponse(
      browserOrigin + "/rest/v1/rpc/fn_instance_member_lookup",
      memberLookupResult("different@example.test"),
    ),
  );
  await reading;
  await current.issue(id(4801));
  expect(f.resetWrites[1]?.target.email).toBe("different@example.test");
});
it("retires both owners on route close and recovers historical issuance without reconstructing material", async () => {
  const f = setup();
  await f.start();
  const current = owner(f);
  await current.memberLookup.lookup({ email: "member2@example.test" });
  await current.issue(id(4800));
  current.close();
  expect(current.memberLookup.getSnapshot()).toMatchObject({
    status: "idle",
    result: null,
  });
  expect(current.getSnapshot().entries).toEqual([]);
  current.recover();
  expect(current.getSnapshot().entries[0]).toMatchObject({
    status: "observed",
    hasMaterial: false,
  });
  await expect(current.issue(id(4801))).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.resetWrites).toHaveLength(1);
});
it("preserves ordinary member access on administrator role loss and creates a new owner after elevation", async () => {
  const f = setup();
  await f.start();
  const current = owner(f),
    budgets = f.controller.ready().budgets;
  await current.memberLookup.lookup({ email: "member2@example.test" });
  await current.issue(id(4800));
  f.setRole("member");
  await f.controller.refresh();
  expect(f.controller.ready().instanceMemberResets).toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(current.getSnapshot()).toMatchObject({
    status: "closed",
    entries: [],
  });
  expect(current.memberLookup.getSnapshot().status).toBe("closed");
  f.setRole("administrator");
  await f.controller.refresh();
  const next = owner(f);
  expect(next).not.toBe(current);
  next.recover();
  expect(next.getSnapshot().entries[0]?.hasMaterial).toBe(false);
});
it.each(["close", "lookup"] as const)(
  "prevents a grant observer from issuing during %s retirement",
  async (action) => {
    const f = setup();
    await f.start();
    const current = owner(f);
    await current.memberLookup.lookup({ email: "member2@example.test" });
    await current.issue(id(4800));
    const attempts: Promise<unknown>[] = [];
    const stop = current.subscribe(() => {
      attempts.push(
        current.issue(id(4801)).then(
          () => "unexpected issuance",
          (failure: unknown) => failure,
        ),
      );
    });
    try {
      if (action === "close") current.close();
      else
        await current.memberLookup.lookup({ email: "different@example.test" });
    } finally {
      stop();
    }
    await expect(Promise.all(attempts)).resolves.toEqual([
      expect.objectContaining({ code: "cancelled" }),
    ]);
    expect(f.resetWrites).toHaveLength(1);
    expect(current.getSnapshot().entries).toEqual([]);
    expect(() => current.issuedMaterial(id(4800), now)).toThrow();
  },
);
it("rechecks bootstrap after a lookup denial without revoking ordinary budget access", async () => {
  const f = setup();
  await f.start();
  const current = owner(f),
    budgets = f.controller.ready().budgets;
  f.setRole("member");
  await expect(
    current.memberLookup.lookup({ email: "member2@example.test" }),
  ).rejects.toMatchObject({ code: "cancelled" });
  await expect.poll(() => f.controller.getSnapshot().status).toBe("ready");
  expect(f.controller.ready().instanceMemberResets).toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(current.getSnapshot().status).toBe("closed");
});
it.each(["EB_MEMBERSHIP_REQUIRED", "EB_UNAUTHENTICATED"])(
  "retires every private capability after reset recovery reports %s",
  async (message) => {
    const f = setup();
    await f.start();
    const current = owner(f),
      ready = f.controller.ready();
    await current.memberLookup.lookup({ email: "member2@example.test" });
    await current.issue(id(4800));
    f.overrides.set("fn_instance_member_reset_issue_read", (url) =>
      authResponse(url, { code: "42501", message }, 403),
    );
    await expect(current.checkOriginal(id(4800))).rejects.toMatchObject({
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
it("recovers a lost grant after sign-out exclusively by original read", async () => {
  const f = setup();
  await f.start();
  const current = owner(f);
  await current.memberLookup.lookup({ email: "member2@example.test" });
  f.loseResetReply();
  await expect(current.issue(id(4800))).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.resetWrites).toHaveLength(1);
  await f.controller.signOut();
  expect(current.getSnapshot().status).toBe("closed");
  await f.signIn();
  const next = owner(f);
  next.recover();
  expect(next.getSnapshot().entries[0]).toMatchObject({
    status: "uncertain",
    hasMaterial: false,
  });
  await expect(next.checkOriginal(id(4800))).resolves.toMatchObject({
    requestId: id(4800),
  });
  expect(f.resetWrites).toHaveLength(1);
  expect(f.resetReads).toHaveLength(1);
  expect(() => next.issuedMaterial(id(4800), now)).toThrow();
});
it.each(["sign-out", "switch"] as const)(
  "suppresses held member selection after %s",
  async (action) => {
    const f = setup();
    await f.start();
    const current = owner(f),
      held = deferredAuth<Response>();
    f.overrides.set("fn_instance_member_lookup", () => held.promise);
    const outcome = expect(
      current.memberLookup.lookup({ email: "member2@example.test" }),
    ).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() =>
      expect(
        f.fetch.mock.calls.some(([url]) =>
          url.endsWith("fn_instance_member_lookup"),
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
        browserOrigin + "/rest/v1/rpc/fn_instance_member_lookup",
        memberLookupResult(),
      ),
    );
    expect(current.memberLookup.getSnapshot()).toMatchObject({
      status: "closed",
      result: null,
    });
    expect(current.getSnapshot()).toMatchObject({
      status: "closed",
      entries: [],
    });
  },
);
