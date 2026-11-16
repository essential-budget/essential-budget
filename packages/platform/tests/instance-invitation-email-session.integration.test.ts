import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import type { InstanceInvitationEmailReceipt } from "@essential-budget/core/instance-invitation-email";
import type { InstanceInvitationEmailTransport } from "../src/hosted-instance-invitation-email.js";
import { createInstanceInvitationEmailSession } from "../src/instance-invitation-email-session.js";
import { createBrowserInstanceInvitationEmailJournal } from "../src/instance-invitation-email-journal.js";
import { createReadBatches } from "../src/read-batches.js";
import { storageFixture, other } from "./instance-admission-browser-fixture.js";
import {
  scope,
  intent,
  request,
  receipt,
  original,
  deferred,
} from "./instance-invitation-email-browser-fixture.js";
function setup(storage = storageFixture().storage) {
  const parent = new AbortController(),
    journal = createBrowserInstanceInvitationEmailJournal(storage, scope);
  const readJournal = vi.spyOn(journal, "read"),
    put = vi.spyOn(journal, "put"),
    observe = vi.spyOn(journal, "observe");
  const send = vi.fn<InstanceInvitationEmailTransport["send"]>(
      async (_value, options) => {
        options.dispatched();
        return receipt();
      },
    ),
    read = vi.fn<InstanceInvitationEmailTransport["read"]>(async () =>
      receipt(),
    );
  const invalidated = vi.fn(),
    input = {
      scope: { ...scope },
      lifetime: parent.signal,
      journal,
      transport: { send, read },
      readBatches: createReadBatches(),
      invalidated,
    };
  const owner = createInstanceInvitationEmailSession(input);
  return {
    owner,
    parent,
    journal,
    readJournal,
    put,
    observe,
    send,
    read,
    invalidated,
    input,
    storage,
  };
}
describe("scoped invitation email state and original-only recovery", () => {
  it("does not admit reentrant work while disposal publishes retirement", async () => {
    const h = setup();
    let attempted = false;
    let nested: Promise<unknown> | undefined;
    h.owner.subscribe(() => {
      if (!attempted) {
        attempted = true;
        nested = expect(h.owner.send(request)).rejects.toMatchObject({
          code: "cancelled",
        });
      }
    });
    h.owner.dispose();
    const retired = h.owner.getSnapshot();
    await nested;
    expect(retired).toMatchObject({
      status: "closed",
      busy: false,
      entries: [],
    });
    expect(h.put).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });
  it("does not leak an obsolete storage failure into the next view", async () => {
    const h = setup();
    h.put.mockImplementationOnce(() => h.owner.close());
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    let duringNextSend: boolean | undefined;
    h.owner.subscribe(() => {
      if (h.owner.getSnapshot().busy)
        duringNextSend = h.owner.getSnapshot().recoveryError;
    });
    await h.owner.send({ ...request, requestId: other }).catch(() => {});
    expect(duringNextSend).toBe(false);
  });

  it("journals before one explicit dispatch and confirms the exact stored result", async () => {
    const h = setup();
    h.send.mockImplementation(async (_value, options) => {
      expect(h.journal.read()).toEqual([original]);
      expect(h.owner.getSnapshot()).toMatchObject({
        busy: true,
        entries: [{ status: "sending" }],
      });
      options.dispatched();
      return receipt();
    });
    await expect(h.owner.send(request)).resolves.toEqual(receipt());
    expect(h.owner.getSnapshot()).toMatchObject({
      busy: false,
      entries: [
        {
          status: "observed",
          receipt: receipt(),
          receiptSaved: true,
          error: null,
        },
      ],
    });
    expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
    expect(h.send).toHaveBeenCalledOnce();
    expect(h.read).not.toHaveBeenCalled();
    const snapshot = JSON.stringify(h.owner.getSnapshot());
    expect(snapshot).not.toContain(request.token);
    expect(snapshot).not.toContain(intent.tokenDigest);
  });
  it.each(["attempting", "unknown", "accepted", "rejected"] as const)(
    "recovers %s without automatic delivery",
    async (state) => {
      const h = setup();
      h.journal.put(intent);
      h.journal.observe(intent, receipt(state));
      h.owner.recover();
      expect(h.owner.getSnapshot()).toMatchObject({
        entries: [{ receipt: receipt(state), receiptSaved: true }],
      });
      await expect(h.owner.send(request)).resolves.toEqual(receipt(state));
      expect(h.send).not.toHaveBeenCalled();
      expect(h.read).not.toHaveBeenCalled();
    },
  );
  it("does not replay an original with no receipt, including after reload", async () => {
    const first = setup();
    first.journal.put(intent);
    const h = setup(first.storage);
    h.owner.recover();
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(h.send).not.toHaveBeenCalled();
    h.read.mockResolvedValue(null);
    expect(await h.owner.checkOriginal(intent.requestId)).toBeNull();
    expect(h.owner.getSnapshot()).toMatchObject({
      entries: [{ status: "not-recorded", receipt: null }],
    });
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.read).toHaveBeenCalledOnce();
  });
  it("keeps an interrupted original and resolves it through reads without replacement sends", async () => {
    const h = setup();
    h.send.mockImplementation(async (_value, options) => {
      options.dispatched();
      throw new Error("private provider diagnostic");
    });
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.owner.getSnapshot()).toMatchObject({
      entries: [{ status: "uncertain", receipt: null }],
    });
    for (const state of ["attempting", "unknown", "accepted"] as const) {
      h.read.mockResolvedValue(receipt(state));
      expect(await h.owner.checkOriginal(intent.requestId)).toEqual(
        receipt(state),
      );
    }
    h.read.mockResolvedValue(null);
    expect(await h.owner.checkOriginal(intent.requestId)).toEqual(receipt());
    h.read.mockResolvedValue(receipt("attempting"));
    expect(await h.owner.checkOriginal(intent.requestId)).toEqual(receipt());
    expect(h.send).toHaveBeenCalledOnce();
  });
  it("keeps unrelated original recovery when a separate explicit request is sent", async () => {
    const h = setup();
    h.journal.put(intent);
    const next = { ...request, requestId: other };
    h.send.mockImplementation(async (_value, options) => {
      options.dispatched();
      return { ...receipt(), requestId: other };
    });
    await expect(h.owner.send(next)).resolves.toMatchObject({
      requestId: other,
    });
    expect(h.journal.read()).toHaveLength(2);
    expect(h.journal.read()).toContainEqual(original);
  });
  it("refuses changed original intent and invalid public data before delivery", async () => {
    const h = setup();
    h.journal.put(intent);
    await expect(
      h.owner.send({ ...request, recipient: "other@example.test" }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    await expect(
      h.owner.send({ ...request, actorId: other }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(h.owner.checkOriginal("bad")).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(h.owner.checkOriginal(other)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.send).not.toHaveBeenCalled();
  });
  it("blocks dispatch when original recovery cannot be read or persisted", async () => {
    const h = setup();
    h.readJournal.mockImplementationOnce(() => {
      throw new Error("private storage diagnostic");
    });
    await expect(h.owner.send(request)).rejects.toEqual(
      platformError("retry_later", intent.requestId),
    );
    expect(h.send).not.toHaveBeenCalled();
    expect(h.put).not.toHaveBeenCalled();
    h.put.mockImplementationOnce(() => {
      throw new Error("private storage diagnostic");
    });
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(h.send).not.toHaveBeenCalled();
    expect(JSON.stringify(h.owner.getSnapshot())).not.toContain(
      "private storage",
    );
  });
  it("keeps committed success when saving the result fails and retries only local persistence", async () => {
    const h = setup();
    h.observe.mockImplementationOnce(() => {
      throw new Error("quota");
    });
    await expect(h.owner.send(request)).resolves.toEqual(receipt());
    expect(h.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      entries: [{ receipt: receipt(), receiptSaved: false }],
    });
    await expect(h.owner.checkOriginal(intent.requestId)).resolves.toEqual(
      receipt(),
    );
    expect(h.journal.read()[0]?.receipt).toEqual(receipt());
    expect(h.send).toHaveBeenCalledOnce();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.owner.getSnapshot()).toMatchObject({
      entries: [{ receiptSaved: true }],
    });
  });
  it("rejects mismatched receipts and contradictory known observations without storing them", async () => {
    const h = setup();
    h.send.mockImplementation(async (_value, options) => {
      options.dispatched();
      return { ...receipt(), actorId: other };
    });
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(h.observe).not.toHaveBeenCalled();
    expect(h.journal.read()).toEqual([original]);
    await h.owner.checkOriginal(intent.requestId);
    h.read.mockResolvedValue(receipt("rejected"));
    await expect(h.owner.checkOriginal(intent.requestId)).rejects.toMatchObject(
      { code: "transport_outcome_unknown" },
    );
    expect(h.journal.read()[0]?.receipt).toEqual(receipt());
  });
  it("treats damaged or foreign recovered entries as a bounded error without networking", () => {
    const h = setup();
    h.readJournal.mockReturnValue([
      { ...original, version: 1, scope: { ...scope, actorId: other } },
    ]);
    expect(h.owner.recover()).toMatchObject({
      recoveryError: true,
      error: { code: "retry_later" },
      entries: [],
    });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    h.readJournal.mockReturnValue([]);
    expect(h.owner.recover()).toMatchObject({
      recoveryError: false,
      error: null,
    });
  });
  it("captures journal, transport, scope and invalidation owners", async () => {
    const h = setup();
    h.input.scope.actorId = other;
    h.input.journal.read = vi.fn(() => []);
    h.input.journal.put = vi.fn();
    h.input.journal.observe = vi.fn();
    h.input.transport.send = vi.fn();
    h.input.transport.read = vi.fn();
    h.input.invalidated = vi.fn();
    await h.owner.send(request);
    expect(h.send).toHaveBeenCalledOnce();
    expect(h.put).toHaveBeenCalled();
    expect(h.observe).toHaveBeenCalled();
    h.read.mockRejectedValue(platformError("denied"));
    await expect(h.owner.checkOriginal(intent.requestId)).rejects.toMatchObject(
      { code: "denied" },
    );
    expect(h.invalidated).toHaveBeenCalledOnce();
    expect(h.input.invalidated).not.toHaveBeenCalled();
  });
  it.each(["denied", "unauthenticated", "membership_required"] as const)(
    "retires capability after %s and notifies once",
    async (code) => {
      const h = setup();
      h.send.mockRejectedValue(platformError(code));
      await expect(h.owner.send(request)).rejects.toMatchObject({ code });
      expect(h.owner.getSnapshot()).toMatchObject({
        status: "closed",
        busy: false,
        entries: [],
      });
      expect(h.invalidated).toHaveBeenCalledWith(
        platformError(code, intent.requestId),
      );
      await expect(h.owner.send(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(h.send).toHaveBeenCalledOnce();
      h.parent.abort();
      expect(h.invalidated).toHaveBeenCalledOnce();
      expect(h.journal.read()).toEqual([original]);
    },
  );
  it("contains a failing invalidation callback without replacing the authority failure", async () => {
    const h = setup();
    h.invalidated.mockImplementation(() => {
      throw new Error("observer");
    });
    h.journal.put(intent);
    h.read.mockRejectedValue(platformError("denied"));
    await expect(h.owner.checkOriginal(intent.requestId)).rejects.toEqual(
      platformError("denied", intent.requestId),
    );
  });
  it("bounds reentrant actions while publishing optimistic state", async () => {
    const h = setup(),
      reentrant: Promise<unknown>[] = [];
    const stop = h.owner.subscribe(() => {
      if (h.owner.getSnapshot().busy)
        reentrant.push(
          expect(
            h.owner.send({ ...request, requestId: other }),
          ).rejects.toMatchObject({ code: "retry_later" }),
        );
    });
    await h.owner.send(request);
    await Promise.all(reentrant);
    expect(h.send).toHaveBeenCalledOnce();
    stop();
  });
  it("can close from an optimistic listener before any dispatch", async () => {
    const h = setup();
    h.owner.subscribe(() => {
      if (h.owner.getSnapshot().busy) h.owner.close();
    });
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.owner.getSnapshot()).toMatchObject({ busy: false, entries: [] });
    expect(h.journal.read()).toEqual([original]);
  });
  it.each(["close", "dispose", "parent"] as const)(
    "ignores late provider success after %s without deleting recovery",
    async (action) => {
      const h = setup(),
        late = deferred<InstanceInvitationEmailReceipt>();
      h.send.mockImplementation(async (_value, options) => {
        options.dispatched();
        return late.promise;
      });
      const pending = h.owner.send(request);
      await vi.waitFor(() => expect(h.send).toHaveBeenCalledOnce());
      if (action === "parent") h.parent.abort();
      else h.owner[action]();
      await expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      late.resolve(receipt());
      await Promise.resolve();
      await Promise.resolve();
      expect(h.owner.getSnapshot()).toMatchObject({ busy: false, entries: [] });
      expect(h.observe).not.toHaveBeenCalled();
      expect(h.journal.read()).toEqual([original]);
      if (action === "close") {
        h.owner.recover();
        expect(await h.owner.checkOriginal(intent.requestId)).toEqual(
          receipt(),
        );
      } else expect(() => h.owner.recover()).toThrow();
    },
  );
  it("cancels a queued original read without running it", async () => {
    const h = setup(),
      gate = deferred<void>(),
      caller = new AbortController();
    h.journal.put(intent);
    const blocker = h.input.readBatches.run(
      () => gate.promise,
      new AbortController().signal,
    );
    const pending = h.owner.checkOriginal(intent.requestId, {
      signal: caller.signal,
    });
    caller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(h.read).not.toHaveBeenCalled();
    expect(h.owner.getSnapshot()).toMatchObject({
      busy: false,
      entries: [{ status: "uncertain" }],
    });
    gate.resolve();
    await blocker;
  });
  it("ignores a late original read after close and reopen", async () => {
    const h = setup(),
      late = deferred<InstanceInvitationEmailReceipt | null>();
    h.journal.put(intent);
    h.read.mockReturnValueOnce(late.promise);
    const pending = h.owner.checkOriginal(intent.requestId);
    h.owner.close();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    h.owner.recover();
    late.resolve(receipt());
    await Promise.resolve();
    await Promise.resolve();
    expect(h.owner.getSnapshot()).toMatchObject({
      entries: [{ receipt: null, status: "uncertain" }],
    });
    expect(h.observe).not.toHaveBeenCalled();
  });
  it("does not restore recovery into a view closed synchronously by storage", () => {
    const h = setup();
    h.readJournal.mockImplementation(() => {
      h.owner.close();
      return [{ ...original, version: 1 }];
    });
    h.owner.recover();
    expect(h.owner.getSnapshot()).toMatchObject({
      busy: false,
      recoveryError: false,
      entries: [],
    });
  });
  it("does not dispatch when storage closes its view during the original write", async () => {
    const h = setup();
    h.put.mockImplementationOnce(() => h.owner.close());
    await expect(h.owner.send(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.owner.getSnapshot()).toMatchObject({ busy: false, entries: [] });
  });
  it("rejects already cancelled callers before touching durable recovery", async () => {
    const h = setup(),
      caller = new AbortController();
    caller.abort();
    await expect(
      h.owner.send(request, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(
      h.owner.checkOriginal(intent.requestId, { signal: caller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.readJournal).not.toHaveBeenCalled();
  });
  it("provides idempotent disposal and subscription cleanup", async () => {
    const h = setup(),
      listener = vi.fn(),
      stop = h.owner.subscribe(listener);
    h.owner.recover();
    expect(listener).toHaveBeenCalledOnce();
    stop();
    h.owner.dispose();
    h.owner.dispose();
    h.owner.close();
    h.owner.subscribe(listener)();
    expect(listener).toHaveBeenCalledOnce();
    expect(h.owner.getSnapshot().status).toBe("closed");
    const parent = new AbortController();
    parent.abort();
    const already = createInstanceInvitationEmailSession({
      ...h.input,
      lifetime: parent.signal,
    });
    expect(already.getSnapshot().status).toBe("closed");
    await expect(already.send(request)).rejects.toMatchObject({
      code: "cancelled",
    });
  });
});
