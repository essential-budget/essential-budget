import { describe, expect, it, vi } from "vitest";
import {
  budgetOccurrencePageSchema,
  type BudgetOccurrencePage,
  type BudgetOccurrencePageRequest,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { readBudgetOccurrenceSnapshot } from "../src/budget-occurrence-read.js";

const budgetId = "00000000-0000-4000-8000-000000000020";
function empty(request: BudgetOccurrencePageRequest, revision = 0) {
  return budgetOccurrencePageSchema.parse({
    budgetId,
    permission: "view",
    scopeRevision: revision,
    family: request.family,
    afterId: request.afterId,
    nextAfterId: null,
    totalCount: 0,
    items: [],
  });
}
function deferred() {
  let resolve: (page: BudgetOccurrencePage) => void = () => {};
  const promise = new Promise<BudgetOccurrencePage>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
describe("complete occurrence read orchestration", () => {
  it("admits three independent families and publishes only after all six settle", async () => {
    const pending: {
      request: BudgetOccurrencePageRequest;
      signal: AbortSignal;
      gate: ReturnType<typeof deferred>;
    }[] = [];
    let active = 0;
    let maximum = 0;
    const complete = vi.fn();
    const result = readBudgetOccurrenceSnapshot(
      budgetId,
      async (request, signal) => {
        active++;
        maximum = Math.max(maximum, active);
        const gate = deferred();
        pending.push({ request, signal, gate });
        try {
          return await gate.promise;
        } finally {
          active--;
        }
      },
    ).then(complete);
    expect(pending).toHaveLength(3);
    expect(complete).not.toHaveBeenCalled();
    for (const row of pending.slice()) row.gate.resolve(empty(row.request));
    await vi.waitFor(() => expect(pending).toHaveLength(6));
    expect(complete).not.toHaveBeenCalled();
    for (const row of pending.slice(3)) row.gate.resolve(empty(row.request));
    await result;
    expect(maximum).toBe(3);
    expect(active).toBe(0);
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      budgetId,
      permission: "view",
      scopeRevision: 0,
      accounts: [],
      categories: [],
      flows: [],
      changes: [],
      openTransactions: [],
      history: [],
    });
    expect(pending.every((row) => row.signal.aborted)).toBe(true);
  });
  it.each(["revision", "permission"])(
    "restarts once after cross-family %s disagreement",
    async (kind) => {
      let attempt = 0;
      const read = vi.fn(async (request: BudgetOccurrencePageRequest) => {
        if (request.family === "accounts") attempt++;
        const page = empty(
          request,
          attempt === 1 && kind === "revision" && request.family === "accounts"
            ? 1
            : 2,
        );
        return attempt === 1 &&
          kind === "permission" &&
          request.family === "accounts"
          ? { ...page, permission: "edit" as const }
          : page;
      });
      await expect(
        readBudgetOccurrenceSnapshot(budgetId, read),
      ).resolves.toMatchObject({ permission: "view", scopeRevision: 2 });
      expect(attempt).toBe(2);
      expect(read).toHaveBeenCalledTimes(12);
    },
  );
  it("interrupts noncooperative siblings before restarting a revision conflict", async () => {
    let attempts = 0;
    const signals: AbortSignal[] = [];
    const read = vi.fn(
      async (request: BudgetOccurrencePageRequest, signal: AbortSignal) => {
        signals.push(signal);
        if (request.family === "accounts") attempts++;
        if (attempts === 1) {
          if (request.family === "accounts")
            throw platformError("version_conflict");
          return deferred().promise;
        }
        return empty(request, 2);
      },
    );
    await expect(
      readBudgetOccurrenceSnapshot(budgetId, read),
    ).resolves.toMatchObject({ scopeRevision: 2 });
    expect(read).toHaveBeenCalledTimes(9);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
  it.each(["conflict", "incomplete"])(
    "bounds persistent %s failures to two attempts",
    async (kind) => {
      let attempts = 0;
      const read = vi.fn(async (request: BudgetOccurrencePageRequest) => {
        if (request.family === "accounts") attempts++;
        if (kind === "conflict") throw platformError("version_conflict");
        return { ...empty(request), totalCount: 1 };
      });
      await expect(
        readBudgetOccurrenceSnapshot(budgetId, read),
      ).rejects.toEqual(platformError("retry_later"));
      expect(attempts).toBe(2);
      expect(read).toHaveBeenCalledTimes(6);
    },
  );
  it("preserves the first authority failure and interrupts stalled siblings without retry", async () => {
    const signals: AbortSignal[] = [];
    const read = vi.fn(
      async (request: BudgetOccurrencePageRequest, signal: AbortSignal) => {
        signals.push(signal);
        if (request.family === "accounts") throw platformError("denied");
        return deferred().promise;
      },
    );
    await expect(readBudgetOccurrenceSnapshot(budgetId, read)).rejects.toEqual(
      platformError("denied"),
    );
    expect(read).toHaveBeenCalledTimes(3);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
  it("cancels stalled reads and removes its caller listener before late settlement", async () => {
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    const pending: {
      request: BudgetOccurrencePageRequest;
      signal: AbortSignal;
      gate: ReturnType<typeof deferred>;
    }[] = [];
    const read = vi.fn(
      async (request: BudgetOccurrencePageRequest, signal: AbortSignal) => {
        const gate = deferred();
        pending.push({ request, signal, gate });
        return gate.promise;
      },
    );
    const result = readBudgetOccurrenceSnapshot(
      budgetId,
      read,
      controller.signal,
    );
    controller.abort();
    await expect(result).rejects.toEqual(platformError("cancelled"));
    expect(read).toHaveBeenCalledTimes(3);
    expect(pending.every((row) => row.signal.aborted)).toBe(true);
    expect(added).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledExactlyOnceWith(
      "abort",
      added.mock.calls[0]![1],
    );
    for (const row of pending) row.gate.resolve(empty(row.request));
    await expect(result).rejects.toEqual(platformError("cancelled"));
  });
  it("does not dispatch an already cancelled read", async () => {
    const controller = new AbortController();
    controller.abort();
    const read = vi.fn(async (request: BudgetOccurrencePageRequest) =>
      empty(request),
    );
    await expect(
      readBudgetOccurrenceSnapshot(budgetId, read, controller.signal),
    ).rejects.toEqual(platformError("cancelled"));
    expect(read).not.toHaveBeenCalled();
  });
  it("sanitizes an undefined rejection without losing the failure sentinel", async () => {
    const read = vi.fn(() => Promise.reject(undefined));
    await expect(readBudgetOccurrenceSnapshot(budgetId, read)).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(read).toHaveBeenCalledTimes(3);
  });
});
