import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@essential-budget/core";
import {
  budgetNavigationCommandSchema,
  type BudgetNavigationCommand,
  type BudgetNavigationReceipt,
} from "@essential-budget/core/budget-navigation";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetNavigationSession } from "../src/budget-navigation-session.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const context: SessionContext = {
  connectionId: a,
  instanceId: a,
  userId: a,
  generation: 1,
  mode: "hosted",
};
const initial = {
  selectedBudgetId: a,
  orderedBudgetIds: [a, b],
  version: 1,
  scopeRevision: 2,
};
const command = budgetNavigationCommandSchema.parse({
  command: "budget.select",
  requestId,
  expectedVersion: 1,
  budgetId: b,
});
const receipt = {
  ...initial,
  selectedBudgetId: b,
  requestId,
  version: 2,
  scopeRevision: 3,
};
function fixture() {
  const lifetime = new AbortController();
  const saved = new Map<string, BudgetNavigationCommand>();
  const journal = {
    read: vi.fn(() => [...saved.values()]),
    put: vi.fn((value: BudgetNavigationCommand) => {
      saved.set(value.requestId, value);
    }),
    remove: vi.fn((key: string) => {
      saved.delete(key);
    }),
  };
  const write = deferredAuth<BudgetNavigationReceipt>();
  const data = {
    readBudgetNavigation: vi.fn(async () => initial),
    mutateBudgetNavigation: vi.fn(() => write.promise),
  };
  const store = createBudgetNavigationSession({
    context,
    lifetime: lifetime.signal,
    data,
    journal,
  });
  return { store, lifetime, saved, journal, data, write };
}
describe("scoped durable budget navigation", () => {
  it("reads once on demand, previews selection without claiming its version and coalesces reentrant submissions", async () => {
    const f = fixture();
    expect(f.data.readBudgetNavigation).not.toHaveBeenCalled();
    const read = f.store.refresh();
    expect(f.store.refresh()).toBe(read);
    await read;
    let observed: Promise<BudgetNavigationReceipt> | undefined;
    const unsubscribe = f.store.subscribe(() => {
      if (f.store.getSnapshot().pending[0]?.status === "saving" && !observed)
        observed = f.store.mutate(command);
    });
    const operation = f.store.mutate(command);
    expect(observed).toBe(operation);
    expect(f.store.retry(requestId)).toBe(operation);
    expect(f.store.getSnapshot().navigation).toEqual({
      ...initial,
      selectedBudgetId: b,
    });
    expect(f.store.getSnapshot().confirmed).toEqual(initial);
    expect(f.saved.get(requestId)).toEqual(command);
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(
      f.store.mutate({ ...command, requestId: b }),
    ).rejects.toMatchObject({ code: "retry_later" });
    await expect(
      f.store.mutate({ ...command, budgetId: a }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    f.write.resolve(receipt);
    await expect(operation).resolves.toEqual(receipt);
    expect(f.data.mutateBudgetNavigation).toHaveBeenCalledTimes(1);
    expect(f.store.getSnapshot()).toMatchObject({
      navigation: { selectedBudgetId: b, version: 2 },
      pending: [],
      error: null,
    });
    expect(f.saved.size).toBe(0);
    unsubscribe();
    f.store.dispose();
  });
  it("rejects malformed intent before storage or dispatch and rolls back only definite failures", async () => {
    const f = fixture();
    await f.store.refresh();
    await expect(
      f.store.mutate({ ...command, userId: b }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.journal.put).not.toHaveBeenCalled();
    const operation = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "version_conflict",
    });
    f.write.reject(platformError("version_conflict"));
    await operation;
    expect(f.store.getSnapshot()).toMatchObject({
      navigation: initial,
      pending: [],
      error: { code: "version_conflict" },
    });
    expect(f.saved.size).toBe(0);
    await expect(f.store.retry(requestId)).rejects.toMatchObject({
      code: "invalid_input",
    });
    f.store.dispose();
  });
  it("retains uncertain writes across reload and retires only an exact receipt without rewinding a newer read", async () => {
    const f = fixture();
    await f.store.refresh();
    const outcome = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.write.reject(platformError("transport_outcome_unknown"));
    await outcome;
    expect(f.store.getSnapshot()).toMatchObject({
      navigation: { selectedBudgetId: b, version: 1 },
      pending: [{ status: "uncertain", requestId }],
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await f.store.refresh();
    expect(f.store.getSnapshot()).toMatchObject({
      navigation: initial,
      pending: [{ status: "uncertain" }],
    });
    expect(f.saved.size).toBe(1);
    f.store.dispose();
    const later = { ...initial, version: 3, scopeRevision: 4 };
    const data = {
      readBudgetNavigation: vi.fn(async () => later),
      mutateBudgetNavigation: vi.fn(async () => receipt),
    };
    const reloaded = createBudgetNavigationSession({
      context,
      lifetime: new AbortController().signal,
      data,
      journal: f.journal,
    });
    expect(reloaded.getSnapshot()).toMatchObject({
      navigation: null,
      pending: [{ status: "uncertain" }],
    });
    await reloaded.refresh();
    await expect(reloaded.retry(requestId)).resolves.toEqual(receipt);
    expect(data.mutateBudgetNavigation).toHaveBeenCalledWith(
      context,
      command,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(reloaded.getSnapshot()).toMatchObject({
      navigation: later,
      pending: [],
    });
    expect(f.saved.size).toBe(0);
    reloaded.dispose();
  });
  it("keeps malformed committed replies uncertain and does not discard their journal record", async () => {
    const f = fixture();
    await f.store.refresh();
    const result = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    f.write.resolve({ ...receipt, selectedBudgetId: a });
    await result;
    expect(f.store.getSnapshot().pending[0]?.status).toBe("uncertain");
    expect(f.saved.get(requestId)).toEqual(command);
    f.store.dispose();
  });
  it("fences an older in-flight read against a later committed write", async () => {
    const f = fixture();
    await f.store.refresh();
    const delayed = deferredAuth<typeof initial>();
    f.data.readBudgetNavigation.mockReturnValueOnce(delayed.promise);
    const read = f.store.refresh();
    await expect
      .poll(() => f.data.readBudgetNavigation.mock.calls.length)
      .toBe(2);
    const write = f.store.mutate(command);
    f.write.resolve(receipt);
    await write;
    delayed.resolve(initial);
    await read;
    expect(f.store.getSnapshot().confirmed).toMatchObject({
      selectedBudgetId: b,
      version: 2,
      scopeRevision: 3,
    });
    f.store.dispose();
  });
  it("retains recovery errors until storage can preserve and clean exact requests", async () => {
    const f = fixture();
    f.journal.put.mockImplementationOnce(() => {
      throw new Error("synthetic storage failure");
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.data.mutateBudgetNavigation).not.toHaveBeenCalled();
    expect(f.store.getSnapshot().recoveryError).toBe(true);
    await expect(f.store.retry(requestId)).rejects.toMatchObject({
      code: "retry_later",
    });
    f.store.recover();
    f.journal.remove.mockImplementationOnce(() => {
      throw new Error("synthetic cleanup failure");
    });
    const result = f.store.mutate(command);
    f.write.resolve(receipt);
    await result;
    expect(f.store.getSnapshot()).toMatchObject({
      confirmed: { version: 2 },
      recoveryError: true,
      pending: [],
    });
    expect(f.saved.size).toBe(1);
    await expect(
      f.store.mutate({ ...command, requestId: b, expectedVersion: 2 }),
    ).rejects.toMatchObject({ code: "retry_later" });
    f.store.recover();
    expect(f.store.getSnapshot()).toMatchObject({
      recoveryError: false,
      pending: [],
    });
    expect(f.saved.size).toBe(0);
    f.store.dispose();
  });
  it("isolates corrupt journals from readable authoritative data and recovers without dispatch", async () => {
    const f = fixture();
    f.store.dispose();
    f.journal.read.mockImplementationOnce(() => {
      throw new Error("synthetic corrupt record");
    });
    const next = createBudgetNavigationSession({
      context,
      lifetime: new AbortController().signal,
      data: f.data,
      journal: f.journal,
    });
    expect(next.getSnapshot().recoveryError).toBe(true);
    await next.refresh();
    expect(next.getSnapshot().confirmed).toEqual(initial);
    next.recover();
    expect(next.getSnapshot().recoveryError).toBe(false);
    expect(f.data.mutateBudgetNavigation).not.toHaveBeenCalled();
    next.dispose();
  });
  it("loads multiple tab intents without optimism and admits only one exact retry at a time", async () => {
    const f = fixture();
    f.saved.set(requestId, command);
    f.saved.set(
      b,
      budgetNavigationCommandSchema.parse({ ...command, requestId: b }),
    );
    f.store.recover();
    await f.store.refresh();
    expect(f.store.getSnapshot().navigation).toEqual(initial);
    expect(f.store.getSnapshot().pending).toHaveLength(2);
    const first = f.store.retry(requestId);
    await expect(f.store.retry(b)).rejects.toMatchObject({
      code: "retry_later",
    });
    f.write.resolve(receipt);
    await first;
    expect(f.saved.size).toBe(1);
    expect(f.store.getSnapshot().pending[0]?.requestId).toBe(b);
    f.store.dispose();
  });
  it("makes read failures retryable and publishes closed state before disposal observers can reenter", async () => {
    const f = fixture();
    f.data.readBudgetNavigation.mockRejectedValueOnce(
      new Error("private synthetic failure"),
    );
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.store.getSnapshot()).toMatchObject({
      refreshing: false,
      error: { code: "retry_later" },
    });
    await f.store.refresh();
    expect(f.store.getSnapshot().error).toBeNull();
    const observer = vi.fn(() => {
      if (f.store.getSnapshot().closed)
        expect(() => f.store.recover()).toThrow(
          expect.objectContaining({ code: "cancelled" }),
        );
    });
    f.store.subscribe(observer);
    f.lifetime.abort();
    expect(observer).toHaveBeenCalledTimes(1);
    expect(f.store.getSnapshot()).toMatchObject({
      closed: true,
      navigation: null,
      pending: [],
    });
    await expect(f.store.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(f.store.retry(requestId)).rejects.toMatchObject({
      code: "cancelled",
    });
    f.store.subscribe(observer)();
    f.store.dispose();
    expect(observer).toHaveBeenCalledTimes(1);
  });
  it("aborts an admitted write and ignores its late receipt while retaining reload recovery", async () => {
    const f = fixture();
    await f.store.refresh();
    const outcome = expect(f.store.mutate(command)).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect
      .poll(() => f.data.mutateBudgetNavigation.mock.calls.length)
      .toBe(1);
    f.lifetime.abort();
    await outcome;
    f.write.resolve(receipt);
    await Promise.resolve();
    expect(f.saved.get(requestId)).toEqual(command);
    expect(f.store.getSnapshot()).toMatchObject({
      closed: true,
      confirmed: null,
      navigation: null,
    });
  });
});
