import { createReadBatches } from "../src/read-batches.js";
import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { parseInstanceEmailConfigurationStatus } from "@essential-budget/core/instance-email-configuration";
import { createInstanceEmailConfigurationSession as create } from "../src/instance-email-configuration-session.js";
import { createBrowserInstanceEmailConfigurationJournal } from "../src/instance-email-configuration-journal.js";
import type { InstanceEmailConfigurationTransport } from "../src/hosted-instance-email-configuration.js";
import { storageFixture, other } from "./instance-admission-browser-fixture.js";
import {
  scope,
  request,
  intent,
  receipt,
  status,
  original,
} from "./instance-email-configuration-browser-fixture.js";
import { deferred } from "./instance-invitation-email-browser-fixture.js";
const owners: ReturnType<typeof create>[] = [];
afterEach(() => {
  for (const owner of owners) owner.dispose();
  owners.length = 0;
  vi.restoreAllMocks();
});
function configured(version = 1) {
  const saved = receipt();
  return parseInstanceEmailConfigurationStatus({
    ...status(),
    version,
    source: "instance",
    configuration: saved.configuration,
    updatedAt: saved.committedAt,
  });
}
function setup() {
  const parent = new AbortController(),
    storage = storageFixture(),
    invalidated = vi.fn();
  const journal = createBrowserInstanceEmailConfigurationJournal(
    storage.storage,
    scope,
  );
  const write = vi.fn<InstanceEmailConfigurationTransport["write"]>(
    async (value, options) => {
      options.dispatched();
      return receipt(value);
    },
  );
  const read = vi.fn<InstanceEmailConfigurationTransport["read"]>(async () =>
    receipt(),
  );
  const readStatus = vi.fn<InstanceEmailConfigurationTransport["status"]>(
    async () => status(),
  );
  const input = {
    scope: { ...scope },
    lifetime: parent.signal,
    journal,
    transport: { write, read, status: readStatus },
    invalidated,
  };
  const reopen = () => {
    const owner = create(input);
    owners.push(owner);
    return owner;
  };
  return {
    ...storage,
    parent,
    journal,
    write,
    read,
    readStatus,
    invalidated,
    input,
    reopen,
    owner: reopen(),
  };
}
async function ready() {
  const h = setup();
  await h.owner.refresh();
  return h;
}
it("requires a current reviewed version and persists only public intent before one write", async () => {
  const h = setup();
  await expect(h.owner.write(request)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(h.write).not.toHaveBeenCalled();
  await h.owner.refresh();
  await expect(
    h.owner.write({ ...request, expectedVersion: 1 }),
  ).rejects.toMatchObject({ code: "version_conflict" });
  expect(h.values.size).toBe(0);
  h.write.mockImplementation(async (value, options) => {
    expect(h.journal.read()).toEqual([original]);
    expect(h.owner.getSnapshot()).toMatchObject({
      busy: true,
      configuration: null,
    });
    options.dispatched();
    return receipt(value);
  });
  expect(await h.owner.write(request)).toEqual(receipt());
  expect(h.write).toHaveBeenCalledOnce();
  expect(h.owner.getSnapshot()).toMatchObject({
    busy: false,
    configuration: null,
    entries: [{ status: "observed", receiptSaved: true, receipt: receipt() }],
  });
  const snapshot = h.owner.getSnapshot();
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(Object.isFrozen(snapshot.entries)).toBe(true);
  expect(JSON.stringify(snapshot)).not.toMatch(
    /apiKey|password|username|re_synthetic|credentialDigest/,
  );
  for (const raw of h.values.values())
    expect(raw).not.toMatch(
      /apiKey|password|username|re_synthetic|credentialDigest/,
    );
});
it("establishes current settings only through a fresh status read", async () => {
  const h = await ready();
  await h.owner.write(request);
  expect(h.owner.getSnapshot().configuration).toBeNull();
  h.readStatus.mockResolvedValue(configured(3));
  await h.owner.refresh();
  expect(h.owner.getSnapshot().configuration?.version).toBe(3);
  expect(await h.owner.checkOriginal(request.requestId)).toEqual(receipt());
  expect(h.owner.getSnapshot().configuration?.version).toBe(3);
  expect(h.write).toHaveBeenCalledOnce();
});
it("requires a fresh request UUID for newly entered credentials even with the same public settings", async () => {
  const h = await ready();
  await h.owner.write(request);
  h.readStatus.mockResolvedValue(configured());
  await h.owner.refresh();
  await expect(
    h.owner.write({
      ...request,
      expectedVersion: 1,
      configuration: {
        ...request.configuration,
        provider: { ...request.configuration.provider, apiKey: "re_reentered" },
      },
    }),
  ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
  expect(h.write).toHaveBeenCalledOnce();
  expect(h.journal.read()).toEqual([{ ...original, receipt: receipt() }]);
  expect(
    await h.owner.write({ ...request, requestId: other, expectedVersion: 1 }),
  ).toMatchObject({ requestId: other, version: 2 });
  expect(h.write).toHaveBeenCalledTimes(2);
});
it("reloads an uncertain original and reads it without reconstructing credentials", async () => {
  const h = await ready();
  h.write.mockImplementation(async (_, options) => {
    options.dispatched();
    throw platformError("transport_outcome_unknown");
  });
  await expect(h.owner.write(request)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  h.owner.dispose();
  const restored = h.reopen();
  restored.recover();
  expect(restored.getSnapshot()).toMatchObject({
    entries: [{ status: "uncertain", intent }],
  });
  expect(await restored.checkOriginal(request.requestId)).toEqual(receipt());
  expect(h.read).toHaveBeenCalledWith(intent, expect.anything());
  expect(h.write).toHaveBeenCalledOnce();
  expect(restored.getSnapshot()).toMatchObject({
    configuration: null,
    entries: [{ status: "observed", receiptSaved: true }],
  });
});
it("an absent original does not authorize resubmission under its old UUID", async () => {
  const h = await ready();
  h.write.mockImplementation(async (_, options) => {
    options.dispatched();
    throw platformError("transport_outcome_unknown");
  });
  await expect(h.owner.write(request)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  h.read.mockResolvedValue(null);
  expect(await h.owner.checkOriginal(request.requestId)).toBeNull();
  expect(h.owner.getSnapshot().entries[0]?.status).toBe("not-recorded");
  await h.owner.refresh();
  await expect(h.owner.write(request)).rejects.toMatchObject({
    code: "duplicate_request_mismatch",
  });
  expect(h.write).toHaveBeenCalledOnce();
});
it("retains committed success when receipt storage fails and retries only local persistence", async () => {
  const h = await ready(),
    set = vi.mocked(h.storage.setItem).getMockImplementation()!;
  let fail = true;
  vi.mocked(h.storage.setItem).mockImplementation((key, value) => {
    if (fail && key.endsWith(":receipt")) {
      fail = false;
      throw new Error("Synthetic receipt refusal");
    }
    set(key, value);
  });
  expect(await h.owner.write(request)).toEqual(receipt());
  expect(h.owner.getSnapshot()).toMatchObject({
    recoveryError: true,
    entries: [{ status: "observed", receiptSaved: false }],
  });
  expect(await h.owner.checkOriginal(request.requestId)).toEqual(receipt());
  expect(h.read).not.toHaveBeenCalled();
  expect(h.write).toHaveBeenCalledOnce();
  expect(h.owner.getSnapshot().entries[0]?.receiptSaved).toBe(true);
});
it("refuses dispatch if public intent cannot be stored", async () => {
  const h = await ready();
  vi.mocked(h.storage.setItem).mockImplementation(() => {
    throw new Error("Synthetic storage refusal");
  });
  await expect(h.owner.write(request)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(h.write).not.toHaveBeenCalled();
  expect(h.owner.getSnapshot()).toMatchObject({
    busy: false,
    recoveryError: true,
  });
});
it.each(["status", "write", "read"] as const)(
  "current %s authority refusal retires every view field",
  async (kind) => {
    const h = await ready();
    h.invalidated.mockImplementation(() => {
      throw new Error("Synthetic callback refusal");
    });
    if (kind !== "status") {
      h.journal.put(intent);
      h.owner.recover();
    }
    let pending: Promise<unknown>;
    if (kind === "status") {
      h.readStatus.mockRejectedValue(platformError("denied"));
      pending = h.owner.refresh();
    } else if (kind === "read") {
      h.read.mockRejectedValue(platformError("denied"));
      pending = h.owner.checkOriginal(request.requestId);
    } else {
      h.write.mockRejectedValue(platformError("denied"));
      pending = h.owner.write({ ...request, requestId: other });
    }
    await expect(pending).rejects.toMatchObject({ code: "denied" });
    expect(h.invalidated).toHaveBeenCalledOnce();
    expect(h.owner.getSnapshot()).toMatchObject({
      status: "closed",
      configuration: null,
      entries: [],
      busy: false,
    });
  },
);
it.each(["close", "parent"] as const)(
  "%s clears transient ownership and ignores a late committed write",
  async (kind) => {
    const h = await ready(),
      late = deferred<ReturnType<typeof receipt>>();
    h.write.mockImplementation(async (_, options) => {
      options.dispatched();
      return late.promise;
    });
    const pending = h.owner.write(request);
    const rejected = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() => expect(h.write).toHaveBeenCalledOnce());
    if (kind === "close") h.owner.close();
    else h.parent.abort();
    await rejected;
    late.resolve(receipt());
    await Promise.resolve();
    expect(h.owner.getSnapshot()).toMatchObject({
      configuration: null,
      entries: [],
      busy: false,
    });
    expect(h.journal.read()).toEqual([original]);
  },
);
it("retiring a view fences an older status result after reopening", async () => {
  const h = await ready(),
    late = deferred<ReturnType<typeof status>>();
  h.readStatus.mockReturnValueOnce(late.promise);
  const pending = h.owner.refresh(),
    rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  h.owner.close();
  h.readStatus.mockResolvedValue(configured(3));
  await h.owner.refresh();
  late.resolve(configured());
  await rejected;
  expect(h.owner.getSnapshot().configuration?.version).toBe(3);
});
it("a failed current read clears stale settings and remains explicitly retryable", async () => {
  const h = await ready();
  h.readStatus.mockResolvedValue(configured());
  await h.owner.refresh();
  h.readStatus.mockRejectedValue(new Error("Synthetic private detail"));
  await expect(h.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(h.owner.getSnapshot()).toMatchObject({
    configuration: null,
    configurationError: { code: "retry_later" },
    refreshing: false,
  });
  expect(JSON.stringify(h.owner.getSnapshot())).not.toContain(
    "Synthetic private",
  );
  h.readStatus.mockResolvedValue(configured(2));
  await h.owner.refresh();
  expect(h.owner.getSnapshot()).toMatchObject({
    configuration: { version: 2 },
    configurationError: null,
  });
});
it("refuses foreign current status and foreign original receipts", async () => {
  const h = await ready();
  h.readStatus.mockResolvedValue({ ...configured(), actorId: other });
  await expect(h.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  h.journal.put(intent);
  h.owner.recover();
  h.read.mockResolvedValue({ ...receipt(), instanceId: other });
  await expect(h.owner.checkOriginal(request.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(h.journal.read()).toEqual([original]);
});
it("a newer observed original invalidates an older current snapshot without treating history as status", async () => {
  const h = await ready();
  h.journal.put(intent);
  h.owner.recover();
  expect(await h.owner.checkOriginal(request.requestId)).toEqual(receipt());
  expect(h.owner.getSnapshot().configuration).toBeNull();
});
it("bounds duplicate invocation and current read cancellation", async () => {
  const h = await ready(),
    late = deferred<ReturnType<typeof receipt>>();
  h.write.mockImplementation(async (_, options) => {
    options.dispatched();
    return late.promise;
  });
  const pending = h.owner.write(request);
  await vi.waitFor(() => expect(h.write).toHaveBeenCalledOnce());
  await expect(
    h.owner.write({ ...request, requestId: other }),
  ).rejects.toMatchObject({ code: "retry_later" });
  late.resolve(receipt());
  await pending;
  const caller = new AbortController();
  h.readStatus.mockReturnValue(new Promise(() => {}));
  const reading = h.owner.refresh({ signal: caller.signal }),
    rejected = expect(reading).rejects.toMatchObject({ code: "cancelled" });
  caller.abort();
  await rejected;
  expect(h.owner.getSnapshot()).toMatchObject({
    busy: false,
    refreshing: false,
    configuration: null,
  });
});
it("closing clears observations but a later recovery loads only public originals", async () => {
  const h = await ready();
  await h.owner.write(request);
  const listener = vi.fn(),
    stop = h.owner.subscribe(listener);
  h.owner.close();
  expect(h.owner.getSnapshot()).toMatchObject({
    configuration: null,
    entries: [],
  });
  stop();
  listener.mockClear();
  h.owner.recover();
  expect(listener).not.toHaveBeenCalled();
  expect(h.owner.getSnapshot().entries[0]?.receipt).toEqual(receipt());
});
it("refuses private or corrupt recovery without dispatching a replacement", async () => {
  const h = await ready();
  h.journal.put(intent);
  const key = [...h.values.keys()][0]!;
  h.values.set(key, JSON.stringify({ ...original, intent: request }));
  expect(h.owner.recover()).toMatchObject({
    recoveryError: true,
    error: { code: "retry_later" },
  });
  await expect(
    h.owner.write({ ...request, requestId: other }),
  ).rejects.toMatchObject({ code: "retry_later" });
  expect(h.write).not.toHaveBeenCalled();
});

it("a committed write retires an in-flight status read that could still contain the older version", async () => {
  const h = await ready(),
    writeResult = deferred<ReturnType<typeof receipt>>(),
    oldStatus = deferred<ReturnType<typeof status>>();
  h.write.mockImplementation(async (_, options) => {
    options.dispatched();
    return writeResult.promise;
  });
  const writing = h.owner.write(request);
  await vi.waitFor(() => expect(h.write).toHaveBeenCalledOnce());
  h.readStatus.mockReturnValueOnce(oldStatus.promise);
  const reading = h.owner.refresh(),
    outcome = reading.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
  writeResult.resolve(receipt());
  await writing;
  oldStatus.resolve(status());
  expect(await outcome).toMatchObject({ error: { code: "cancelled" } });
  expect(h.owner.getSnapshot().configuration).toBeNull();
});
it("current reads cannot regress below a previously observed receipt or status", async () => {
  const h = await ready();
  await h.owner.write(request);
  await expect(h.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(h.owner.getSnapshot().configuration).toBeNull();
  h.readStatus.mockResolvedValue(configured(3));
  await h.owner.refresh();
  h.readStatus.mockResolvedValue(configured(2));
  await expect(h.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(h.owner.getSnapshot().configuration).toBeNull();
});

it("recovery reestablishes the observed version floor before current reads", async () => {
  const h = setup();
  h.journal.put(intent);
  h.journal.observe(intent, receipt());
  h.owner.recover();
  await expect(h.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  h.readStatus.mockResolvedValue(configured());
  await h.owner.refresh();
  expect(h.owner.getSnapshot().configuration?.version).toBe(1);
});
it("captures owner, storage and transport effects before caller mutation", async () => {
  const h = setup();
  h.input.scope.actorId = other;
  h.input.transport.status = vi.fn();
  h.input.transport.write = vi.fn();
  h.input.transport.read = vi.fn();
  h.input.invalidated = vi.fn();
  await h.owner.refresh();
  expect(await h.owner.write(request)).toEqual(receipt());
  expect(h.write).toHaveBeenCalledOnce();
  expect(h.readStatus).toHaveBeenCalledOnce();
  expect(h.input.transport.write).not.toHaveBeenCalled();
  expect(h.journal.read()[0]?.scope).toEqual(scope);
});
it("cancels a queued current read without acquiring transport work and permits a later refresh", async () => {
  const h = setup(),
    batch = createReadBatches(),
    held = deferred<void>(),
    blocking = batch.run(() => held.promise, h.parent.signal),
    owner = create({ ...h.input, readBatches: batch });
  owners.push(owner);
  const caller = new AbortController(),
    pending = owner.refresh({ signal: caller.signal }),
    rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  caller.abort();
  await rejected;
  expect(h.readStatus).not.toHaveBeenCalled();
  held.resolve();
  await blocking;
  await owner.refresh();
  expect(h.readStatus).toHaveBeenCalledOnce();
  expect(owner.getSnapshot()).toMatchObject({
    configuration: status(),
    refreshing: false,
  });
});
it("pre-cancelled write and original checks do not touch storage or transport", async () => {
  const h = await ready(),
    caller = new AbortController();
  caller.abort();
  await expect(
    h.owner.write(request, { signal: caller.signal }),
  ).rejects.toMatchObject({ code: "cancelled" });
  await expect(
    h.owner.checkOriginal(request.requestId, { signal: caller.signal }),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(h.write).not.toHaveBeenCalled();
  expect(h.read).not.toHaveBeenCalled();
  expect(h.values.size).toBe(0);
});
