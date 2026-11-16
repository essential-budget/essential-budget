import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  parseInstanceMemberResetOutcome,
  parseInstanceMemberResetRedeem,
  type InstanceMemberResetOutcome,
} from "@essential-budget/core/instance-member-reset";
import { parseInstanceMemberResetRecord } from "@essential-budget/core/instance-member-reset-recovery";
import { createInstanceMemberResetSession as create } from "../src/instance-member-reset-session.js";
import { createBrowserInstanceMemberResetJournal } from "../src/instance-member-reset-journal.js";
import type { InstanceMemberResetTransport } from "../src/hosted-instance-member-reset.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
import { createReadBatches } from "../src/read-batches.js";
import { storageFixture } from "./instance-admission-browser-fixture.js";
import { deferredAuth as deferred } from "./browser-auth-fixture.js";
import {
  resetRecoveryId as id,
  resetRecoveryScope as scope,
  resetRecoveryIntent as baseIntent,
  resetCommitted as committed,
  resetAttempting as attempting,
  resetAbsent as absent,
  resetRefused as refused,
} from "./instance-member-reset-recovery-fixture.js";
const token = "ab".repeat(32),
  password = "  synthetic chosen password  ",
  intent = { ...baseIntent, tokenDigest: instanceInvitationTokenDigest(token) },
  original = { version: 1, scope, intent, outcome: null },
  request = {
    command: "instance-member-reset.redeem",
    resetId: intent.resetId,
    requestId: intent.requestId,
    token,
    password,
  };

function setup(storage = storageFixture().storage) {
  const parent = new AbortController(),
    journal = createBrowserInstanceMemberResetJournal(storage, scope);
  const raw = {
    read: journal.read.bind(journal),
    put: journal.put.bind(journal),
    observe: journal.observe.bind(journal),
  };
  const readJournal = vi.spyOn(journal, "read"),
    put = vi.spyOn(journal, "put"),
    observe = vi.spyOn(journal, "observe");
  const redeem = vi.fn<InstanceMemberResetTransport["redeem"]>(
    async (value, options) => {
      const parsed = parseInstanceMemberResetRedeem(value);
      options.dispatched();
      return parseInstanceMemberResetOutcome({
        ...committed,
        resetId: parsed.resetId,
        requestId: parsed.requestId,
      });
    },
  );
  const read = vi.fn<InstanceMemberResetTransport["recover"]>(async () =>
    parseInstanceMemberResetOutcome(committed),
  );
  const input = {
    scope: { ...scope },
    lifetime: parent.signal,
    journal,
    transport: { redeem, recover: read },
  };
  return {
    owner: create(input),
    input,
    parent,
    journal,
    raw,
    readJournal,
    put,
    observe,
    redeem,
    read,
    storage,
  };
}

describe("scoped reset redemption and original recovery ownership", () => {
  it("is lazy, persists before dispatch and exposes immutable state without credential material", async () => {
    const f = setup();
    expect(f.readJournal).not.toHaveBeenCalled();
    f.redeem.mockImplementation(async (value, options) => {
      expect(value).toEqual(request);
      expect(f.journal.read()).toEqual([original]);
      expect(f.owner.getSnapshot()).toMatchObject({
        busy: true,
        entries: [{ status: "redeeming" }],
      });
      options.dispatched();
      return parseInstanceMemberResetOutcome(committed);
    });
    expect(await f.owner.redeem(request)).toEqual(committed);
    const state = f.owner.getSnapshot();
    expect(state).toMatchObject({
      busy: false,
      recoveryError: false,
      entries: [{ status: "observed", outcomeSaved: true, outcome: committed }],
    });
    for (const value of [
      state,
      state.entries,
      state.entries[0],
      state.entries[0]?.outcome,
    ])
      expect(Object.isFrozen(value)).toBe(true);
    for (const privateValue of [token, intent.tokenDigest, password])
      expect(JSON.stringify(state)).not.toContain(privateValue);
    expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    expect(f.redeem).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it.each([absent, attempting, committed, refused])(
    "returns recorded $state history without repeating redemption",
    async (outcome) => {
      const f = setup();
      f.journal.put(intent);
      f.journal.observe(intent, outcome);
      expect(
        await f.owner.redeem({
          ...request,
          password: "a different chosen password",
        }),
      ).toEqual(outcome);
      expect(f.redeem).not.toHaveBeenCalled();
      expect(f.read).not.toHaveBeenCalled();
      await expect(
        f.owner.redeem({ ...request, token: "ef".repeat(32) }),
      ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
      f.owner.dispose();
    },
  );
  it("never dispatches a restored uncertain original or a second original for the same grant", async () => {
    const f = setup();
    f.journal.put(intent);
    expect(f.owner.recover()).toMatchObject({
      entries: [{ status: "uncertain", outcome: null }],
    });
    await expect(f.owner.redeem(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(
      f.owner.redeem({ ...request, requestId: id(8) }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    expect(f.redeem).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([original]);
    f.owner.dispose();
  });
  it("recovers a lost reply by the exact original read and binds subsequent reads to the observed instance", async () => {
    const first = setup();
    first.redeem.mockImplementation(async (value, options) => {
      expect(value).toEqual(request);
      options.dispatched();
      throw new Error(password);
    });
    await expect(first.owner.redeem(request)).rejects.toEqual(
      platformError("transport_outcome_unknown", intent.requestId),
    );
    first.owner.dispose();
    const f = setup(first.storage);
    expect(f.owner.recover()).toMatchObject({
      entries: [{ outcome: null, status: "uncertain" }],
    });
    expect(await f.owner.checkOriginal(intent.requestId, token)).toEqual(
      committed,
    );
    expect(f.read.mock.calls[0]![0]).toEqual({
      command: "instance-member-reset.recover",
      resetId: intent.resetId,
      requestId: intent.requestId,
      token,
    });
    expect(f.read.mock.calls[0]![1]).not.toHaveProperty("instanceId");
    expect(await f.owner.checkOriginal(intent.requestId, token)).toEqual(
      committed,
    );
    expect(f.read.mock.calls[1]![1].instanceId).toBe(committed.instanceId);
    expect(f.redeem).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it("preserves observed progress over later absent reads without granting another dispatch", async () => {
    const f = setup();
    f.journal.put(intent);
    for (const outcome of [absent, attempting, committed, absent])
      f.read.mockResolvedValueOnce(parseInstanceMemberResetOutcome(outcome));
    for (const expected of [absent, attempting, committed, committed])
      expect(await f.owner.checkOriginal(intent.requestId, token)).toEqual(
        expected,
      );
    expect(await f.owner.redeem(request)).toEqual(committed);
    expect(f.redeem).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    f.owner.dispose();
  });
  it.each([null, "private", "ef".repeat(32), { token, password }])(
    "refuses invalid or mismatched capability re-entry before transport %#",
    async (material) => {
      const f = setup();
      f.journal.put(intent);
      await expect(
        f.owner.checkOriginal(intent.requestId, material),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(f.read).not.toHaveBeenCalled();
      expect(f.redeem).not.toHaveBeenCalled();
      f.owner.dispose();
    },
  );
  it("preserves a validated outcome in memory after save failure and repairs only local storage", async () => {
    const f = setup();
    f.observe.mockImplementationOnce(() => {
      throw new Error(password);
    });
    expect(await f.owner.redeem(request)).toEqual(committed);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [
        {
          outcome: committed,
          outcomeSaved: false,
          error: { code: "retry_later" },
        },
      ],
    });
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [{ outcome: committed, outcomeSaved: false }],
    });
    expect(await f.owner.repairOutcome(intent.requestId)).toEqual(committed);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: false,
      entries: [{ outcomeSaved: true, error: null }],
    });
    expect(f.redeem).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    f.owner.dispose();
  });
  it("repairs external journal loss without pretending the known outcome is still saved", async () => {
    const f = setup();
    await f.owner.redeem(request);
    f.storage.clear();
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [{ outcome: committed, outcomeSaved: false }],
    });
    await f.owner.repairOutcome(intent.requestId);
    expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    expect(f.redeem).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it("requires persistence before dispatch and reports a failed original write", async () => {
    const f = setup();
    f.put.mockImplementationOnce(() => {
      throw new Error(password);
    });
    await expect(f.owner.redeem(request)).rejects.toEqual(
      platformError("retry_later", intent.requestId),
    );
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [],
    });
    expect(f.redeem).not.toHaveBeenCalled();
    expect(await f.owner.redeem(request)).toEqual(committed);
    f.owner.dispose();
  });
  it("treats an original written before a lost storage reply as recovery-only", async () => {
    const f = setup();
    f.put.mockImplementationOnce((value) => {
      f.raw.put(value);
      throw new Error(password);
    });
    await expect(f.owner.redeem(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(f.owner.redeem(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.redeem).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([original]);
    f.owner.dispose();
  });
  it("distinguishes unavailable storage from authority and permits explicit recovery", async () => {
    const f = setup();
    f.journal.put(intent);
    f.readJournal.mockImplementationOnce(() => {
      throw new Error(password);
    });
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      error: { code: "retry_later" },
    });
    expect(f.owner.recover()).toMatchObject({
      status: "ready",
      recoveryError: false,
      error: null,
      entries: [{ outcome: null }],
    });
    expect(f.read).not.toHaveBeenCalled();
    expect(f.redeem).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it.each(["instance", "attempt", "terminal", "scope"])(
    "retains memory and refuses conflicting %s journal evidence",
    async (kind) => {
      const f = setup();
      await f.owner.redeem(request);
      const record = {
        ...original,
        outcome:
          kind === "instance"
            ? { ...committed, instanceId: id(9) }
            : kind === "attempt"
              ? { ...committed, attemptedAt: "2026-11-16T12:00:00.001Z" }
              : kind === "terminal"
                ? refused
                : committed,
        scope: kind === "scope" ? { ...scope, userId: id(9) } : scope,
      };
      f.readJournal.mockReturnValueOnce([
        parseInstanceMemberResetRecord(record),
      ]);
      expect(f.owner.recover()).toMatchObject({
        recoveryError: true,
        entries: [{ outcome: committed }],
      });
      expect(f.redeem).toHaveBeenCalledOnce();
      expect(f.read).not.toHaveBeenCalled();
      f.owner.dispose();
    },
  );
  it("captures exact request, scope and ports before storage callbacks can change them", async () => {
    const f = setup(),
      mutable = { ...request };
    f.input.scope.connectionId = id(9);
    f.input.transport.redeem = vi.fn();
    f.input.journal.put = vi.fn();
    f.put.mockImplementationOnce((value) => {
      mutable.password = "changed";
      mutable.requestId = id(9);
      f.raw.put(value);
    });
    expect(await f.owner.redeem(mutable)).toEqual(committed);
    expect(f.redeem.mock.calls[0]![0]).toEqual(request);
    expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    f.owner.dispose();
  });
  it.each(["caller", "parent", "close", "dispose"])(
    "retires %s after dispatch and suppresses an uncooperative late result",
    async (kind) => {
      const f = setup(),
        caller = new AbortController(),
        gate = deferred<Readonly<InstanceMemberResetOutcome>>();
      f.redeem.mockImplementation((value, options) => {
        expect(value).toEqual(request);
        options.dispatched();
        return gate.promise;
      });
      const pending = f.owner.redeem(request, { signal: caller.signal });
      await vi.waitFor(() => expect(f.redeem).toHaveBeenCalledOnce());
      if (kind === "caller") caller.abort();
      else if (kind === "parent") f.parent.abort();
      else if (kind === "close") f.owner.close();
      else f.owner.dispose();
      await expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      gate.resolve(parseInstanceMemberResetOutcome(committed));
      await gate.promise;
      await Promise.resolve();
      expect(f.journal.read()).toEqual([original]);
      expect(f.owner.getSnapshot().busy).toBe(false);
      if (kind !== "caller") expect(f.owner.getSnapshot().entries).toEqual([]);
      f.owner.dispose();
    },
  );
  it.each(["close", "dispose", "parent"])(
    "lets %s during publication cancel before dispatch",
    async (kind) => {
      const f = setup();
      const stop = f.owner.subscribe(() => {
        if (!f.owner.getSnapshot().busy) return;
        if (kind === "close") f.owner.close();
        else if (kind === "dispose") f.owner.dispose();
        else f.parent.abort();
      });
      await expect(f.owner.redeem(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(f.redeem).not.toHaveBeenCalled();
      expect(f.journal.read()).toEqual([original]);
      stop();
      f.owner.dispose();
    },
  );
  it.each(["read", "put", "observe"])(
    "fences synchronous retirement inside journal %s",
    async (kind) => {
      const f = setup();
      if (kind === "read")
        f.readJournal.mockImplementationOnce(() => {
          f.owner.close();
          return [];
        });
      if (kind === "put")
        f.put.mockImplementationOnce((value) => {
          f.raw.put(value);
          f.owner.close();
        });
      if (kind === "observe")
        f.observe.mockImplementationOnce((value, outcome) => {
          f.raw.observe(value, outcome);
          f.owner.close();
        });
      await expect(f.owner.redeem(request)).rejects.toMatchObject({
        code: kind === "observe" ? "transport_outcome_unknown" : "cancelled",
      });
      expect(f.owner.getSnapshot().entries).toEqual([]);
      expect(f.redeem).toHaveBeenCalledTimes(kind === "observe" ? 1 : 0);
      f.owner.dispose();
    },
  );
  it("does not return an old-view success after a settled observer closes the view", async () => {
    const f = setup();
    let retired = false;
    const stop = f.owner.subscribe(() => {
      const state = f.owner.getSnapshot();
      if (
        !retired &&
        !state.busy &&
        state.entries[0]?.outcome?.state === "committed"
      ) {
        retired = true;
        f.owner.close();
      }
    });
    await expect(f.owner.redeem(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    expect(f.owner.getSnapshot().entries).toEqual([]);
    stop();
    f.owner.dispose();
  });
  it("bounds reads through the shared scheduler and removes cancelled waiting recovery", async () => {
    const f = setup(),
      scheduler = createReadBatches(),
      gate = deferred<void>(),
      caller = new AbortController();
    f.owner.dispose();
    f.journal.put(intent);
    const blocker = scheduler.run(
      () => gate.promise,
      new AbortController().signal,
    );
    const owner = create({ ...f.input, readBatches: scheduler });
    const pending = owner.checkOriginal(intent.requestId, token, {
      signal: caller.signal,
    });
    caller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    gate.resolve();
    await blocker;
    expect(f.read).not.toHaveBeenCalled();
    owner.dispose();
  });
  it("keeps busy and close transitions exclusive while permitting a later deliberate reopen", async () => {
    const f = setup(),
      gate = deferred<Readonly<InstanceMemberResetOutcome>>();
    f.redeem.mockImplementation((value, options) => {
      expect(value).toEqual(request);
      options.dispatched();
      return gate.promise;
    });
    const pending = f.owner.redeem(request);
    await vi.waitFor(() => expect(f.redeem).toHaveBeenCalledOnce());
    await expect(
      f.owner.redeem({ ...request, resetId: id(8), requestId: id(9) }),
    ).rejects.toMatchObject({ code: "retry_later" });
    f.owner.close();
    await expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    gate.resolve(parseInstanceMemberResetOutcome(committed));
    expect(f.owner.recover()).toMatchObject({
      status: "ready",
      entries: [{ outcome: null }],
    });
    await expect(f.owner.redeem(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.owner.dispose();
  });
  it.each([
    null,
    {},
    { ...request, token: "bad" },
    { ...request, password: "" },
    { ...request, tokenDigest: intent.tokenDigest },
  ])(
    "validates transient input before storage or transport %#",
    async (value) => {
      const f = setup();
      await expect(f.owner.redeem(value)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(f.readJournal).not.toHaveBeenCalled();
      expect(f.redeem).not.toHaveBeenCalled();
      f.owner.dispose();
    },
  );
  it("keeps missing originals, missing outcomes and closed ownership explicit", async () => {
    const f = setup();
    await expect(f.owner.checkOriginal(id(9), token)).rejects.toMatchObject({
      code: "not_found",
    });
    f.journal.put(intent);
    await expect(f.owner.repairOutcome(intent.requestId)).rejects.toMatchObject(
      { code: "not_found" },
    );
    const caller = new AbortController();
    caller.abort();
    await expect(
      f.owner.checkOriginal(intent.requestId, token, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    f.owner.dispose();
    f.owner.close();
    expect(f.owner.getSnapshot().status).toBe("closed");
    await expect(f.owner.redeem(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.redeem).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });
  it.each(["request", "reset", "private"])(
    "rejects a %s-invalid transport result without saving it",
    async (kind) => {
      const f = setup();
      const invalid = Object.assign(
        {},
        parseInstanceMemberResetOutcome({
          ...committed,
          ...(kind === "request" ? { requestId: id(9) } : {}),
          ...(kind === "reset" ? { resetId: id(9) } : {}),
        }),
        kind === "private" ? { password } : {},
      );
      f.redeem.mockImplementation(async (_value, options) => {
        options.dispatched();
        return invalid;
      });
      await expect(f.owner.redeem(request)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(f.journal.read()).toEqual([original]);
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(password);
      f.read.mockResolvedValueOnce(invalid);
      await expect(
        f.owner.checkOriginal(intent.requestId, token),
      ).rejects.toMatchObject({ code: "retry_later" });
      expect(f.journal.read()).toEqual([original]);
      f.owner.dispose();
    },
  );
  it("preserves a known original when a remote read contradicts its instance or terminal result", async () => {
    const f = setup();
    await f.owner.redeem(request);
    for (const outcome of [{ ...committed, instanceId: id(9) }, refused]) {
      f.read.mockResolvedValueOnce(parseInstanceMemberResetOutcome(outcome));
      await expect(
        f.owner.checkOriginal(intent.requestId, token),
      ).rejects.toMatchObject({ code: "retry_later" });
      expect(f.owner.getSnapshot().entries[0]?.outcome).toEqual(committed);
      expect(f.journal.read()).toEqual([{ ...original, outcome: committed }]);
    }
    f.owner.dispose();
  });
  it.each(["close", "dispose", "caller"])(
    "cancels a late original read on %s without publishing or saving its response",
    async (kind) => {
      const f = setup(),
        caller = new AbortController(),
        gate = deferred<Readonly<InstanceMemberResetOutcome>>();
      f.journal.put(intent);
      f.read.mockReturnValueOnce(gate.promise);
      const pending = f.owner.checkOriginal(intent.requestId, token, {
        signal: caller.signal,
      });
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledOnce());
      if (kind === "close") f.owner.close();
      else if (kind === "dispose") f.owner.dispose();
      else caller.abort();
      await expect(pending).rejects.toMatchObject({ code: "cancelled" });
      gate.resolve(parseInstanceMemberResetOutcome(committed));
      await gate.promise;
      await Promise.resolve();
      expect(f.journal.read()).toEqual([original]);
      expect(
        f.owner.getSnapshot().entries.every((entry) => entry.outcome === null),
      ).toBe(true);
      f.owner.dispose();
    },
  );
  it("retains an unsaved result through a failed repair and retries storage without network", async () => {
    const f = setup();
    f.observe.mockImplementation(() => {
      throw new Error(password);
    });
    await f.owner.redeem(request);
    await expect(f.owner.repairOutcome(intent.requestId)).rejects.toMatchObject(
      { code: "retry_later" },
    );
    expect(f.owner.getSnapshot().entries[0]).toMatchObject({
      outcome: committed,
      outcomeSaved: false,
    });
    f.observe.mockImplementation(f.raw.observe);
    expect(await f.owner.repairOutcome(intent.requestId)).toEqual(committed);
    expect(f.redeem).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it("permits a different deliberate grant while an older original remains uncertain", async () => {
    const f = setup();
    f.journal.put(intent);
    const next = { ...request, requestId: id(9), resetId: id(8) };
    expect(await f.owner.redeem(next)).toMatchObject({
      requestId: id(9),
      resetId: id(8),
      state: "committed",
    });
    expect(f.journal.read()).toHaveLength(2);
    expect(f.redeem).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
    f.owner.dispose();
  });
  it("starts closed for an already retired parent and rejects an invalid scope before effects", async () => {
    const f = setup();
    f.owner.dispose();
    expect(() => create({ ...f.input, scope: {} })).toThrow();
    f.parent.abort();
    const owner = create(f.input);
    expect(owner.getSnapshot().status).toBe("closed");
    await expect(owner.redeem(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.readJournal).not.toHaveBeenCalled();
    expect(f.redeem).not.toHaveBeenCalled();
    owner.subscribe(() => {})();
    owner.dispose();
  });
  it("rejects synchronous attempts to reenter ownership during close publication", async () => {
    const f = setup();
    let failure: unknown;
    const stop = f.owner.subscribe(() => {
      try {
        f.owner.recover();
      } catch (cause) {
        failure = cause;
      }
    });
    f.owner.close();
    expect(failure).toMatchObject({ code: "cancelled" });
    expect(f.readJournal).not.toHaveBeenCalled();
    stop();
    f.owner.dispose();
  });
});
