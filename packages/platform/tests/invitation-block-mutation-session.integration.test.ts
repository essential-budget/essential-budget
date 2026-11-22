import { afterEach, expect, it, vi } from "vitest";
import {
  invitationBlockCommandSchema,
  type InvitationBlockCommand,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createInvitationBlockMutationSession } from "../src/invitation-block-mutation-session.js";
import { createBrowserInvitationBlockJournal } from "../src/invitation-block-journal.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import {
  blockAdapter,
  blockFixture,
  blockId as id,
  blockAdd,
  blockRemove,
  blockAdded,
  blockRemoved,
} from "./invitation-blocks-fixture.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function setup(recovered: InvitationBlockCommand[] = []) {
  const records = new Map(
    recovered.map((command) => [command.requestId, command]),
  );
  const journal = {
    read: vi.fn(() => [...records.values()]),
    put: vi.fn((command: InvitationBlockCommand) => {
      records.set(command.requestId, command);
    }),
    remove: vi.fn((requestId: string) => {
      records.delete(requestId);
    }),
  };
  let current = blockFixture();
  const f = blockAdapter(async ({ operation, request }) => {
    if (operation !== "invitation-block.mutate") return current;
    const command = invitationBlockCommandSchema.parse(request);
    if (command.command === "invitation-block.remove") {
      current = { ...current, scopeRevision: 3, blocks: [] };
      return blockRemoved;
    }
    return { ...blockAdded, created: false };
  });
  const lifetime = new AbortController();
  const owner = createInvitationBlockMutationSession({
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
    journal,
  });
  cleanups.push(() => {
    owner.dispose();
    f.scope.clear();
  });
  return {
    ...f,
    lifetime,
    owner,
    journal,
    records,
    setCurrent(value: typeof current) {
      current = value;
    },
  };
}
it("persists before removal, deduplicates exact intent and refreshes committed personal state", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "invitation-block.mutate") {
      expect(f.records.get(blockRemove.requestId)).toEqual(blockRemove);
      return held.promise;
    }
    return { ...blockFixture(), scopeRevision: 3, blocks: [] };
  });
  const promise = f.owner.mutate(blockRemove);
  expect(f.owner.mutate({ ...blockRemove })).toBe(promise);
  expect(f.owner.getSnapshot()).toMatchObject({
    rows: [],
    listing: { blocks: [{ id: id(800) }] },
    pending: [{ command: blockRemove, status: "saving" }],
  });
  held.resolve(blockRemoved);
  await expect(promise).resolves.toEqual(blockRemoved);
  expect(f.records.size).toBe(0);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    rows: [],
    pending: [],
    refreshRequired: false,
  });
  expect(
    f.transport.execute.mock.calls.map(([call]) => call.operation),
  ).toEqual([
    "invitation-blocks.read",
    "invitation-block.mutate",
    "invitation-blocks.read",
  ]);
});
it("shows pending add intent without inventing a server row or changing an existing block", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  f.setCurrent({ ...blockFixture(), blocks: [] });
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "invitation-block.mutate" ? held.promise : blockFixture(),
  );
  const promise = f.owner.mutate(blockAdd);
  expect(f.owner.getSnapshot()).toMatchObject({
    rows: [],
    pending: [{ command: blockAdd, status: "saving" }],
  });
  held.resolve(blockAdded);
  await expect(promise).resolves.toEqual(blockAdded);
  expect(f.owner.getSnapshot()).toMatchObject({
    rows: [{ id: id(800), reason: "manual" }],
    pending: [],
  });
});
it("preserves original metadata after an already-blocked add acknowledgement", async () => {
  const f = setup();
  const existing = {
    ...blockFixture(),
    blocks: [
      { ...blockFixture().blocks[0]!, reason: "declined-invitation" as const },
    ],
  };
  f.setCurrent(existing);
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "invitation-block.mutate"
      ? { ...blockAdded, created: false, reason: "declined-invitation" }
      : existing,
  );
  await expect(f.owner.mutate(blockAdd)).resolves.toMatchObject({
    created: false,
    reason: "declined-invitation",
  });
  expect(f.owner.getSnapshot().rows).toEqual(existing.blocks);
});
it.each([blockAdd, blockRemove])(
  "recovers %j without automatic writes or optimistic changes",
  async (command) => {
    const f = setup([command]);
    expect(f.owner.getSnapshot().pending).toEqual([
      { command, status: "uncertain" },
    ]);
    expect(f.transport.execute).not.toHaveBeenCalled();
    await f.owner.refresh();
    expect(f.owner.getSnapshot().rows).toHaveLength(1);
    await expect(f.owner.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await f.owner.retry(command.requestId);
    expect(f.owner.getSnapshot().pending).toEqual([]);
  },
);
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "keeps an uncertain retry unresolved after current %s",
  async (code) => {
    const f = setup([blockRemove]);
    f.transport.execute.mockRejectedValue(platformError(code));
    await expect(f.owner.retry(blockRemove.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      listing: null,
      rows: [],
      pending: [
        { command: blockRemove, status: "uncertain", retryError: { code } },
      ],
    });
    expect(f.records.get(blockRemove.requestId)).toEqual(blockRemove);
  },
);
it("keeps a later block after exact old removal replay and refuses a stale current read", async () => {
  const f = setup([blockRemove]),
    newer = {
      ...blockFixture(),
      scopeRevision: 40,
      blocks: [{ ...blockFixture().blocks[0]!, id: id(801) }],
    };
  f.setCurrent(newer);
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "invitation-block.mutate"
      ? blockRemoved
      : { ...newer, scopeRevision: 39 },
  );
  await expect(f.owner.retry(blockRemove.requestId)).resolves.toEqual(
    blockRemoved,
  );
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    listing: null,
    rows: [],
    pending: [],
    refreshRequired: true,
    refreshError: { code: "retry_later" },
  });
  f.transport.execute.mockResolvedValue(newer);
  await f.owner.refresh();
  expect(f.owner.getSnapshot().rows).toEqual(newer.blocks);
});
it.each(["denied", "unauthenticated", "membership_required"] as const)(
  "preserves a known commit but clears private rows after read %s",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.transport.execute.mockImplementation(async ({ operation }) => {
      if (operation === "invitation-block.mutate") return blockRemoved;
      throw platformError(code);
    });
    await expect(f.owner.mutate(blockRemove)).resolves.toEqual(blockRemoved);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      listing: null,
      rows: [],
      pending: [],
      refreshRequired: true,
      refreshError: { code },
    });
    expect(f.records.size).toBe(0);
  },
);
it("retains submitted conflict versions and refreshes current policy without applying the draft", async () => {
  const f = setup();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) => {
    if (operation === "invitation-block.mutate")
      throw platformError("version_conflict");
    return {
      ...blockFixture(),
      scopeRevision: 3,
      blocks: [{ ...blockFixture().blocks[0]!, version: 2 }],
    };
  });
  await expect(f.owner.mutate(blockRemove)).rejects.toMatchObject({
    code: "version_conflict",
  });
  expect(f.owner.getSnapshot()).toMatchObject({
    rows: [{ version: 2 }],
    conflicts: [{ command: blockRemove, error: { code: "version_conflict" } }],
    pending: [],
  });
  expect(f.records.size).toBe(0);
  f.owner.dismissConflict(blockRemove.requestId);
  expect(f.owner.getSnapshot().conflicts).toEqual([]);
});
it("refuses writes without a current list, strict personal intent and an unblocked target operation", async () => {
  const f = setup();
  await expect(f.owner.mutate(blockAdd)).rejects.toMatchObject({
    code: "retry_later",
  });
  await f.owner.refresh();
  for (const value of [
    null,
    { ...blockAdd, blockedUserId: id(1) },
    { ...blockAdd, reason: "flagged-budget" },
    { ...blockRemove, expectedVersion: 0 },
  ])
    await expect(f.owner.mutate(value)).rejects.toMatchObject({
      code: "invalid_input",
    });
  const held = deferredAuth<unknown>();
  f.transport.execute.mockImplementation(async (call) => {
    call.dispatched();
    return held.promise;
  });
  const first = f.owner.mutate(blockRemove);
  await expect(
    f.owner.mutate({ ...blockRemove, expectedVersion: 2 }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(f.owner.mutate(blockAdd)).rejects.toMatchObject({
    code: "retry_later",
  });
  const outcome = expect(first).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.lifetime.abort();
  await outcome;
  held.resolve(blockRemoved);
  expect(f.journal.put).toHaveBeenCalledTimes(1);
});
it("stops before dispatch when durable saving fails", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.put.mockImplementation(() => {
    throw new Error("Synthetic private failure");
  });
  await expect(f.owner.mutate(blockAdd)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  expect(f.owner.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [],
  });
  expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
    "Synthetic private failure",
  );
});
it("keeps known commits despite cleanup failure and retries cleanup without resending intent", async () => {
  const f = setup();
  await f.owner.refresh();
  f.journal.remove.mockImplementation(() => {
    throw new Error("Synthetic unavailable storage");
  });
  await expect(f.owner.mutate(blockRemove)).resolves.toEqual(blockRemoved);
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    recoveryError: true,
  });
  f.owner.recover();
  expect(f.owner.getSnapshot()).toMatchObject({
    pending: [],
    recoveryError: true,
  });
  f.journal.remove.mockImplementation((requestId) => {
    f.records.delete(requestId);
  });
  f.owner.recover();
  expect(f.records.size).toBe(0);
  expect(f.owner.getSnapshot().recoveryError).toBe(false);
  expect(
    f.transport.execute.mock.calls.filter(
      ([call]) => call.operation === "invitation-block.mutate",
    ),
  ).toHaveLength(1);
});
it("surfaces malformed or conflicting recovery records without replacing existing intent", async () => {
  const f = setup([blockRemove]);
  f.journal.read.mockReturnValue([
    Object.assign({}, blockRemove, { privateStatus: true }),
  ]);
  f.owner.recover();
  expect(f.owner.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [{ command: blockRemove }],
  });
  await expect(f.owner.retry(blockRemove.requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.transport.execute).not.toHaveBeenCalled();
  f.journal.read.mockReturnValue([{ ...blockRemove, expectedVersion: 2 }]);
  f.owner.recover();
  expect(f.owner.getSnapshot().recoveryError).toBe(true);
  f.journal.read.mockReturnValue([blockRemove]);
  f.owner.recover();
  expect(f.owner.getSnapshot().recoveryError).toBe(false);
});
it("drains an older held read before post-commit refresh establishes current state", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.transport.execute.mockImplementationOnce(async () => held.promise);
  const old = expect(f.owner.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(f.transport.execute).toHaveBeenCalledTimes(2));
  // Explicit retry is allowed while its historical action has no current list.
  f.records.set(blockRemove.requestId, blockRemove);
  f.owner.recover();
  const result = f.owner.retry(blockRemove.requestId);
  await old;
  await expect(result).resolves.toEqual(blockRemoved);
  held.resolve(blockFixture());
  await Promise.resolve();
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    rows: [],
    listing: { scopeRevision: 3 },
    pending: [],
  });
});
it("retains the highest requested revision while a mutation is saving", async () => {
  const f = setup(),
    held = deferredAuth<unknown>();
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "invitation-block.mutate"
      ? held.promise
      : { ...blockFixture(), scopeRevision: 3, blocks: [] },
  );
  const result = f.owner.mutate(blockRemove);
  await expect(f.owner.refresh(20)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot().rows).toEqual([]);
  held.resolve(blockRemoved);
  await expect(result).resolves.toEqual(blockRemoved);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    listing: null,
    refreshError: { code: "retry_later" },
  });
});
it("rejects a revision raised by an observer during current-list publication", async () => {
  const f = setup();
  let nested: Promise<void> | undefined;
  const unsubscribe = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "ready") nested = f.owner.refresh(20);
  });
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  await expect(nested).rejects.toMatchObject({ code: "retry_later" });
  unsubscribe();
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "error",
    listing: null,
    rows: [],
  });
  f.setCurrent({ ...blockFixture(), scopeRevision: 20 });
  await f.owner.refresh();
  expect(f.owner.getSnapshot().listing?.scopeRevision).toBe(20);
});
it("deduplicates reentrant mutation observers before dispatch", async () => {
  const f = setup();
  await f.owner.refresh();
  let nested: Promise<unknown> | undefined;
  const unsubscribe = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().pending[0]?.status === "saving")
      nested = f.owner.mutate(blockRemove);
  });
  const result = f.owner.mutate(blockRemove);
  expect(nested).toBe(result);
  await result;
  unsubscribe();
  expect(
    f.transport.execute.mock.calls.filter(
      ([call]) => call.operation === "invitation-block.mutate",
    ),
  ).toHaveLength(1);
});
it.each(["dispose", "lifetime"] as const)(
  "clears state and listeners but preserves unresolved storage on %s",
  async (kind) => {
    const f = setup(),
      held = deferredAuth<unknown>();
    await f.owner.refresh();
    f.transport.execute.mockImplementation(async (call) => {
      call.dispatched();
      return held.promise;
    });
    const outcome = expect(f.owner.mutate(blockRemove)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() =>
      expect(f.transport.execute).toHaveBeenCalledTimes(2),
    );
    const listener = vi.fn(),
      unsubscribe = f.owner.subscribe(listener);
    if (kind === "dispose") f.owner.dispose();
    else f.lifetime.abort();
    await outcome;
    held.resolve(blockRemoved);
    await Promise.resolve();
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      listing: null,
      rows: [],
      pending: [],
      conflicts: [],
      closed: true,
    });
    expect(f.records.get(blockRemove.requestId)).toEqual(blockRemove);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
  },
);
it("validates immutable scope and starts no effects for an already-retired lifetime", () => {
  const f = setup(),
    lifetime = new AbortController();
  lifetime.abort();
  const owner = createInvitationBlockMutationSession({
    context: f.context,
    lifetime: lifetime.signal,
    data: f.data,
    journal: f.journal,
  });
  expect(owner.getSnapshot()).toMatchObject({
    status: "closed",
    listing: null,
  });
  expect(f.transport.execute).not.toHaveBeenCalled();
  expect(() =>
    createInvitationBlockMutationSession({
      context: { ...f.context, mode: "local" },
      lifetime: f.lifetime.signal,
      data: f.data,
      journal: f.journal,
    }),
  ).toThrow();
  expect(() =>
    createInvitationBlockMutationSession({
      context: { ...f.context, userId: "invalid" },
      lifetime: f.lifetime.signal,
      data: f.data,
      journal: f.journal,
    }),
  ).toThrow();
});
it("invalidates current private state and allows only a new explicit read", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.invalidate(platformError("membership_required"));
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "denied",
    listing: null,
    rows: [],
    refreshRequired: true,
  });
  await expect(f.owner.mutate(blockAdd)).rejects.toMatchObject({
    code: "denied",
  });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
it.each(["dispatched", "pre-dispatch"] as const)(
  "handles %s deadlines without assuming an unknown result committed",
  async (kind) => {
    vi.useFakeTimers();
    const f = setup(),
      held = deferredAuth<unknown>();
    await f.owner.refresh();
    f.transport.execute.mockImplementation(async (call) => {
      if (call.operation === "invitation-block.mutate") {
        if (kind === "dispatched") call.dispatched();
        return held.promise;
      }
      return blockFixture();
    });
    const outcome = expect(f.owner.mutate(blockRemove)).rejects.toMatchObject({
      code: kind === "dispatched" ? "transport_outcome_unknown" : "retry_later",
    });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(f.owner.getSnapshot().pending).toHaveLength(
      kind === "dispatched" ? 1 : 0,
    );
    expect(f.records.size).toBe(kind === "dispatched" ? 1 : 0);
    expect(vi.getTimerCount()).toBe(0);
    held.resolve(blockRemoved);
  },
);
it("recovers original durable intent in a later browser owner without replaying it automatically", async () => {
  const f = setup(),
    storage = memoryStorage(),
    journal = createBrowserInvitationBlockJournal(
      storage,
      "a".repeat(20),
      f.context,
    );
  journal.put(blockRemove);
  const owner = createInvitationBlockMutationSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    data: f.data,
    journal,
  });
  cleanups.push(owner.dispose);
  expect(owner.getSnapshot().pending).toEqual([
    { command: blockRemove, status: "uncertain" },
  ]);
  expect(f.transport.execute).not.toHaveBeenCalled();
  await owner.retry(blockRemove.requestId);
  expect(journal.read()).toEqual([]);
  expect(owner.getSnapshot()).toMatchObject({
    status: "ready",
    rows: [],
    pending: [],
  });
});
it("reconciles concurrent different-target mutations after all saving entries settle", async () => {
  const f = setup(),
    first = deferredAuth<unknown>(),
    second = deferredAuth<unknown>();
  await f.owner.refresh();
  const other = invitationBlockCommandSchema.parse({
    ...blockAdd,
    requestId: id(1005),
    blockedUserId: id(3),
  });
  f.transport.execute.mockImplementation(async ({ operation, request }) => {
    if (operation === "invitation-block.mutate")
      return invitationBlockCommandSchema.parse(request).requestId ===
        blockRemove.requestId
        ? first.promise
        : second.promise;
    return {
      ...blockFixture(),
      scopeRevision: 4,
      blocks: [
        { ...blockFixture().blocks[0]!, id: id(803), blockedUserId: id(3) },
      ],
    };
  });
  const a = f.owner.mutate(blockRemove),
    b = f.owner.mutate(other);
  expect(f.owner.getSnapshot().pending).toHaveLength(2);
  first.resolve(blockRemoved);
  await expect(a).resolves.toEqual(blockRemoved);
  expect(f.owner.getSnapshot()).toMatchObject({
    refreshRequired: true,
    pending: [{ command: other, status: "saving" }],
  });
  second.resolve({
    ...blockAdded,
    requestId: other.requestId,
    blockedUserId: id(3),
    blockId: id(803),
    scopeRevision: 4,
  });
  await b;
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    rows: [{ id: id(803), blockedUserId: id(3) }],
    pending: [],
    refreshRequired: false,
  });
});
it("checks receipt ownership even through an injected mutation port", async () => {
  const f = setup();
  const owner = createInvitationBlockMutationSession({
    context: f.context,
    lifetime: f.lifetime.signal,
    journal: f.journal,
    data: {
      readInvitationBlocks: f.data.readInvitationBlocks,
      mutateInvitationBlock: vi.fn(async () => ({
        ...blockRemoved,
        actorId: id(9),
      })),
    },
  });
  cleanups.push(owner.dispose);
  await owner.refresh();
  await expect(owner.mutate(blockRemove)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(owner.getSnapshot()).toMatchObject({
    rows: [{ id: id(800) }],
    pending: [{ command: blockRemove, status: "uncertain" }],
  });
  expect(f.records.get(blockRemove.requestId)).toEqual(blockRemove);
});
it("does not recreate a block from a historical add receipt after a newer removal", async () => {
  const f = setup([blockAdd]);
  f.setCurrent({ ...blockFixture(), scopeRevision: 40, blocks: [] });
  await f.owner.refresh();
  f.transport.execute.mockImplementation(async ({ operation }) =>
    operation === "invitation-block.mutate"
      ? blockAdded
      : { ...blockFixture(), scopeRevision: 40, blocks: [] },
  );
  await expect(f.owner.retry(blockAdd.requestId)).resolves.toEqual(blockAdded);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    listing: { scopeRevision: 40 },
    rows: [],
    pending: [],
  });
});
it("blocks a new request for a target with unresolved intent and rejects self-target recovery", async () => {
  const f = setup([blockRemove]);
  await f.owner.refresh();
  await expect(f.owner.mutate(blockAdd)).rejects.toMatchObject({
    code: "retry_later",
  });
  f.journal.read.mockReturnValue([{ ...blockAdd, blockedUserId: id(1) }]);
  f.owner.recover();
  expect(f.owner.getSnapshot()).toMatchObject({
    recoveryError: true,
    pending: [{ command: blockRemove }],
  });
  expect(f.transport.execute).toHaveBeenCalledTimes(1);
});
