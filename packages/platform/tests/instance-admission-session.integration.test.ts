import { describe, expect, it, vi } from "vitest";
import {
  acceptedInstanceAdmissionRecord,
  instanceAdmissionReceiptSchema,
  parseInstanceAdmissionRecord,
  type InstanceAdmissionReceipt,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createInstanceAdmissionSession } from "../src/instance-admission-session.js";
import { createBrowserInstanceAdmissionJournal } from "../src/instance-admission-journal.js";
import {
  createHostedInstanceAdmission,
  type InstanceAdmissionTransport,
} from "../src/hosted-instance-admission.js";
import {
  authenticatedIntent,
  connection,
  create,
  existing,
  intent,
  other,
  receipt,
  reply,
  requestId,
  storageFixture,
  userId,
} from "./instance-admission-browser-fixture.js";

const proof = {
  projectReference: connection.projectReference,
  context: {
    mode: "hosted",
    connectionId: connection.id,
    generation: 1,
    instanceId: receipt.instanceId,
    userId,
  },
};
function setup(
  options: { storage?: Storage; actor?: string; parent?: AbortController } = {},
) {
  const storage = options.storage ?? storageFixture().storage,
    parent = options.parent ?? new AbortController();
  const journal = createBrowserInstanceAdmissionJournal(
    storage,
    connection,
    options.actor ?? null,
  );
  const originalPut = journal.put.bind(journal),
    originalAccept = journal.accept.bind(journal);
  const read = vi.spyOn(journal, "read"),
    put = vi.spyOn(journal, "put"),
    accept = vi.spyOn(journal, "accept"),
    remove = vi.spyOn(journal, "remove");
  const execute = vi.fn<InstanceAdmissionTransport["execute"]>(
    async (_request, options) => {
      options.dispatched();
      return instanceAdmissionReceiptSchema.parse(receipt);
    },
  );
  const transport = { execute };
  const input = {
    connection: { ...connection },
    userId: options.actor ?? null,
    lifetime: parent.signal,
    journal,
    transport,
  };
  const owner = createInstanceAdmissionSession(input);
  return {
    owner,
    input,
    parent,
    journal,
    read,
    put,
    accept,
    remove,
    execute,
    storage,
    transport,
    originalPut,
    originalAccept,
  };
}
describe("scoped original admission and bootstrap handoff owner", () => {
  it("retains old recovery while allowing a separately supplied invitation", async () => {
    const h = setup();
    h.journal.put(intent);
    h.owner.recover();
    const invitationId = "00000000-0000-4000-8000-000000000007";
    const nextRequest = {
      ...create,
      requestId: other,
      invitationId,
      email: "another@example.test",
    };
    const nextReceipt = instanceAdmissionReceiptSchema.parse({
      ...receipt,
      requestId: other,
      invitationId,
    });
    h.execute.mockImplementation(async (_request, options) => {
      options.dispatched();
      return nextReceipt;
    });
    await expect(h.owner.join(nextRequest)).resolves.toEqual(nextReceipt);
    expect(h.journal.read()).toHaveLength(2);
    expect(h.journal.read()).toContainEqual(
      parseInstanceAdmissionRecord(intent),
    );
    expect(h.owner.getSnapshot().pending).toMatchObject([
      { requestId, status: "uncertain" },
      { requestId: other, status: "accepted" },
    ]);
  });
  it("refuses an already-cancelled recovery action without storage or network effects", async () => {
    const h = setup(),
      caller = new AbortController();
    h.journal.put(intent);
    caller.abort();
    await expect(
      h.owner.retry(
        requestId,
        { token: create.token, password: create.password },
        { signal: caller.signal },
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.read).not.toHaveBeenCalled();
    expect(h.execute).not.toHaveBeenCalled();
  });
  it("revalidates transport receipts before storing or exposing accepted state", async () => {
    const h = setup();
    h.execute.mockImplementation(async (_request, options) => {
      options.dispatched();
      return instanceAdmissionReceiptSchema.parse({
        ...receipt,
        requestId: other,
      });
    });
    await expect(h.owner.join(create)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.accept).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(h.owner.getSnapshot().pending).toMatchObject([
      { status: "uncertain", receipt: null },
    ]);
  });
  it("stops after retirement during original persistence and keeps its durable recovery", async () => {
    const h = setup();
    h.put.mockImplementation((value) => {
      h.originalPut(value);
      h.parent.abort();
    });
    await expect(h.owner.join(create)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(h.owner.getSnapshot()).toMatchObject({
      status: "closed",
      pending: [],
      recoveryError: false,
    });
  });
  it("refuses a join already cancelled by its caller before reading or writing recovery", async () => {
    const h = setup(),
      caller = new AbortController();
    caller.abort();
    await expect(
      h.owner.join(create, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.read).not.toHaveBeenCalled();
    expect(h.put).not.toHaveBeenCalled();
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.owner.getSnapshot().pending).toEqual([]);
  });
  it("ignores a late receipt after caller cancellation while the owner remains active", async () => {
    const h = setup(),
      caller = new AbortController();
    let finish:
      ((value: Readonly<InstanceAdmissionReceipt>) => void) | undefined;
    h.execute.mockImplementation((_request, options) => {
      options.dispatched();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const pending = h.owner.join(create, { signal: caller.signal });
    const failed = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() => expect(h.execute).toHaveBeenCalledOnce());
    caller.abort();
    await failed;
    finish!(instanceAdmissionReceiptSchema.parse(receipt));
    await Promise.resolve();
    await Promise.resolve();
    expect(h.accept).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(h.owner.getSnapshot()).toMatchObject({
      status: "ready",
      pending: [{ status: "uncertain" }],
    });
  });
  it("persists the original before dispatch and keeps a confirmed receipt until current access is established", async () => {
    const h = setup();
    h.execute.mockImplementation(async (_request, options) => {
      expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
      options.dispatched();
      return instanceAdmissionReceiptSchema.parse(receipt);
    });
    await expect(h.owner.join(create)).resolves.toEqual(receipt);
    expect(h.owner.getSnapshot()).toMatchObject({
      busy: false,
      recoveryError: false,
      pending: [{ requestId, status: "accepted", receipt, receiptSaved: true }],
    });
    expect(h.journal.read()).toEqual([
      acceptedInstanceAdmissionRecord(intent, receipt),
    ]);
    h.owner.confirmMembership(requestId, proof);
    expect(h.journal.read()).toEqual([]);
    expect(h.owner.getSnapshot().pending).toEqual([]);
  });
  it("recovers a confirmed result after reload without another HTTP request or password", async () => {
    const h = setup();
    await h.owner.join(create);
    h.owner.dispose();
    const next = setup({ storage: h.storage });
    expect(next.owner.recover().pending).toMatchObject([
      { status: "accepted", receiptSaved: true },
    ]);
    await expect(next.owner.retry(requestId)).resolves.toEqual(receipt);
    expect(next.execute).not.toHaveBeenCalled();
    next.owner.confirmMembership(requestId, proof);
    expect(next.journal.read()).toEqual([]);
  });
  it("preserves an uncertain original across reload and explicitly re-enters the same request", async () => {
    const h = setup();
    h.execute.mockImplementation(async (_request, options) => {
      options.dispatched();
      throw platformError("transport_outcome_unknown");
    });
    await expect(h.owner.join(create)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    h.owner.dispose();
    const next = setup({ storage: h.storage });
    next.owner.recover();
    expect(next.execute).not.toHaveBeenCalled();
    await expect(
      next.owner.retry(requestId, {
        token: create.token,
        password: "different transient retry",
      }),
    ).resolves.toEqual(receipt);
    expect(next.execute.mock.calls[0]![0]).toEqual({
      ...create,
      email: "join@example.test",
      password: "different transient retry",
    });
    expect(next.execute).toHaveBeenCalledOnce();
  });
  it("uses the production HTTP boundary to recover a lost committed reply with the exact original", async () => {
    const h = storageFixture(),
      parent = new AbortController();
    const journal = createBrowserInstanceAdmissionJournal(
      h.storage,
      connection,
      null,
    );
    const requests: unknown[] = [];
    const fetch = vi.fn(async (_url: string, options: RequestInit) => {
      requests.push(JSON.parse(String(options.body)) as unknown);
      if (requests.length === 1)
        throw new Error("synthetic lost reply after commit");
      return reply();
    });
    const transport = createHostedInstanceAdmission({
      connection,
      lifetime: parent.signal,
      auth: null,
      fetch,
    });
    const owner = createInstanceAdmissionSession({
      connection,
      userId: null,
      lifetime: parent.signal,
      journal,
      transport,
    });
    await expect(owner.join(create)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(fetch).toHaveBeenCalledOnce();
    await expect(
      owner.retry(requestId, {
        token: create.token,
        password: create.password,
      }),
    ).resolves.toEqual(receipt);
    expect(requests).toEqual([
      { ...create, email: "join@example.test" },
      { ...create, email: "join@example.test" },
    ]);
    expect(journal.read()).toEqual([
      acceptedInstanceAdmissionRecord(intent, receipt),
    ]);
  });
  it("blocks unrelated new intent and changed intent under the same request ID", async () => {
    const h = setup();
    h.journal.put(intent);
    h.owner.recover();
    await expect(
      h.owner.join({ ...create, requestId: other }),
    ).rejects.toMatchObject({ code: "retry_later" });
    await expect(
      h.owner.join({ ...create, invitationId: other }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    await expect(
      h.owner.join({ ...create, email: "other@example.test" }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
  });
  it.each([
    undefined,
    null,
    { token: "cd".repeat(32), password: "p" },
    { token: create.token },
    { token: create.token, password: "p", requestId: other },
  ])(
    "requires deliberate original material for uncertain recovery %j",
    async (material) => {
      const h = setup();
      h.journal.put(intent);
      await expect(h.owner.retry(requestId, material)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(h.execute).not.toHaveBeenCalled();
    },
  );
  it("requires the same existing account but allows a fresh owner/session to reconcile it", async () => {
    const h = setup({ actor: userId });
    h.journal.put(authenticatedIntent);
    h.owner.dispose();
    const next = setup({ actor: userId, storage: h.storage });
    await expect(
      next.owner.retry(requestId, { token: create.token }),
    ).resolves.toEqual(receipt);
    expect(next.execute.mock.calls[0]![0]).toEqual(existing);
    const different = setup({ actor: other, storage: h.storage });
    expect(different.owner.recover().pending).toEqual([]);
    await expect(different.owner.join(create)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(different.execute).not.toHaveBeenCalled();
  });
  it("refuses unknown requests and invalid account input without network effects", async () => {
    const h = setup();
    await expect(h.owner.retry("bad", {})).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(h.owner.retry(other, {})).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(h.owner.join(null)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(h.owner.join(existing)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.execute).not.toHaveBeenCalled();
  });
  it("never dispatches when original-intent persistence fails, including a write that commits before throwing", async () => {
    const h = setup(),
      write = h.originalPut;
    h.put.mockImplementation((value) => {
      write(value);
      throw new Error(create.password);
    });
    await expect(h.owner.join(create)).rejects.toEqual(
      platformError("retry_later", requestId),
    );
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(h.owner.getSnapshot()).toMatchObject({
      busy: false,
      recoveryError: true,
    });
    h.put.mockImplementation(write);
    await expect(
      h.owner.retry(requestId, {
        token: create.token,
        password: create.password,
      }),
    ).resolves.toEqual(receipt);
  });
  it("retains committed success when receipt persistence fails and retries only local persistence", async () => {
    const h = setup(),
      write = h.originalAccept;
    h.accept.mockImplementation(() => {
      throw new Error("synthetic storage failure");
    });
    await expect(h.owner.join(create)).resolves.toEqual(receipt);
    expect(h.owner.getSnapshot()).toMatchObject({
      pending: [{ status: "accepted", receiptSaved: false }],
      recoveryError: true,
    });
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    h.accept.mockImplementation(write);
    await expect(h.owner.retry(requestId)).resolves.toEqual(receipt);
    expect(h.execute).toHaveBeenCalledOnce();
    expect(h.journal.read()).toEqual([
      acceptedInstanceAdmissionRecord(intent, receipt),
    ]);
  });
  it("restores a removed local original before saving its already confirmed receipt", async () => {
    const h = setup(),
      write = h.originalAccept;
    h.accept.mockImplementation(() => {
      throw new Error("synthetic failure");
    });
    await h.owner.join(create);
    h.journal.remove(requestId);
    h.accept.mockImplementation(write);
    await h.owner.retry(requestId);
    expect(h.execute).toHaveBeenCalledOnce();
    expect(h.journal.read()).toEqual([
      acceptedInstanceAdmissionRecord(intent, receipt),
    ]);
  });
  it("does not replay a confirmed original even when join is called again", async () => {
    const h = setup();
    await h.owner.join(create);
    await expect(
      h.owner.join({ ...create, password: "changed retry" }),
    ).resolves.toEqual(receipt);
    expect(h.execute).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    { ...proof, projectReference: "b".repeat(20) },
    { ...proof, context: { ...proof.context, userId: other } },
    { ...proof, context: { ...proof.context, instanceId: other } },
    { ...proof, context: { ...proof.context, connectionId: other } },
    { ...proof, context: { ...proof.context, mode: "local" } },
  ])(
    "requires matching actual current membership before retiring recovery %j",
    async (current) => {
      const h = setup();
      await h.owner.join(create);
      expect(() => h.owner.confirmMembership(requestId, current)).toThrowError(
        expect.objectContaining({ code: "invalid_input" }),
      );
      expect(h.remove).not.toHaveBeenCalled();
      expect(h.journal.read()).toHaveLength(1);
    },
  );
  it("does not treat an uncertain original as current membership", () => {
    const h = setup();
    h.journal.put(intent);
    h.owner.recover();
    expect(() => h.owner.confirmMembership(requestId, proof)).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(() => h.owner.confirmMembership("bad", proof)).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(() => h.owner.confirmMembership(other, proof)).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    );
    expect(h.remove).not.toHaveBeenCalled();
  });
  it("keeps recovery available when confirmed-membership cleanup fails", async () => {
    const h = setup();
    await h.owner.join(create);
    h.remove.mockImplementationOnce(() => {
      throw new Error("synthetic remove failure");
    });
    expect(() => h.owner.confirmMembership(requestId, proof)).toThrowError(
      expect.objectContaining({ code: "retry_later" }),
    );
    expect(h.owner.getSnapshot().pending).toHaveLength(1);
    expect(h.journal.read()).toHaveLength(1);
    h.owner.confirmMembership(requestId, proof);
    expect(h.journal.read()).toEqual([]);
  });
  it("refuses corrupt recovery before any new attempt and permits a later successful read", async () => {
    const h = setup();
    h.read.mockImplementation(() => {
      throw new Error(create.token);
    });
    expect(h.owner.recover()).toMatchObject({ recoveryError: true });
    await expect(h.owner.join(create)).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(
      h.owner.retry(requestId, {
        token: create.token,
        password: create.password,
      }),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(h.execute).not.toHaveBeenCalled();
    h.read.mockReturnValue([]);
    expect(h.owner.recover()).toMatchObject({
      recoveryError: false,
      error: null,
    });
  });
  it.each(["scope", "identity", "duplicates", "receipt"])(
    "revalidates injected journal records before merging %s",
    async (invalid) => {
      const h = setup();
      const original = parseInstanceAdmissionRecord(intent);
      const values =
        invalid === "scope"
          ? [
              {
                ...original,
                intent: { ...intent, projectReference: "b".repeat(20) },
              },
            ]
          : invalid === "identity"
            ? [parseInstanceAdmissionRecord(authenticatedIntent)]
            : invalid === "duplicates"
              ? [
                  original,
                  parseInstanceAdmissionRecord({
                    ...intent,
                    invitationId: other,
                  }),
                ]
              : [{ ...original, receipt: { ...receipt, requestId: other } }];
      // The capability boundary is untrusted at runtime, even when an adapter has a static contract.
      h.read.mockReturnValue(values);
      expect(h.owner.recover()).toMatchObject({
        recoveryError: true,
        pending: [],
      });
      await expect(h.owner.join(create)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(h.execute).not.toHaveBeenCalled();
    },
  );
  it("keeps a saved original private in observable state and closes without erasing durable recovery", () => {
    const h = setup();
    h.journal.put(intent);
    const listener = vi.fn();
    h.owner.subscribe(listener);
    h.owner.recover();
    const snapshot = h.owner.getSnapshot();
    for (const privateValue of [
      create.token,
      create.password,
      intent.tokenDigest,
    ])
      expect(JSON.stringify(snapshot)).not.toContain(privateValue);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.pending)).toBe(true);
    expect(Object.isFrozen(snapshot.pending[0])).toBe(true);
    h.parent.abort();
    expect(h.owner.getSnapshot()).toMatchObject({
      status: "closed",
      pending: [],
      busy: false,
    });
    const calls = listener.mock.calls.length;
    h.owner.dispose();
    expect(listener).toHaveBeenCalledTimes(calls);
    expect(h.journal.read()).toHaveLength(1);
  });
  it("fences late completion and retains the dispatched original when its owner retires", async () => {
    const h = setup();
    let finish:
      ((value: Readonly<InstanceAdmissionReceipt>) => void) | undefined;
    h.execute.mockImplementation((_request, options) => {
      options.dispatched();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const pending = h.owner.join(create),
      failed = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
    await vi.waitFor(() => expect(h.execute).toHaveBeenCalledOnce());
    h.parent.abort();
    await failed;
    finish!(instanceAdmissionReceiptSchema.parse(receipt));
    await Promise.resolve();
    await Promise.resolve();
    expect(h.accept).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([parseInstanceAdmissionRecord(intent)]);
    expect(h.owner.getSnapshot()).toMatchObject({
      status: "closed",
      pending: [],
    });
  });
  it("prevents concurrent and reentrant joins and guarantees busy cleanup", async () => {
    const h = setup();
    const rejected: Promise<unknown>[] = [];
    h.owner.subscribe(() => {
      if (h.owner.getSnapshot().busy)
        rejected.push(
          h.owner.join({ ...create, requestId: other }).catch((error) => error),
        );
    });
    await h.owner.join(create);
    expect(await Promise.all(rejected)).toEqual([platformError("retry_later")]);
    expect(h.execute).toHaveBeenCalledOnce();
    expect(h.owner.getSnapshot().busy).toBe(false);
  });
  it("captures journal, transport and parent methods before callers replace their objects", async () => {
    const h = setup();
    const replacement = vi.fn();
    h.journal.put = replacement;
    h.journal.accept = replacement;
    h.journal.read = replacement;
    h.journal.remove = replacement;
    h.transport.execute = replacement;
    h.input.lifetime = new AbortController().signal;
    h.input.connection.projectReference = "b".repeat(20);
    await h.owner.join(create);
    expect(replacement).not.toHaveBeenCalled();
    expect(h.execute).toHaveBeenCalledOnce();
    h.parent.abort();
    expect(h.owner.getSnapshot().status).toBe("closed");
  });
  it("refuses already retired lifetimes and cleans up subscriptions", async () => {
    const parent = new AbortController();
    parent.abort();
    const h = setup({ parent }),
      listener = vi.fn();
    const stop = h.owner.subscribe(listener);
    stop();
    expect(() => h.owner.recover()).toThrowError(
      expect.objectContaining({ code: "cancelled" }),
    );
    await expect(h.owner.join(create)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.read).not.toHaveBeenCalled();
    expect(h.execute).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });
});
