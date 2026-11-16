import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { DomainError } from "@essential-budget/core/primitives";
import {
  parseInstanceOwnerRecoveryRequest,
  parseInstanceOwnerRecoveryReceipt,
} from "@essential-budget/core/instance-owner-recovery";
import { createInstanceOwnerRecoverySession as create } from "../src/instance-owner-recovery-session.js";
import { createBrowserInstanceOwnerRecoveryJournal } from "../src/instance-owner-recovery-journal.js";
import type { InstanceOwnerRecoveryTransport } from "../src/hosted-instance-owner-recovery.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
import { createReadBatches } from "../src/read-batches.js";
import { deferredAuth as deferred } from "./browser-auth-fixture.js";
import { storageFixture } from "./instance-admission-browser-fixture.js";
import {
  ownerRecoveryScope as scope,
  ownerRecoveryIntent,
  ownerRecoveryReceipt as receipt,
  ownerRecoveryId as id,
} from "./instance-owner-recovery-fixture.js";

const token = "01".repeat(32),
  tokenDigest = instanceInvitationTokenDigest(token),
  intent = { ...ownerRecoveryIntent, tokenDigest },
  credential = {
    projectReference: scope.projectReference,
    managementToken: "synthetic-private-proof",
  },
  selection = {
    command: "instance-owner-recovery.lookup",
    projectReference: scope.projectReference,
    instanceId: intent.instanceId,
    requestId: id(6),
    email: intent.target.email,
    status: "found",
    target: intent.target,
  },
  original = { version: 1, scope, intent, receipt: null };
function setup(storage = storageFixture().storage, batched = false) {
  const parent = new AbortController(),
    journal = createBrowserInstanceOwnerRecoveryJournal(storage, scope),
    readJournal = vi.spyOn(journal, "read"),
    put = vi.spyOn(journal, "put"),
    observe = vi.spyOn(journal, "observe"),
    issue = vi.fn<InstanceOwnerRecoveryTransport["issue"]>(
      async (raw, options) => {
        const request = parseInstanceOwnerRecoveryRequest(
          raw,
          scope.projectReference,
        );
        if (request.command !== "instance-owner-recovery.issue")
          throw new Error("Unexpected fixture command");
        options.dispatched();
        return parseInstanceOwnerRecoveryReceipt({
          ...receipt,
          requestId: request.requestId,
          instanceId: request.instanceId,
          target: request.target,
        });
      },
    ),
    read = vi.fn<InstanceOwnerRecoveryTransport["read"]>(async () =>
      parseInstanceOwnerRecoveryReceipt(receipt),
    ),
    generate = vi.fn<() => unknown>(() => ({ token, tokenDigest })),
    input = {
      scope: { ...scope },
      lifetime: parent.signal,
      transport: { issue, read },
      journal,
      tokens: { generate },
      ...(batched ? { readBatches: createReadBatches() } : {}),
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
    storage,
  };
}
function issueNow(f: ReturnType<typeof setup>, requestId = intent.requestId) {
  return f.owner.issue(requestId, selection, credential);
}
function readNow(f: ReturnType<typeof setup>, proof = credential) {
  return f.owner.checkOriginal(intent.instanceId, intent.requestId, proof);
}

describe("selected-connection owner recovery issuance state", () => {
  it("persists the exact original before dispatch and keeps credentials and code out of observable state", async () => {
    const f = setup();
    f.issue.mockImplementation(async (raw, options) => {
      expect(raw).toEqual({
        ...intent,
        managementToken: credential.managementToken,
      });
      expect(f.journal.read()).toEqual([original]);
      expect(f.owner.getSnapshot()).toMatchObject({
        busy: true,
        entries: [{ status: "issuing" }],
      });
      options.dispatched();
      return parseInstanceOwnerRecoveryReceipt(receipt);
    });
    expect(await issueNow(f)).toEqual(receipt);
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.owner.getSnapshot()).toMatchObject({
      busy: false,
      entries: [
        {
          instanceId: intent.instanceId,
          requestId: intent.requestId,
          status: "observed",
          receiptSaved: true,
          hasMaterial: true,
        },
      ],
    });
    expect(
      f.owner.issuedMaterial(
        intent.instanceId,
        intent.requestId,
        receipt.issuedAt,
      ),
    ).toEqual({
      resetId: receipt.resetId,
      token,
      expiresAt: receipt.expiresAt,
    });
    const publicState = JSON.stringify(f.owner.getSnapshot()),
      history = JSON.stringify(f.journal.read());
    for (const value of [token, credential.managementToken]) {
      expect(publicState).not.toContain(value);
      expect(history).not.toContain(value);
    }
    expect(Object.isFrozen(f.owner.getSnapshot())).toBe(true);
    expect(Object.isFrozen(f.owner.getSnapshot().entries)).toBe(true);
  });
  it("captures scope, operations, selection and credentials before external callbacks", async () => {
    const f = setup(),
      selected = structuredClone(selection),
      proof = { ...credential };
    f.input.scope.connectionId = id(9);
    f.input.transport.issue = vi.fn();
    f.input.tokens.generate = vi.fn();
    f.put.mockImplementation((raw) => {
      selected.target.email = "other@example.test";
      proof.managementToken = "changed-proof";
      createBrowserInstanceOwnerRecoveryJournal(f.storage, scope).put(raw);
    });
    expect(await f.owner.issue(intent.requestId, selected, proof)).toEqual(
      receipt,
    );
    expect(f.issue.mock.calls[0]![0]).toEqual({
      ...intent,
      managementToken: credential.managementToken,
    });
    expect(f.input.transport.issue).not.toHaveBeenCalled();
    expect(f.input.tokens.generate).not.toHaveBeenCalled();
  });
  it("returns only historical local success for an already observed original and never issues again", async () => {
    const f = setup();
    await issueNow(f);
    expect(await issueNow(f)).toEqual(receipt);
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
  });
  it("restores exact originals for read-only recovery after reload without retaining reset material", async () => {
    const first = setup();
    await issueNow(first);
    first.owner.close();
    const f = setup(first.storage, true);
    expect(f.owner.recover()).toMatchObject({
      entries: [{ receipt, status: "observed", hasMaterial: false }],
    });
    expect(
      await readNow(f, { ...credential, managementToken: "replacement-proof" }),
    ).toEqual(receipt);
    expect(f.read.mock.calls[0]![0]).toEqual({
      ...intent,
      command: "instance-owner-recovery.read",
      managementToken: "replacement-proof",
    });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(() =>
      f.owner.issuedMaterial(
        intent.instanceId,
        intent.requestId,
        receipt.issuedAt,
      ),
    ).toThrow();
  });
  it("keeps uncertain originals read-only even when a later read is absent", async () => {
    const first = setup();
    first.issue.mockImplementation(async (_raw, options) => {
      options.dispatched();
      throw new Error(credential.managementToken);
    });
    await expect(issueNow(first)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const f = setup(first.storage);
    f.read.mockResolvedValue(null);
    expect(f.owner.recover()).toMatchObject({
      entries: [{ status: "uncertain", hasMaterial: false }],
    });
    expect(await readNow(f)).toBeNull();
    expect(f.owner.getSnapshot()).toMatchObject({
      entries: [{ status: "not-recorded" }],
    });
    await expect(issueNow(f)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([original]);
  });
  it("never erases a historical receipt when a later authorized read is absent", async () => {
    const f = setup();
    await issueNow(f);
    f.read.mockResolvedValue(null);
    expect(await readNow(f)).toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      entries: [{ status: "observed", receipt }],
    });
    expect(f.issue).toHaveBeenCalledOnce();
  });
  it("preserves an unsaved validated receipt and repairs storage without a network request", async () => {
    const f = setup();
    f.observe.mockImplementation(() => {
      throw new Error("private storage failure");
    });
    expect(await issueNow(f)).toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [{ receipt, receiptSaved: false, hasMaterial: true }],
    });
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [{ receipt, receiptSaved: false }],
    });
    await expect(
      f.owner.repairReceipt(intent.instanceId, intent.requestId),
    ).rejects.toMatchObject({ code: "retry_later" });
    f.observe.mockImplementation((intent, receipt) =>
      createBrowserInstanceOwnerRecoveryJournal(f.storage, scope).observe(
        intent,
        receipt,
      ),
    );
    expect(
      await f.owner.repairReceipt(intent.instanceId, intent.requestId),
    ).toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: false,
      entries: [{ receiptSaved: true }],
    });
    expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
  });
  it("marks retained receipts unsaved when their storage records disappear and repairs without a network write", async () => {
    const f = setup();
    await issueNow(f);
    f.storage.clear();
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      entries: [{ receipt, receiptSaved: false }],
    });
    expect(
      await f.owner.repairReceipt(intent.instanceId, intent.requestId),
    ).toEqual(receipt);
    expect(f.journal.read()).toEqual([{ ...original, receipt }]);
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
  });
  it("an explicit original read still proves fresh credentials when a local receipt needs repair", async () => {
    const f = setup();
    f.observe.mockImplementation(() => {
      throw new Error("private storage failure");
    });
    await issueNow(f);
    expect(await readNow(f)).toEqual(receipt);
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.issue).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    {},
    { ...credential, projectReference: "b".repeat(20) },
    { ...credential, managementToken: "" },
    { ...credential, password: "private" },
  ])(
    "rejects invalid transient credentials before storage or network %#",
    async (proof) => {
      const f = setup();
      await expect(
        f.owner.issue(intent.requestId, selection, proof),
      ).rejects.toMatchObject({ code: "invalid_input" });
      await expect(
        f.owner.checkOriginal(intent.instanceId, intent.requestId, proof),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(f.readJournal).not.toHaveBeenCalled();
      expect(f.issue).not.toHaveBeenCalled();
      expect(f.read).not.toHaveBeenCalled();
    },
  );
  it.each([
    null,
    { ...selection, projectReference: "b".repeat(20) },
    { ...selection, email: "other@example.test" },
  ])(
    "refuses malformed or foreign selection before generating material %#",
    async (selected) => {
      const f = setup();
      await expect(
        f.owner.issue(intent.requestId, selected, credential),
      ).rejects.toBeDefined();
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.put).not.toHaveBeenCalled();
      expect(f.issue).not.toHaveBeenCalled();
    },
  );
  it.each(["not-found", "ambiguous", "ineligible"])(
    "refuses %s selection",
    async (status) => {
      const f = setup(),
        { target: unused, ...fields } = selection;
      void unused;
      await expect(
        f.owner.issue(intent.requestId, { ...fields, status }, credential),
      ).rejects.toMatchObject({ code: "denied" });
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.issue).not.toHaveBeenCalled();
    },
  );
  it.each([
    null,
    {},
    { token: "bad", tokenDigest },
    { token, tokenDigest: "ab".repeat(32) },
  ])("refuses malformed or mismatched token material %#", async (generated) => {
    const f = setup();
    f.generate.mockReturnValue(generated);
    await expect(issueNow(f)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.put).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
  });
  it("contains generator failure and storage failure before dispatch", async () => {
    const f = setup();
    f.generate.mockImplementation(() => {
      throw new Error(credential.managementToken);
    });
    await expect(issueNow(f)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    f.generate.mockReturnValue({ token, tokenDigest });
    f.put.mockImplementation(() => {
      throw new Error("private storage details");
    });
    await expect(issueNow(f)).rejects.toMatchObject({ code: "retry_later" });
    expect(f.issue).not.toHaveBeenCalled();
  });
  it("does not overwrite a conflicting existing original", async () => {
    const f = setup();
    f.journal.put({
      ...intent,
      tokenDigest: "ab".repeat(32),
      target: { ...intent.target, userVersion: 9 },
    });
    await expect(issueNow(f)).rejects.toMatchObject({
      code: "duplicate_request_mismatch",
    });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
  });
  it("isolates histories with identical request IDs in different instances", async () => {
    const f = setup();
    await issueNow(f);
    expect(
      await f.owner.issue(
        intent.requestId,
        { ...selection, instanceId: id(9) },
        credential,
      ),
    ).toMatchObject({ instanceId: id(9) });
    expect(f.owner.getSnapshot().entries).toHaveLength(2);
    expect(f.journal.read()).toHaveLength(2);
    expect(
      f.owner.issuedMaterial(
        intent.instanceId,
        intent.requestId,
        receipt.issuedAt,
      ),
    ).toMatchObject({ token });
  });
  it("withdraws earlier view material when issuing another grant to the same target", async () => {
    const f = setup();
    await issueNow(f);
    await issueNow(f, id(9));
    expect(() =>
      f.owner.issuedMaterial(
        intent.instanceId,
        intent.requestId,
        receipt.issuedAt,
      ),
    ).toThrow();
    expect(
      f.owner.issuedMaterial(intent.instanceId, id(9), receipt.issuedAt),
    ).toMatchObject({ token });
  });
  it.each([receipt.expiresAt, "2026-11-16T11:59:59.999Z", "bad"])(
    "clears transient material outside the original interval %#",
    async (now) => {
      const f = setup();
      await issueNow(f);
      expect(() =>
        f.owner.issuedMaterial(intent.instanceId, intent.requestId, now),
      ).toThrow();
      expect(f.owner.getSnapshot()).toMatchObject({
        entries: [{ hasMaterial: false }],
      });
    },
  );
  it("validates original identifiers and requires saved history for read or repair", async () => {
    const f = setup();
    await expect(
      f.owner.issue("bad", selection, credential),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      f.owner.checkOriginal("bad", intent.requestId, credential),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      f.owner.checkOriginal(intent.instanceId, "bad", credential),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(readNow(f)).rejects.toMatchObject({ code: "not_found" });
    await expect(
      f.owner.repairReceipt(intent.instanceId, intent.requestId),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(() =>
      f.owner.issuedMaterial("bad", intent.requestId, receipt.issuedAt),
    ).toThrow();
    expect(f.read).not.toHaveBeenCalled();
  });
  it("keeps damaged or foreign journal errors distinct and blocks new issuance", async () => {
    const f = setup();
    f.readJournal.mockImplementation(() => {
      throw new Error(credential.managementToken);
    });
    expect(f.owner.recover()).toMatchObject({
      recoveryError: true,
      error: { code: "retry_later" },
    });
    await expect(issueNow(f)).rejects.toMatchObject({ code: "retry_later" });
    f.readJournal.mockReturnValue([
      {
        ...original,
        version: 1,
        scope: { ...scope, connectionId: id(9) },
        intent: { ...intent, command: "instance-owner-recovery.issue" },
      },
    ]);
    await expect(issueNow(f)).rejects.toMatchObject({ code: "retry_later" });
    expect(f.issue).not.toHaveBeenCalled();
  });
  it("leaves a denied credential attempt recoverable using newly supplied authority", async () => {
    const f = setup();
    f.issue.mockImplementation(async (_raw, options) => {
      options.dispatched();
      throw platformError("denied");
    });
    await expect(issueNow(f)).rejects.toMatchObject({ code: "denied" });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      entries: [{ hasMaterial: false }],
    });
    expect(
      await readNow(f, { ...credential, managementToken: "replacement-proof" }),
    ).toEqual(receipt);
    expect(f.issue).toHaveBeenCalledOnce();
  });
  it("rejects changed receipts without destroying a known historical receipt", async () => {
    const f = setup();
    await issueNow(f);
    f.read.mockResolvedValue(
      parseInstanceOwnerRecoveryReceipt({ ...receipt, scopeRevision: 9 }),
    );
    await expect(readNow(f)).rejects.toMatchObject({ code: "retry_later" });
    expect(f.owner.getSnapshot()).toMatchObject({ entries: [{ receipt }] });
  });
  it("does not accept a transport result that skipped dispatch notification", async () => {
    const f = setup();
    f.issue.mockResolvedValue(parseInstanceOwnerRecoveryReceipt(receipt));
    await expect(issueNow(f)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.observe).not.toHaveBeenCalled();
  });
  it("sanitizes malformed domain errors and raw transport failures", async () => {
    const f = setup();
    f.issue.mockImplementation(async (_raw, options) => {
      options.dispatched();
      throw Object.assign(Object.create(DomainError.prototype), {
        code: credential.managementToken,
      });
    });
    await expect(issueNow(f)).rejects.toEqual(
      platformError("transport_outcome_unknown", intent.requestId),
    );
    f.read.mockRejectedValue(new Error(credential.managementToken));
    await expect(readNow(f)).rejects.toEqual(
      platformError("retry_later", intent.requestId),
    );
  });
});

describe("owner recovery view lifetimes", () => {
  it("cancels before effects for an already aborted caller", async () => {
    const f = setup(),
      caller = new AbortController();
    caller.abort();
    await expect(
      f.owner.issue(intent.requestId, selection, credential, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.readJournal).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
  });
  it.each(["close", "dispose", "parent", "caller"] as const)(
    "suppresses late issue results after %s",
    async (kind) => {
      const f = setup(),
        gate = deferred<ReturnType<typeof parseInstanceOwnerRecoveryReceipt>>(),
        entered = deferred<void>(),
        caller = new AbortController();
      f.issue.mockImplementation(async (_raw, options) => {
        options.dispatched();
        entered.resolve();
        return gate.promise;
      });
      const pending = f.owner.issue(intent.requestId, selection, credential, {
        signal: caller.signal,
      });
      await entered.promise;
      if (kind === "parent") f.parent.abort();
      else if (kind === "caller") caller.abort();
      else f.owner[kind]();
      await expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      gate.resolve(parseInstanceOwnerRecoveryReceipt(receipt));
      await Promise.resolve();
      await Promise.resolve();
      expect(f.observe).not.toHaveBeenCalled();
      expect(f.journal.read()).toEqual([original]);
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(token);
      if (kind === "caller")
        expect(f.owner.getSnapshot().entries[0]?.hasMaterial).toBe(false);
      else expect(f.owner.getSnapshot().entries).toEqual([]);
    },
  );
  it("suppresses late original reads after close without changing stored history", async () => {
    const f = setup(undefined, true),
      gate = deferred<ReturnType<typeof parseInstanceOwnerRecoveryReceipt>>();
    f.journal.put(intent);
    f.read.mockReturnValue(gate.promise);
    const pending = readNow(f);
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledOnce());
    f.owner.close();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    gate.resolve(parseInstanceOwnerRecoveryReceipt(receipt));
    await Promise.resolve();
    expect(f.observe).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([original]);
  });
  it("retires before optimistic callbacks can cause credential dispatch", async () => {
    const f = setup();
    f.owner.subscribe(() => {
      if (f.owner.getSnapshot().busy) f.owner.close();
    });
    await expect(issueNow(f)).rejects.toMatchObject({ code: "cancelled" });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.journal.read()).toEqual([original]);
  });
  it("retirement from a storage callback prevents later mutation and observation", async () => {
    const f = setup();
    f.put.mockImplementation((raw) => {
      createBrowserInstanceOwnerRecoveryJournal(f.storage, scope).put(raw);
      f.owner.dispose();
    });
    await expect(issueNow(f)).rejects.toMatchObject({ code: "cancelled" });
    expect(f.issue).not.toHaveBeenCalled();
    expect(f.owner.getSnapshot().status).toBe("closed");
  });
  it("rejects concurrent gestures while preserving the first exact original", async () => {
    const f = setup(),
      gate = deferred<ReturnType<typeof parseInstanceOwnerRecoveryReceipt>>(),
      entered = deferred<void>();
    f.issue.mockImplementation(async (_raw, options) => {
      options.dispatched();
      entered.resolve();
      return gate.promise;
    });
    const pending = issueNow(f);
    await entered.promise;
    await expect(issueNow(f, id(9))).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(readNow(f)).rejects.toMatchObject({ code: "retry_later" });
    expect(() => f.owner.recover()).toThrow();
    gate.resolve(parseInstanceOwnerRecoveryReceipt(receipt));
    expect(await pending).toEqual(receipt);
    expect(f.issue).toHaveBeenCalledOnce();
  });
  it("close permits storage recovery while disposal is final and subscriptions stop", async () => {
    const f = setup(),
      listener = vi.fn(),
      stop = f.owner.subscribe(listener);
    await issueNow(f);
    stop();
    listener.mockClear();
    f.owner.close();
    expect(listener).not.toHaveBeenCalled();
    expect(f.owner.recover()).toMatchObject({
      entries: [{ receipt, hasMaterial: false }],
    });
    f.owner.dispose();
    f.owner.dispose();
    f.owner.close();
    expect(() => f.owner.recover()).toThrow();
    await expect(issueNow(f)).rejects.toMatchObject({ code: "cancelled" });
    f.owner.subscribe(listener)();
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      entries: [],
    });
  });
  it("constructs a retired owner for an aborted lifetime and refuses invalid scope", () => {
    const f = setup();
    f.parent.abort();
    expect(create(f.input).getSnapshot().status).toBe("closed");
    expect(() =>
      create({ ...f.input, scope: { ...scope, actorId: id(9) } }),
    ).toThrow();
  });
});
