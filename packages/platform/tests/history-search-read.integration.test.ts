import { describe, expect, it, vi } from "vitest";
import {
  historySearchPageRequestSchema,
  historySearchPageSchema,
  type HistorySearchPage,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readHistorySearch } from "../src/history-search-read.js";
import {
  resolutionOwnerFixture,
  resolutionId as id,
} from "./resolution-owner-fixture.js";

const fixture = resolutionOwnerFixture();
const original = fixture.closed.history[0]!;
const cursor = { id: original.id, createdAt: original.createdAt };
const revision = { generation: 2, afterId: id(90), completed: false };
const request = {
  budgetId: original.budgetId,
  query: { kind: "text" as const, text: "original" },
  statuses: ["resolved" as const, "deleted" as const],
  expectedScopeRevision: null,
  expectedSearchRevision: null,
};
function page(patch: Record<string, unknown> = {}): HistorySearchPage {
  return historySearchPageSchema.parse({
    budgetId: request.budgetId,
    permission: "view",
    scopeRevision: 7,
    searchRevision: revision,
    query: request.query,
    statuses: request.statuses,
    after: null,
    nextAfter: null,
    totalCount: 1,
    items: [original],
    ...patch,
  });
}
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise<unknown>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function setup(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(1), mode });
  const session = scope.bind(connection, {
    state: "ready",
    mode,
    instanceId: id(1),
    user: { id: id(1), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  const transport = { execute: vi.fn(execute) };
  return {
    scope,
    connection,
    session,
    transport,
    adapter: createDataAdapter({
      connection,
      scope,
      transport,
      timeoutMs: 1000,
    }),
  };
}
describe("History search adapter lifetime", () => {
  it("dispatches fenced sequential pages and publishes only complete original entities", async () => {
    const gate = deferred();
    const signals: AbortSignal[] = [];
    const instance = setup(async (call) => {
      expect(call.operation).toBe("history-search.read");
      signals.push(call.signal);
      const input = historySearchPageRequestSchema.parse(call.request);
      expect(input).toEqual({
        ...request,
        after: signals.length === 1 ? null : cursor,
        expectedScopeRevision: signals.length === 1 ? null : 7,
        expectedSearchRevision: signals.length === 1 ? null : revision,
      });
      return signals.length === 1
        ? page({ totalCount: 2, nextAfter: cursor })
        : gate.promise;
    });
    const publish = vi.fn();
    const result = instance.adapter
      .readHistorySearch(instance.session, request)
      .then(publish);
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(publish).not.toHaveBeenCalled();
    const second = { ...original, id: id(0) };
    gate.resolve(page({ totalCount: 2, after: cursor, items: [second] }));
    await result;
    expect(publish).toHaveBeenCalledExactlyOnceWith({
      budgetId: request.budgetId,
      permission: "view",
      scopeRevision: 7,
      searchRevision: revision,
      query: request.query,
      statuses: request.statuses,
      totalCount: 2,
      items: [original, second],
    });
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
  it.each([
    "version_conflict",
    "denied",
    "membership_required",
    "not_found",
  ] as const)(
    "preserves %s without silently rebasing or retrying",
    async (code) => {
      const instance = setup(async () => {
        throw platformError(code);
      });
      await expect(
        instance.adapter.readHistorySearch(instance.session, request),
      ).rejects.toEqual(platformError(code));
      expect(instance.transport.execute).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    "scope",
    "generation",
    "progress",
    "completion",
    "query",
    "statuses",
    "permission",
    "count",
    "cursor",
    "target",
  ])("discards the entire traversal on changed %s", async (kind) => {
    let calls = 0;
    const instance = setup(async () => {
      if (++calls === 1) return page({ totalCount: 2, nextAfter: cursor });
      const last = page({
        totalCount: 2,
        after: cursor,
        items: [{ ...original, id: id(0) }],
      });
      if (kind === "scope") return { ...last, scopeRevision: 8 };
      if (kind === "generation")
        return { ...last, searchRevision: { ...revision, generation: 3 } };
      if (kind === "progress")
        return { ...last, searchRevision: { ...revision, afterId: id(91) } };
      if (kind === "completion")
        return { ...last, searchRevision: { ...revision, completed: true } };
      if (kind === "query")
        return { ...last, query: { kind: "text", text: "different" } };
      if (kind === "statuses") return { ...last, statuses: ["resolved"] };
      if (kind === "permission") return { ...last, permission: "edit" };
      if (kind === "count") return { ...last, totalCount: 3 };
      if (kind === "cursor") return { ...last, after: null };
      return { ...last, items: [{ ...last.items[0]!, budgetId: id(91) }] };
    });
    await expect(
      instance.adapter.readHistorySearch(instance.session, request),
    ).rejects.toEqual(platformError("retry_later"));
    expect(calls).toBe(2);
  });
  it.each(["caller", "session", "connection"])(
    "cancels a stalled second page after %s retirement",
    async (kind) => {
      const gate = deferred();
      const controller = new AbortController();
      const signals: AbortSignal[] = [];
      const instance = setup(async (call) => {
        signals.push(call.signal);
        return signals.length === 1
          ? page({ totalCount: 2, nextAfter: cursor })
          : gate.promise;
      });
      const result = instance.adapter.readHistorySearch(
        instance.session,
        request,
        { signal: controller.signal },
      );
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      if (kind === "caller") controller.abort();
      else if (kind === "session") instance.scope.clear();
      else instance.scope.select({ connectionId: id(2), mode: "hosted" });
      await expect(result).rejects.toEqual(platformError("cancelled"));
      gate.resolve(
        page({
          totalCount: 2,
          after: cursor,
          items: [{ ...original, id: id(0) }],
        }),
      );
      await expect(result).rejects.toEqual(platformError("cancelled"));
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    },
  );
  it("does not dispatch invalid or already cancelled requests", async () => {
    const instance = setup(async () => page());
    await expect(
      instance.adapter.readHistorySearch(instance.session, {
        ...request,
        expectedScopeRevision: -1,
      }),
    ).rejects.toEqual(platformError("invalid_input"));
    const controller = new AbortController();
    controller.abort();
    await expect(
      instance.adapter.readHistorySearch(instance.session, request, {
        signal: controller.signal,
      }),
    ).rejects.toEqual(platformError("cancelled"));
    expect(instance.transport.execute).not.toHaveBeenCalled();
  });
  it("keeps deferred local capability explicit", async () => {
    const instance = setup(async () => page(), "local");
    await expect(
      instance.adapter.readHistorySearch(instance.session, request),
    ).rejects.toEqual(platformError("capability_unavailable"));
    expect(instance.transport.execute).not.toHaveBeenCalled();
  });
  it("sanitizes unstructured failures and cleans the caller listener", async () => {
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    await expect(
      readHistorySearch(
        request,
        () => Promise.reject(undefined),
        controller.signal,
      ),
    ).rejects.toEqual(platformError("retry_later"));
    expect(removed).toHaveBeenCalledExactlyOnceWith(
      "abort",
      added.mock.calls[0]![1],
    );
  });
});
