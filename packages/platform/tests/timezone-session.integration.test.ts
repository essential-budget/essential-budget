import { describe, expect, it, vi } from "vitest";
import type { Bootstrap, SessionContext } from "@essential-budget/core";
import {
  timezoneCommandSchema,
  type TimezoneCommand,
  type TimezoneReceipt,
} from "@essential-budget/core/timezone";
import { platformError } from "@essential-budget/core/errors";
import { createTimezoneSession } from "../src/timezone-session.js";
import type { SessionBootstrapState } from "../src/session-bootstrap.js";
import type { DataAdapter } from "../src/data-adapter.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const requestId = "00000000-0000-4000-8000-000000000004";
const secondId = "00000000-0000-4000-8000-000000000005";
const context: SessionContext = {
  connectionId: "00000000-0000-4000-8000-000000000006",
  instanceId: "00000000-0000-4000-8000-000000000003",
  userId: sessionUser,
  generation: 1,
  mode: "hosted",
};
function initial(): Extract<Bootstrap, { state: "ready" }> {
  const value = readyBootstrap();
  if (value.state !== "ready") throw new Error("Expected ready fixture");
  return { ...value, settingsVersion: 1 };
}
const command = timezoneCommandSchema.parse({
  command: "timezone.set",
  requestId,
  expectedVersion: 1,
  timezone: "America/New_York",
});
const receipt: TimezoneReceipt = {
  requestId,
  userId: sessionUser,
  timezone: "America/New_York",
  settingsVersion: 2,
  scopeRevision: 5,
};
function fixture(
  options: {
    journal?: false;
    version?: false;
    local?: true;
    aborted?: true;
  } = {},
) {
  const lifetime = new AbortController();
  if (options.aborted) lifetime.abort();
  const captured = {
    ...context,
    ...(options.local ? { mode: "local" as const } : {}),
  };
  const value = initial();
  if (options.version === false) delete value.settingsVersion;
  let snapshot: SessionBootstrapState = {
    status: "ready",
    context: captured,
    bootstrap: value,
  };
  let server: ReturnType<typeof initial> = {
    ...initial(),
    timezone: receipt.timezone,
    settingsVersion: 2,
    scopeRevision: 5,
  };
  const listeners = new Set<() => void>();
  const publish = (next: SessionBootstrapState) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const bootstrap = {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: vi.fn(async () => {
      publish({ status: "ready", context: captured, bootstrap: server });
      return server;
    }),
  };
  const saved = new Map<string, TimezoneCommand>();
  const journal = {
    read: vi.fn(() => [...saved.values()]),
    put: vi.fn((value: TimezoneCommand) => {
      saved.set(value.requestId, value);
    }),
    remove: vi.fn((key: string) => {
      saved.delete(key);
    }),
  };
  const write = deferredAuth<TimezoneReceipt>();
  const data = {
    setTimezone: vi.fn<DataAdapter["setTimezone"]>(() => write.promise),
  };
  const store = createTimezoneSession({
    context: captured,
    lifetime: lifetime.signal,
    data,
    bootstrap,
    ...(options.journal === false ? {} : { journal }),
  });
  return {
    store,
    lifetime,
    bootstrap,
    publish,
    saved,
    journal,
    data,
    write,
    listeners,
    setServer: (next: typeof server) => {
      server = next;
    },
  };
}
describe("account timezone session ownership", () => {
  it("persists before dispatch, coalesces reentrant saves and confirms only refreshed bootstrap", async () => {
    const f = fixture();
    expect(f.bootstrap.refresh).not.toHaveBeenCalled();
    let observed: Promise<TimezoneReceipt> | undefined;
    const unsubscribe = f.store.subscribe(() => {
      if (f.store.getSnapshot().pending[0]?.status === "saving" && !observed)
        observed = f.store.mutate(command);
    });
    const operation = f.store.mutate(command);
    expect(observed).toBe(operation);
    expect(f.store.retry(requestId)).toBe(operation);
    expect(f.saved.get(requestId)).toEqual(command);
    expect(f.data.setTimezone).not.toHaveBeenCalled();
    expect(f.store.getSnapshot().timezone).toBe("UTC");
    expect(Object.isFrozen(f.store.getSnapshot().pending[0]?.command)).toBe(
      true,
    );
    await expect(
      f.store.mutate({ ...command, requestId: secondId }),
    ).rejects.toMatchObject({ code: "retry_later" });
    await expect(
      f.store.mutate({ ...command, timezone: "UTC" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    f.write.resolve(receipt);
    await expect(operation).resolves.toEqual(receipt);
    expect(f.data.setTimezone).toHaveBeenCalledOnce();
    expect(f.store.getSnapshot()).toMatchObject({
      timezone: receipt.timezone,
      settingsVersion: 2,
      pending: [],
      refreshRequired: false,
    });
    expect(f.saved.size).toBe(0);
    unsubscribe();
    f.store.dispose();
  });
  it("retains an exact uncertain request through reads and reload, without replay overwriting later bootstrap", async () => {
    const f = fixture();
    const operation = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.write.reject(new Error("synthetic lost response"));
    await operation;
    await f.store.refresh();
    expect(f.store.getSnapshot().pending).toMatchObject([
      { command, status: "uncertain" },
    ]);
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.saved.get(requestId)).toEqual(command);
    f.store.dispose();
    f.setServer({
      ...initial(),
      timezone: "Asia/Tokyo",
      settingsVersion: 3,
      scopeRevision: 6,
    });
    const data = { setTimezone: vi.fn(async () => receipt) };
    const reloaded = createTimezoneSession({
      context,
      lifetime: new AbortController().signal,
      data,
      bootstrap: f.bootstrap,
      journal: f.journal,
    });
    await reloaded.refresh();
    await expect(reloaded.retry(requestId)).resolves.toEqual(receipt);
    expect(data.setTimezone).toHaveBeenCalledWith(
      context,
      command,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(reloaded.getSnapshot()).toMatchObject({
      timezone: "Asia/Tokyo",
      settingsVersion: 3,
      pending: [],
    });
    expect(f.saved.size).toBe(0);
    reloaded.dispose();
  });
  it.each([
    { ...receipt, requestId: secondId },
    { ...receipt, userId: secondId },
    { ...receipt, timezone: "UTC" as const },
    { ...receipt, settingsVersion: 4 },
    { ...receipt, scopeRevision: 0 },
  ])("keeps a mismatched committed reply uncertain: %j", async (response) => {
    const f = fixture();
    const operation = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.write.resolve(response);
    await operation;
    expect(f.store.getSnapshot().pending).toMatchObject([
      { status: "uncertain" },
    ]);
    expect(f.saved.get(requestId)).toEqual(command);
    expect(f.bootstrap.refresh).not.toHaveBeenCalled();
    f.store.dispose();
  });
  it("rejects hostile commands before storage and retires a known conflict while refreshing for review", async () => {
    const f = fixture();
    await expect(
      f.store.mutate({ ...command, userId: secondId }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.journal.put).not.toHaveBeenCalled();
    const operation = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "version_conflict",
    });
    f.write.reject(platformError("version_conflict"));
    await operation;
    expect(f.store.getSnapshot()).toMatchObject({
      pending: [],
      error: { code: "version_conflict" },
      refreshRequired: false,
      settingsVersion: 2,
    });
    expect(f.saved.size).toBe(0);
    await expect(f.store.retry(requestId)).rejects.toMatchObject({
      code: "invalid_input",
    });
    f.store.dispose();
  });
  it("keeps confirmed success distinct from a failed post-commit refresh and retries only the read", async () => {
    const f = fixture();
    f.bootstrap.refresh.mockRejectedValueOnce(
      new Error("synthetic read unavailable"),
    );
    const operation = f.store.mutate(command);
    f.write.resolve(receipt);
    await expect(operation).resolves.toEqual(receipt);
    expect(f.store.getSnapshot()).toMatchObject({
      timezone: "UTC",
      pending: [],
      refreshRequired: true,
      refreshError: { code: "retry_later" },
    });
    expect(f.saved.size).toBe(0);
    await expect(
      f.store.mutate({ ...command, requestId: secondId, expectedVersion: 2 }),
    ).rejects.toMatchObject({ code: "retry_later" });
    await f.store.refresh();
    expect(f.data.setTimezone).toHaveBeenCalledOnce();
    expect(f.store.getSnapshot()).toMatchObject({
      timezone: receipt.timezone,
      refreshRequired: false,
      refreshError: null,
    });
    f.store.dispose();
  });
  it("crosses a pre-commit bootstrap read once and bounds persistently stale refreshes", async () => {
    const f = fixture();
    const delayed = deferredAuth<ReturnType<typeof initial>>();
    f.bootstrap.refresh.mockReturnValueOnce(delayed.promise);
    const operation = f.store.mutate(command);
    const read = f.store.refresh();
    expect(f.store.refresh()).toBe(read);
    await expect.poll(() => f.data.setTimezone.mock.calls.length).toBe(1);
    f.write.resolve(receipt);
    await expect.poll(() => f.saved.size).toBe(0);
    delayed.resolve(initial());
    await read;
    await operation;
    expect(f.bootstrap.refresh).toHaveBeenCalledTimes(2);
    expect(f.store.getSnapshot().timezone).toBe(receipt.timezone);
    f.store.dispose();
    const stale = fixture();
    stale.setServer(initial());
    const result = stale.store.mutate(command);
    stale.write.resolve(receipt);
    await result;
    expect(stale.bootstrap.refresh).toHaveBeenCalledTimes(2);
    expect(stale.store.getSnapshot()).toMatchObject({
      refreshRequired: true,
      refreshError: { code: "retry_later" },
      pending: [],
    });
    stale.store.dispose();
  });
  it("blocks dispatch on journal failures and retries committed cleanup without repeating the write", async () => {
    const f = fixture();
    f.journal.put.mockImplementationOnce(() => {
      throw new Error("synthetic full storage");
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.data.setTimezone).not.toHaveBeenCalled();
    f.store.recover();
    f.journal.remove.mockImplementationOnce(() => {
      throw new Error("synthetic cleanup unavailable");
    });
    const operation = f.store.mutate(command);
    f.write.resolve(receipt);
    await operation;
    expect(f.store.getSnapshot()).toMatchObject({
      recoveryError: true,
      pending: [],
    });
    expect(f.saved.size).toBe(1);
    f.store.recover();
    expect(f.saved.size).toBe(0);
    expect(f.store.getSnapshot().recoveryError).toBe(false);
    expect(f.data.setTimezone).toHaveBeenCalledOnce();
    f.store.dispose();
  });
  it("preserves corrupt journals and discovers other tab requests before allowing a new save", async () => {
    const f = fixture();
    f.journal.read.mockImplementationOnce(() => {
      throw new Error("synthetic corrupt record");
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.store.getSnapshot().recoveryError).toBe(true);
    f.saved.set(secondId, { ...command, requestId: secondId });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.data.setTimezone).not.toHaveBeenCalled();
    expect(f.store.getSnapshot().pending).toMatchObject([
      { command: { requestId: secondId }, status: "uncertain" },
    ]);
    f.store.recover();
    expect(f.store.getSnapshot().pending).toHaveLength(1);
    f.saved.set(secondId, {
      ...command,
      requestId: secondId,
      expectedVersion: 3,
    });
    f.store.recover();
    expect(f.store.getSnapshot().recoveryError).toBe(true);
    expect(f.saved.get(secondId)?.expectedVersion).toBe(3);
    f.store.dispose();
  });
  it("retries multiple recovered tab requests one at a time without rebasing them", async () => {
    const f = fixture();
    f.saved.set(requestId, command);
    f.saved.set(secondId, { ...command, requestId: secondId });
    f.store.recover();
    const operation = f.store.retry(requestId);
    await expect(f.store.retry(secondId)).rejects.toMatchObject({
      code: "retry_later",
    });
    f.write.resolve(receipt);
    await operation;
    f.data.setTimezone.mockResolvedValueOnce({
      ...receipt,
      requestId: secondId,
    });
    await f.store.retry(secondId);
    expect(f.data.setTimezone.mock.calls[1]?.[1]).toEqual({
      ...command,
      requestId: secondId,
    });
    expect(f.saved.size).toBe(0);
    f.store.dispose();
  });
  it.each([
    { journal: false as const },
    { version: false as const },
    { local: true as const },
  ])("refuses unsupported writes without dispatch: %j", async (options) => {
    const f = fixture(options);
    expect(f.store.getSnapshot().available).toBe(false);
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    expect(f.data.setTimezone).not.toHaveBeenCalled();
    f.store.dispose();
  });
  it("does not expose another scope's bootstrap or admit its writes", async () => {
    const f = fixture();
    f.publish({
      status: "ready",
      context: { ...context, userId: secondId },
      bootstrap: initial(),
    });
    expect(f.store.getSnapshot()).toMatchObject({
      timezone: null,
      settingsVersion: null,
      available: false,
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.data.setTimezone).not.toHaveBeenCalled();
    f.store.dispose();
  });
  it("clears private memory and listeners on retirement while preserving dispatched intent for reload", async () => {
    const f = fixture();
    const listener = vi.fn();
    f.store.subscribe(listener);
    const operation = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect.poll(() => f.data.setTimezone.mock.calls.length).toBe(1);
    f.lifetime.abort();
    await operation;
    const calls = listener.mock.calls.length;
    expect(f.store.getSnapshot()).toMatchObject({
      closed: true,
      timezone: null,
      settingsVersion: null,
      pending: [],
    });
    expect(f.saved.get(requestId)).toEqual(command);
    expect(f.listeners.size).toBe(0);
    f.write.resolve(receipt);
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(calls);
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(f.store.retry(requestId)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(() => f.store.recover()).toThrow();
    f.store.dispose();
    const stopped = fixture({ aborted: true });
    expect(stopped.journal.read).not.toHaveBeenCalled();
    await expect(stopped.store.mutate(command)).rejects.toMatchObject({
      code: "cancelled",
    });
  });
});
