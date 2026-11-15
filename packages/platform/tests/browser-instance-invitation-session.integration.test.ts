import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createBrowserInstanceInvitationSession } from "../src/browser-instance-invitation-session.js";
import { createReadBatches } from "../src/read-batches.js";
import {
  invitationSessionFixture,
  invitationStateIssue as issue,
  invitationStateMaterial as material,
  invitationStateId as id,
} from "./instance-invitation-session-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const fixtures: { dispose(): void }[] = [];
function setup(recovered = false, aborted = false) {
  const f = invitationSessionFixture(recovered ? [issue] : []);
  f.owner.dispose();
  const lifetime = new AbortController();
  if (aborted) lifetime.abort();
  const read = vi.spyOn(f.input.data, "readInstanceInvitations"),
    mutate = vi.spyOn(f.input.data, "mutateInstanceInvitation"),
    invalidated = vi.fn(),
    readBatches = createReadBatches();
  const input = {
    context: { ...f.context },
    lifetime: lifetime.signal,
    projectReference: "a".repeat(20),
    storage: f.storage,
    data: f.input.data,
    tokens: { generate: f.generate },
    readBatches,
    invalidated,
  };
  const owners: ReturnType<typeof createBrowserInstanceInvitationSession>[] =
    [];
  const create = () => {
    const owner = createBrowserInstanceInvitationSession(input);
    owners.push(owner);
    return owner;
  };
  const owner = create();
  const value = {
    ...f,
    input,
    owner,
    create,
    lifetime,
    read,
    mutate,
    invalidated,
    readBatches,
    dispose() {
      for (const owner of owners) owner.dispose();
      lifetime.abort();
      f.cleanup();
    },
  };
  fixtures.push(value);
  return value;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
});

it("constructs lazy digest recovery without generation, reads or dispatch", async () => {
  const f = setup(true);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "idle",
    pending: [{ requestId: issue.requestId, status: "uncertain" }],
  });
  await f.owner.refreshObserved(17);
  expect(f.read).not.toHaveBeenCalled();
  expect(f.mutate).not.toHaveBeenCalled();
  expect(f.generate).not.toHaveBeenCalled();
  expect(f.storage.length).toBe(1);
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    material.tokenDigest,
  );
});
it("coalesces observed current reads and preserves their revision floor", async () => {
  const f = setup(),
    held = deferredAuth<ReturnType<typeof f.getPage>>();
  f.read.mockImplementationOnce(() => held.promise);
  const first = f.owner.refresh();
  expect(f.owner.refresh()).toBe(first);
  await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
  held.resolve(f.getPage());
  await first;
  f.setPage({ ...f.getPage(), scopeRevision: 18 });
  await f.owner.refreshObserved(18);
  expect(f.owner.getSnapshot().invitations?.scopeRevision).toBe(18);
  await expect(f.owner.refreshObserved(19)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    invitations: null,
  });
  expect(f.invalidated).not.toHaveBeenCalled();
});
it.each(["refresh", "refreshObserved"] as const)(
  "rejects invalid %s floors without observing history",
  async (method) => {
    const f = setup();
    await expect(f.owner[method](-1)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await f.owner.refreshObserved();
    expect(f.read).not.toHaveBeenCalled();
  },
);
it("waits for the shared scheduler without nested admission", async () => {
  const f = setup(),
    held = deferredAuth<void>();
  const blocking = f.readBatches.run(() => held.promise, f.lifetime.signal);
  const current = f.owner.refresh();
  await Promise.resolve();
  expect(f.read).not.toHaveBeenCalled();
  held.resolve();
  await blocking;
  await current;
  expect(f.read).toHaveBeenCalledTimes(1);
});
it("captures context, parent, token, data, scheduler and invalidation methods", async () => {
  const f = setup(),
    context = { ...f.context },
    replacement = vi.fn();
  f.input.context.userId = id(6);
  f.input.lifetime = new AbortController().signal;
  f.input.tokens.generate = replacement;
  f.input.invalidated = replacement;
  f.input.data.readInstanceInvitations = () =>
    Promise.reject(new Error("Replaced read"));
  f.input.data.mutateInstanceInvitation = () =>
    Promise.reject(new Error("Replaced mutation"));
  f.input.readBatches.run = () =>
    Promise.reject(new Error("Replaced scheduler"));
  await f.owner.refresh();
  expect(f.read.mock.calls[0]![0]).toEqual(context);
  await f.owner.issue(issue.requestId);
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect(f.mutate).toHaveBeenCalledTimes(1);
  f.read.mockRejectedValue(platformError("denied"));
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "denied" });
  expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(
    platformError("denied"),
  );
  expect(replacement).not.toHaveBeenCalled();
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "retires once on current %s and preserves uncertain originals",
  async (code) => {
    const f = setup(true);
    await f.owner.refresh();
    f.read.mockRejectedValue(platformError(code));
    await expect(f.owner.refreshObserved()).rejects.toMatchObject({ code });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      invitations: null,
      pending: [],
      outcomes: [],
    });
    expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(platformError(code));
    expect(f.storage.length).toBe(1);
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(f.owner.refreshObserved()).rejects.toMatchObject({
      code: "cancelled",
    });
  },
);
it("keeps transient read failures retryable without browser invalidation", async () => {
  const f = setup();
  f.read.mockRejectedValueOnce(platformError("retry_later"));
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  await f.owner.refreshObserved();
  expect(f.owner.getSnapshot().status).toBe("ready");
  expect(f.invalidated).not.toHaveBeenCalled();
});
it("stops observation and permanently drops raw material on close", async () => {
  const f = setup();
  await f.owner.refresh();
  await f.owner.issue(issue.requestId);
  expect(
    f.owner.linkMaterial(issue.requestId, "2026-11-16T00:00:00.000Z").token,
  ).toBe(material.token);
  const reads = f.read.mock.calls.length;
  f.owner.close();
  await f.owner.refreshObserved();
  expect(f.read).toHaveBeenCalledTimes(reads);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "idle",
    invitations: null,
  });
  await expect(f.owner.loadMore()).rejects.toMatchObject({
    code: "invalid_input",
  });
  await f.owner.refresh();
  expect(() =>
    f.owner.linkMaterial(issue.requestId, "2026-11-16T00:00:00.000Z"),
  ).toThrow();
});
it("recovers a lost issue across replacement without generating a replacement token", async () => {
  const f = setup();
  await f.owner.refresh();
  f.setReply(async (call) => {
    const result = await f.original(call);
    if (call.operation === "instance-invitation.mutate")
      throw new Error("Lost response");
    return result;
  });
  await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.owner.dispose();
  const current = f.create();
  expect(current.getSnapshot().pending).toMatchObject([
    { requestId: issue.requestId, status: "uncertain" },
  ]);
  expect(f.mutate).toHaveBeenCalledTimes(1);
  f.setReply(f.original);
  await current.retry(issue.requestId);
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect(f.mutate.mock.calls.map((call) => call[1])).toEqual([issue, issue]);
  expect(f.storage.length).toBe(0);
  expect(current.getSnapshot().outcomes).toMatchObject([{ hasToken: false }]);
});
it.each(["project", "instance", "user"] as const)(
  "isolates recovery from another %s",
  (kind) => {
    const f = setup(true);
    f.owner.dispose();
    if (kind === "project") f.input.projectReference = "b".repeat(20);
    else
      f.input.context = {
        ...f.context,
        ...(kind === "instance" ? { instanceId: id(77) } : { userId: id(6) }),
      };
    expect(f.create().getSnapshot().pending).toEqual([]);
    expect(f.storage.length).toBe(1);
  },
);
it("suppresses delayed reads and removes listeners on parent retirement", async () => {
  const f = setup(),
    held = deferredAuth<ReturnType<typeof f.getPage>>(),
    listener = vi.fn();
  f.owner.subscribe(listener);
  f.read.mockImplementationOnce(() => held.promise);
  const pending = f.owner.refresh(),
    outcome = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
  f.lifetime.abort();
  await outcome;
  const count = listener.mock.calls.length;
  held.resolve(f.getPage());
  await Promise.resolve();
  expect(f.owner.getSnapshot().status).toBe("closed");
  expect(listener).toHaveBeenCalledTimes(count);
  expect(f.invalidated).not.toHaveBeenCalled();
});
it("does not read recovery storage for an already-retired parent", () => {
  const f = setup(true);
  f.owner.dispose();
  f.lifetime.abort();
  const key = vi.spyOn(f.storage, "key");
  expect(f.create().getSnapshot().status).toBe("closed");
  expect(key).not.toHaveBeenCalled();
  expect(f.generate).not.toHaveBeenCalled();
  expect(f.storage.length).toBe(1);
});
it("refuses local mode before durable storage access", () => {
  const f = setup(),
    key = vi.spyOn(f.storage, "key");
  expect(() =>
    createBrowserInstanceInvitationSession({
      ...f.input,
      context: { ...f.context, mode: "local" },
    }),
  ).toThrow();
  expect(key).not.toHaveBeenCalled();
  expect(f.generate).not.toHaveBeenCalled();
});

it("observes current lifecycle after explicit recovery before the first refresh", async () => {
  const f = setup(true);
  await f.owner.retry(issue.requestId);
  const revision = f.owner.getSnapshot().invitations!.scopeRevision;
  expect(f.read).toHaveBeenCalledTimes(1);
  f.setPage({ ...f.getPage(), scopeRevision: revision + 1 });
  await f.owner.refreshObserved(revision + 1);
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.owner.getSnapshot().invitations?.scopeRevision).toBe(revision + 1);
  expect(f.generate).not.toHaveBeenCalled();
});
it("allows route cleanup after parent or administrator retirement", async () => {
  const f = setup();
  await f.owner.refresh();
  f.lifetime.abort();
  expect(f.owner.getSnapshot().status).toBe("closed");
  expect(() => f.owner.close()).not.toThrow();
  expect(() => f.owner.close()).not.toThrow();
});
