import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { DomainError } from "@essential-budget/core/primitives";
import { parseInstanceMemberResetIssue } from "@essential-budget/core/instance-member-reset";
import { createInstanceMemberResetIssueSession as create } from "../src/instance-member-reset-issue-session.js";
import { createBrowserInstanceMemberResetIssueJournal } from "../src/instance-member-reset-issue-journal.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
import { createReadBatches } from "../src/read-batches.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { storageFixture } from "./instance-admission-browser-fixture.js";
import {
  memberLookupId as id,
  memberLookupResult as selection,
} from "./instance-member-lookup-fixture.js";
import {
  resetIssue,
  resetIssueReceipt as receipt,
} from "./instance-member-reset-fixture.js";
import { deferredAuth as deferred } from "./browser-auth-fixture.js";

const token = "01".repeat(32),
  tokenDigest = instanceInvitationTokenDigest(token),
  intent = { ...resetIssue, tokenDigest },
  scope = {
    projectReference: "a".repeat(20),
    instanceId: id(3),
    actorId: id(1),
  },
  original = { version: 1 as const, scope, intent, receipt: null };
function setup(storage = storageFixture().storage) {
  const parent = new AbortController(),
    context = {
      connectionId: id(10),
      generation: 1,
      mode: "hosted" as const,
      instanceId: scope.instanceId,
      userId: scope.actorId,
    },
    journal = createBrowserInstanceMemberResetIssueJournal(storage, scope),
    readJournal = vi.spyOn(journal, "read"),
    put = vi.spyOn(journal, "put"),
    observe = vi.spyOn(journal, "observe"),
    issue = vi.fn<DataAdapter["issueInstanceMemberReset"]>(
      async (_context, raw) => {
        const command = parseInstanceMemberResetIssue(raw);
        return {
          ...receipt,
          requestId: command.requestId,
          target: command.target,
        };
      },
    ),
    read = vi.fn<DataAdapter["readInstanceMemberResetIssue"]>(
      async () => receipt,
    ),
    generate = vi.fn<() => unknown>(() => ({ token, tokenDigest })),
    invalidated = vi.fn(),
    input = {
      context,
      projectReference: scope.projectReference,
      lifetime: parent.signal,
      data: {
        issueInstanceMemberReset: issue,
        readInstanceMemberResetIssue: read,
      },
      journal,
      tokens: { generate },
      invalidated,
    },
    owner = create(input);
  return {
    owner,
    input,
    parent,
    journal,
    readJournal,
    put,
    observe,
    issue,
    read,
    generate,
    invalidated,
    storage,
  };
}

describe("scoped member reset issuance ownership", () => {
  it("persists the exact original before one write and keeps raw material outside public state", async () => {
    const f = setup();
    f.issue.mockImplementation(async (context, command, options) => {
      expect(context).toEqual(f.input.context);
      expect(command).toEqual(intent);
      expect(options?.signal?.aborted).toBe(false);
      expect(f.journal.read()).toEqual([original]);
      expect(f.owner.getSnapshot()).toMatchObject({
        busy: true,
        entries: [{ status: "issuing" }],
      });
      return receipt;
    });
    await expect(f.owner.issue(intent.requestId, selection())).resolves.toEqual(
      receipt,
    );
    expect(f.owner.getSnapshot()).toMatchObject({
      busy: false,
      entries: [
        { receipt, status: "observed", receiptSaved: true, hasMaterial: true },
      ],
    });
    expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    expect(f.owner.issuedMaterial(intent.requestId, receipt.issuedAt)).toEqual({
      resetId: receipt.resetId,
      token,
      expiresAt: receipt.expiresAt,
    });
    const snapshot = JSON.stringify(f.owner.getSnapshot());
    expect(snapshot).not.toContain(token);
    expect(snapshot).not.toContain(tokenDigest);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
    for (const item of [
      f.owner.getSnapshot(),
      f.owner.getSnapshot().entries,
      f.owner.getSnapshot().entries[0],
      f.owner.getSnapshot().entries[0]?.target,
    ])
      expect(Object.isFrozen(item)).toBe(true);
    f.owner.dispose();
  });
  it("returns known historical issuance without a second generation or dispatch", async () => {
    const f = setup();
    await f.owner.issue(intent.requestId, selection());
    await expect(f.owner.issue(intent.requestId, selection())).resolves.toEqual(
      receipt,
    );
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
    await expect(
      f.owner.issue(intent.requestId, {
        ...selection(),
        target: { ...selection().target, userVersion: 3 },
      }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    f.owner.dispose();
  });
  it("recovers after reload through reads only and never reconstructs raw material", async () => {
    const first = setup();
    first.journal.put(intent);
    first.owner.dispose();
    const f = setup(first.storage);
    f.owner.recover();
    expect(f.owner.getSnapshot()).toMatchObject({
      entries: [{ status: "uncertain", hasMaterial: false }],
    });
    await expect(
      f.owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
    f.read.mockResolvedValueOnce(null);
    await expect(f.owner.checkOriginal(intent.requestId)).resolves.toBeNull();
    expect(f.owner.getSnapshot().entries[0]?.status).toBe("not-recorded");
    await expect(
      f.owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await expect(f.owner.checkOriginal(intent.requestId)).resolves.toEqual(
      receipt,
    );
    expect(() =>
      f.owner.issuedMaterial(intent.requestId, receipt.issuedAt),
    ).toThrow();
    f.read.mockResolvedValue(null);
    await expect(f.owner.checkOriginal(intent.requestId)).resolves.toEqual(
      receipt,
    );
    expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    f.owner.dispose();
  });
  it("keeps uncertain issuance and resolves its original without another mutation", async () => {
    const f = setup();
    f.issue.mockRejectedValue(new Error("private transport diagnostic"));
    await expect(
      f.owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    expect(f.owner.getSnapshot()).toMatchObject({
      entries: [{ status: "uncertain", hasMaterial: true, receipt: null }],
    });
    expect(() =>
      f.owner.issuedMaterial(intent.requestId, receipt.issuedAt),
    ).toThrow();
    await f.owner.checkOriginal(intent.requestId);
    expect(
      f.owner.issuedMaterial(intent.requestId, receipt.issuedAt).token,
    ).toBe(token);
    expect(f.issue).toHaveBeenCalledOnce();
    f.owner.dispose();
  });
  it("retains committed receipt when persistence fails and repairs storage without another request", async () => {
    const f = setup();
    f.observe.mockImplementationOnce(() => {
      throw new Error("private storage diagnostic");
    });
    await expect(f.owner.issue(intent.requestId, selection())).resolves.toEqual(
      receipt,
    );
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [{ receipt, receiptSaved: false }],
    });
    await expect(f.owner.checkOriginal(intent.requestId)).resolves.toEqual(
      receipt,
    );
    expect(f.read).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    expect(f.owner.getSnapshot().entries[0]?.receiptSaved).toBe(true);
    f.owner.dispose();
  });
  it("marks a retained receipt unsaved after storage deletion and repairs it without a server request", async () => {
    const f = setup();
    await f.owner.issue(intent.requestId, selection());
    f.storage.clear();
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [{ receipt, receiptSaved: false }],
    });
    expect(await f.owner.checkOriginal(intent.requestId)).toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: false,
      entries: [{ receipt, receiptSaved: true }],
    });
    expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
    f.owner.dispose();
    const reloaded = setup(f.storage);
    expect(reloaded.owner.recover()).toMatchObject({
      recoveryError: false,
      entries: [{ receipt, receiptSaved: true, hasMaterial: false }],
    });
    reloaded.owner.dispose();
  });
  it("keeps recovery failure visible until every removed receipt is saved, including a failed repair", async () => {
    const f = setup(),
      second = { ...receipt, requestId: id(4600), resetId: id(4601) };
    await f.owner.issue(intent.requestId, selection());
    f.issue.mockResolvedValueOnce(second);
    await f.owner.issue(second.requestId, selection());
    f.storage.clear();
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [{ receiptSaved: false }, { receiptSaved: false }],
    });
    await f.owner.checkOriginal(intent.requestId);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [{ receiptSaved: true }, { receiptSaved: false }],
    });
    f.observe.mockImplementationOnce(() => {
      throw new Error("Synthetic receipt storage failure");
    });
    expect(await f.owner.checkOriginal(second.requestId)).toEqual(second);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [{ receiptSaved: true }, { receiptSaved: false }],
    });
    await f.owner.checkOriginal(second.requestId);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: false,
      entries: [{ receiptSaved: true }, { receiptSaved: true }],
    });
    expect(f.issue).toHaveBeenCalledTimes(2);
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.read).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it("refuses to dispatch when intent persistence fails", async () => {
    const f = setup();
    f.put.mockImplementationOnce(() => {
      throw new Error("private storage diagnostic");
    });
    await expect(
      f.owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.owner.getSnapshot()).toMatchObject({
      busy: false,
      recoveryError: true,
      entries: [],
    });
    await expect(f.owner.issue(intent.requestId, selection())).resolves.toEqual(
      receipt,
    );
    f.owner.dispose();
  });
  it.each([
    null,
    { token: "bad", tokenDigest },
    { token, tokenDigest: "cd".repeat(32) },
    { token, tokenDigest, password: "private" },
  ])("refuses invalid or mismatched generated material %#", async (value) => {
    const f = setup();
    f.input.tokens.generate = vi.fn(() => ({ token, tokenDigest }));
    f.generate.mockReturnValue(value);
    await expect(
      f.owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(f.put).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it("captures ports, context and selection before mutable caller changes", async () => {
    const f = setup(),
      mutable = { ...selection(), target: { ...selection().target } };
    f.input.context.userId = id(9);
    f.input.projectReference = "b".repeat(20);
    f.input.data.issueInstanceMemberReset = vi.fn();
    f.input.tokens.generate = vi.fn();
    f.put.mockImplementationOnce((command) => {
      mutable.target.userVersion = 9;
      createBrowserInstanceMemberResetIssueJournal(f.storage, scope).put(
        command,
      );
    });
    await expect(f.owner.issue(intent.requestId, mutable)).resolves.toEqual(
      receipt,
    );
    expect(f.issue.mock.calls[0]?.[0].userId).toBe(scope.actorId);
    expect(f.issue.mock.calls[0]?.[1]).toEqual(intent);
    expect(f.generate).toHaveBeenCalledOnce();
    f.owner.dispose();
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "retires the owner and raw material on current %s",
    async (code) => {
      const f = setup();
      await f.owner.issue(intent.requestId, selection());
      f.read.mockRejectedValue(platformError(code));
      await expect(
        f.owner.checkOriginal(intent.requestId),
      ).rejects.toMatchObject({ code });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "closed",
        entries: [],
        busy: false,
      });
      expect(f.invalidated).toHaveBeenCalledWith(
        expect.objectContaining({ code }),
      );
      expect(() =>
        f.owner.issuedMaterial(intent.requestId, receipt.issuedAt),
      ).toThrow();
      expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    },
  );
  it("drops material after a definitive target-version refusal", async () => {
    const f = setup();
    f.issue.mockRejectedValue(platformError("version_conflict"));
    await expect(
      f.owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "version_conflict" });
    expect(f.owner.getSnapshot()).toMatchObject({
      entries: [{ hasMaterial: false }],
      busy: false,
    });
    f.owner.dispose();
  });
  it.each(["issue", "read"] as const)(
    "sanitizes a hostile %s domain-error code without exposing diagnostic values",
    async (kind) => {
      const f = setup();
      const failure = new DomainError("invalid_input");
      Object.defineProperty(failure, "code", {
        value: "private diagnostic value",
      });
      if (kind === "issue") f.issue.mockRejectedValue(failure);
      else {
        f.journal.put(intent);
        f.read.mockRejectedValue(failure);
      }
      await expect(
        kind === "issue"
          ? f.owner.issue(intent.requestId, selection())
          : f.owner.checkOriginal(intent.requestId),
      ).rejects.toMatchObject({
        code: kind === "issue" ? "transport_outcome_unknown" : "retry_later",
      });
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
        "private diagnostic value",
      );
      f.owner.dispose();
    },
  );
  it.each(["issue", "read"] as const)(
    "refuses malformed or mismatched %s replies",
    async (kind) => {
      const f = setup(),
        bad = { ...receipt, actorId: id(9) };
      if (kind === "issue") f.issue.mockResolvedValue(bad);
      else {
        f.journal.put(intent);
        f.read.mockResolvedValue(bad);
      }
      await expect(
        kind === "issue"
          ? f.owner.issue(intent.requestId, selection())
          : f.owner.checkOriginal(intent.requestId),
      ).rejects.toMatchObject({
        code: kind === "issue" ? "transport_outcome_unknown" : "retry_later",
      });
      expect(f.owner.getSnapshot().entries[0]?.receipt).toBeNull();
      f.owner.dispose();
    },
  );
  it.each(["issue", "read"] as const)(
    "cancels %s before dispatch without generating or reading",
    async (kind) => {
      const f = setup(),
        caller = new AbortController();
      caller.abort();
      await expect(
        kind === "issue"
          ? f.owner.issue(intent.requestId, selection(), {
              signal: caller.signal,
            })
          : f.owner.checkOriginal(intent.requestId, { signal: caller.signal }),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(f.issue).not.toHaveBeenCalled();
      expect(f.read).not.toHaveBeenCalled();
      expect(f.generate).not.toHaveBeenCalled();
      f.owner.dispose();
    },
  );
  it.each(["issue", "read"] as const)(
    "interrupts uncooperative %s effects and ignores their late replies",
    async (kind) => {
      const f = setup(),
        held = deferred<typeof receipt>(),
        caller = new AbortController();
      if (kind === "issue") f.issue.mockReturnValue(held.promise);
      else {
        f.journal.put(intent);
        f.read.mockReturnValue(held.promise);
      }
      const pending =
        kind === "issue"
          ? f.owner.issue(intent.requestId, selection(), {
              signal: caller.signal,
            })
          : f.owner.checkOriginal(intent.requestId, { signal: caller.signal });
      const outcome = expect(pending).rejects.toMatchObject({
        code: kind === "issue" ? "transport_outcome_unknown" : "cancelled",
      });
      await vi.waitFor(() =>
        expect(kind === "issue" ? f.issue : f.read).toHaveBeenCalledOnce(),
      );
      caller.abort();
      await outcome;
      held.resolve(receipt);
      await Promise.resolve();
      expect(f.owner.getSnapshot()).toMatchObject({
        busy: false,
        entries: [{ receipt: null, status: "uncertain" }],
      });
      expect(f.observe).not.toHaveBeenCalled();
      f.owner.dispose();
    },
  );
  it.each(["close", "dispose", "parent"] as const)(
    "withdraws all transient state on %s and preserves durable recovery",
    async (kind) => {
      const f = setup(),
        held = deferred<typeof receipt>();
      f.issue.mockReturnValue(held.promise);
      const outcome = expect(
        f.owner.issue(intent.requestId, selection()),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
      await vi.waitFor(() => expect(f.issue).toHaveBeenCalledOnce());
      if (kind === "parent") f.parent.abort();
      else f.owner[kind]();
      await outcome;
      held.resolve(receipt);
      await Promise.resolve();
      expect(f.owner.getSnapshot()).toMatchObject({
        entries: [],
        busy: false,
        status: kind === "close" ? "ready" : "closed",
      });
      expect(f.journal.read()).toEqual([original]);
      const next = setup(f.storage);
      await next.owner.checkOriginal(intent.requestId);
      expect(next.owner.getSnapshot().entries[0]?.hasMaterial).toBe(false);
      f.owner.dispose();
      next.owner.dispose();
    },
  );
  it.each(["generate", "put", "publish", "observe", "settle"] as const)(
    "lets synchronous %s retirement win over issuance",
    async (where) => {
      const f = setup();
      if (where === "generate")
        f.generate.mockImplementationOnce(() => {
          f.owner.close();
          return { token, tokenDigest };
        });
      if (where === "put") f.put.mockImplementationOnce(() => f.owner.close());
      if (where === "observe")
        f.observe.mockImplementationOnce(() => f.owner.close());
      if (where === "publish" || where === "settle")
        f.owner.subscribe(() => {
          const state = f.owner.getSnapshot();
          if (
            state.entries.length &&
            (where === "publish" ? state.busy : !state.busy)
          )
            f.owner.close();
        });
      await expect(
        f.owner.issue(intent.requestId, selection()),
      ).rejects.toMatchObject({
        code:
          where === "observe" || where === "settle"
            ? "transport_outcome_unknown"
            : "cancelled",
      });
      expect(f.owner.getSnapshot()).toMatchObject({ busy: false, entries: [] });
      if (["generate", "put", "publish"].includes(where))
        expect(f.issue).not.toHaveBeenCalled();
      f.owner.dispose();
    },
  );
  it("refuses nested work while retirement publishes and removes listeners on disposal", async () => {
    const f = setup();
    let nested: Promise<unknown> | undefined;
    const listener = vi.fn(() => {
      nested = expect(
        f.owner.issue(intent.requestId, selection()),
      ).rejects.toMatchObject({ code: "cancelled" });
    });
    f.owner.subscribe(listener);
    f.owner.close();
    await nested;
    f.owner.dispose();
    await nested;
    const calls = listener.mock.calls.length;
    f.owner.subscribe(listener)();
    f.owner.dispose();
    expect(listener).toHaveBeenCalledTimes(calls);
    expect(f.issue).not.toHaveBeenCalled();
  });
  it("withdraws an older owned capability when issuing a deliberate new grant for the same target", async () => {
    const f = setup();
    await f.owner.issue(intent.requestId, selection());
    const replacement = "02".repeat(32);
    f.generate.mockReturnValue({
      token: replacement,
      tokenDigest: instanceInvitationTokenDigest(replacement),
    });
    await f.owner.issue(id(4600), selection());
    expect(() =>
      f.owner.issuedMaterial(intent.requestId, receipt.issuedAt),
    ).toThrow();
    expect(f.owner.issuedMaterial(id(4600), receipt.issuedAt).token).toBe(
      replacement,
    );
    expect(f.owner.getSnapshot().entries).toHaveLength(2);
    expect(f.issue).toHaveBeenCalledTimes(2);
    f.owner.dispose();
  });
  it("drops expired material and retains only historical evidence", async () => {
    const f = setup();
    await f.owner.issue(intent.requestId, selection());
    expect(() =>
      f.owner.issuedMaterial(intent.requestId, receipt.expiresAt),
    ).toThrow();
    expect(f.owner.getSnapshot().entries[0]).toMatchObject({
      hasMaterial: false,
      receipt,
    });
    expect(() =>
      f.owner.issuedMaterial(intent.requestId, receipt.issuedAt),
    ).toThrow();
    f.owner.dispose();
  });
  it("bounds scheduled recovery and cancels a queued read before dispatch", async () => {
    const f = setup(),
      batches = createReadBatches(),
      held = deferred<void>(),
      head = batches.run(() => held.promise, new AbortController().signal),
      owner = create({ ...f.input, readBatches: batches }),
      caller = new AbortController();
    f.journal.put(intent);
    const outcome = expect(
      owner.checkOriginal(intent.requestId, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    caller.abort();
    await outcome;
    held.resolve();
    await head;
    expect(f.read).not.toHaveBeenCalled();
    owner.dispose();
    f.owner.dispose();
  });
  it("keeps damaged recovery separate from authority refusal and allows a later explicit repair", async () => {
    const f = setup();
    f.readJournal.mockImplementationOnce(() => {
      throw new Error("private corrupt storage");
    });
    expect(f.owner.recover()).toMatchObject({
      status: "ready",
      recoveryError: true,
      entries: [],
    });
    expect(f.invalidated).not.toHaveBeenCalled();
    f.journal.put(intent);
    expect(f.owner.recover()).toMatchObject({
      recoveryError: false,
      entries: [{ status: "uncertain" }],
    });
    f.owner.dispose();
  });
  it("refuses wrong namespace records without partially admitting earlier valid originals", () => {
    const f = setup();
    f.readJournal.mockReturnValue([
      original,
      { ...original, scope: { ...scope, actorId: id(9) } },
    ]);
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [],
    });
    f.owner.dispose();
  });
  it("requires hosted, valid scope and respects an already retired parent", async () => {
    const f = setup();
    expect(() =>
      create({ ...f.input, context: { ...f.input.context, mode: "local" } }),
    ).toThrow();
    expect(() =>
      create({ ...f.input, context: { ...f.input.context, userId: "bad" } }),
    ).toThrow();
    expect(() => create({ ...f.input, projectReference: "bad" })).toThrow();
    f.parent.abort();
    const owner = create(f.input);
    await expect(
      owner.issue(intent.requestId, selection()),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(owner.getSnapshot().status).toBe("closed");
  });
});
