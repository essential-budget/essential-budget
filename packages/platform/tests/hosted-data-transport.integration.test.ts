import { flowAccountOwnerFixture } from "./flow-account-owner-fixture.js";
import { flowCategoryOwnerFixture } from "./flow-category-owner-fixture.js";
import { historyDeletionOwnerFixture } from "./history-deletion-owner-fixture.js";
import { occurrenceMoveFixture } from "./occurrence-move-fixture.js";
import { occurrenceSaveFixture } from "./occurrence-save-fixture.js";
import { z } from "zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  budgetCommandSchema,
  budgetOccurrencesSchema,
  budgetOccurrencePageSchema,
  budgetOccurrencePageRequestSchema,
  type BudgetOccurrencePageRequest,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const reference = "a".repeat(20);
const origin = `https://${reference}.supabase.co`;
const config = {
  projectReference: reference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id,
};
const accessToken =
  "e30." +
  Buffer.from(
    JSON.stringify({
      sub: id,
      session_id: other,
      role: "authenticated",
      iss: origin + "/auth/v1",
      aud: "authenticated",
    }),
  ).toString("base64url") +
  ".synthetic";
const ready = {
  state: "ready",
  mode: "hosted",
  instanceId: id,
  user: { id, email: null },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
const required = {
  state: "membership-required",
  mode: "hosted",
  instanceId: id,
  userId: id,
};
const command = budgetCommandSchema.parse({
  command: "budget.delete",
  requestId: id,
  budgetId: id,
  expectedVersion: 1,
});
const receipt = {
  requestId: id,
  scopeRevision: 1,
  entities: [],
  deleted: [{ kind: "budget", id, version: 2 }],
};
function largeOccurrenceSnapshot() {
  const syntheticId = (number: number) =>
    `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const records = Array.from({ length: 8000 }, (_, index) => {
    const scheduleId = syntheticId(10000 + index);
    return {
      id: syntheticId(20000 + index),
      budgetId: id,
      flowId: null,
      scheduleId,
      position: 1,
      status: "resolved",
      dueDate: "2026-01-01",
      payOnDate: "2026-01-01",
      paidDate: "2026-01-01",
      name: "Synthetic archived event",
      description: "Synthetic retained context ".repeat(12),
      amount: -75,
      budgetedAmount: 100,
      accountId: null,
      categoryId: null,
      transferToAccountId: null,
      accountSnapshot: {
        id: other,
        name: "Synthetic archived account",
        type: "checking",
        iconName: null,
      },
      categorySnapshot: {
        id: syntheticId(3),
        name: "Synthetic archived category",
        type: "expense",
        iconName: null,
        parent: null,
        paletteIndex: null,
      },
      transferSnapshot: null,
      scheduleSnapshot: {
        id: scheduleId,
        flowId: syntheticId(30000 + index),
        amount: 100,
        timing: {
          kind: "one-time",
          oneTimeDate: "2026-01-01",
          startingPosition: 1,
          endDate: null,
        },
      },
      changeId: null,
      trackActuals: true,
      transactionIds: [],
      createdAt: "2026-01-01T12:00:00.000Z",
      updatedAt: "2026-01-01T12:00:00.000Z",
      version: 1,
    };
  });
  const snapshot = budgetOccurrencesSchema.parse({
    budgetId: id,
    permission: "view",
    scopeRevision: 7,
    accounts: [],
    categories: [],
    flows: [],
    changes: [],
    openTransactions: [],
    history: records,
  });

  return snapshot;
}
type Responder = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;
function responseAt(
  url: string,
  body: ConstructorParameters<typeof Response>[0],
  init: ResponseInit = {},
) {
  const response = new Response(body, init);
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function json(value: unknown, status = 200): Responder {
  return (url) =>
    responseAt(url, JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
}
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function harness(...replies: Responder[]) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected synthetic request");
    return reply(url, init);
  });
  const credentials = vi.fn(async (): Promise<unknown> => ({
    userId: id,
    accessToken,
  }));
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "hosted" });
  const transport = createHostedDataTransport(config, { fetch, credentials });
  const adapter = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 1000,
  });
  const initialize = async () =>
    scope.bind(connection, await adapter.bootstrap(connection));
  return {
    fetch,
    credentials,
    scope,
    connection,
    transport,
    adapter,
    initialize,
  };
}
afterEach(() => vi.useRealTimers());

describe("hosted data transport boundary", () => {
  it.each([false, true])(
    "sends a account replacement through one scoped RPC, empty=%s",
    async (empty) => {
      const { command, receipt } = flowAccountOwnerFixture(empty);
      const state = harness(json(ready), json(receipt));
      try {
        const session = await state.initialize();
        await expect(
          state.adapter.mutateFlowAccountReplacement(session, command),
        ).resolves.toEqual(receipt);
        expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
          origin + "/rest/v1/rpc/fn_session_bootstrap",
          origin + "/rest/v1/rpc/fn_flow_account_replace",
        ]);
        expect(state.fetch.mock.calls[1]![1]).toMatchObject({
          method: "POST",
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          body: JSON.stringify({ request: command }),
          headers: {
            apikey: config.publishableKey,
            Authorization: `Bearer ${accessToken}`,
          },
        });
        expect(state.fetch.mock.calls[1]![1].signal?.aborted).toBe(true);
        expect(state.credentials).toHaveBeenCalledTimes(2);
      } finally {
        state.scope.clear();
      }
    },
  );

  it.each([false, true])(
    "sends a category replacement through one scoped RPC, empty=%s",
    async (empty) => {
      const { command, receipt } = flowCategoryOwnerFixture(empty);
      const state = harness(json(ready), json(receipt));
      try {
        const session = await state.initialize();
        await expect(
          state.adapter.mutateFlowCategoryReplacement(session, command),
        ).resolves.toEqual(receipt);
        expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
          origin + "/rest/v1/rpc/fn_session_bootstrap",
          origin + "/rest/v1/rpc/fn_flow_category_replace",
        ]);
        expect(state.fetch.mock.calls[1]![1]).toMatchObject({
          method: "POST",
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          body: JSON.stringify({ request: command }),
          headers: {
            apikey: config.publishableKey,
            Authorization: `Bearer ${accessToken}`,
          },
        });
        expect(state.fetch.mock.calls[1]![1].signal?.aborted).toBe(true);
        expect(state.credentials).toHaveBeenCalledTimes(2);
      } finally {
        state.scope.clear();
      }
    },
  );

  it("sends an explicit History deletion through one scoped authenticated RPC after bootstrap", async () => {
    const { command, receipt } = historyDeletionOwnerFixture();
    const state = harness(json(ready), json(receipt));
    try {
      const session = await state.initialize();
      await expect(
        state.adapter.mutateHistoryDeletion(session, command),
      ).resolves.toEqual(receipt);
      expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
        origin + "/rest/v1/rpc/fn_session_bootstrap",
        origin + "/rest/v1/rpc/fn_history_delete",
      ]);
      expect(state.fetch.mock.calls[1]![1]).toMatchObject({
        method: "POST",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        body: JSON.stringify({ request: command }),
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      expect(state.fetch.mock.calls[1]![1].signal?.aborted).toBe(true);
      expect(state.credentials).toHaveBeenCalledTimes(2);
    } finally {
      state.scope.clear();
    }
  });

  it("sends a Planner move through one scoped authenticated RPC after bootstrap", async () => {
    const { command, receipt } = occurrenceMoveFixture();
    const state = harness(json(ready), json(receipt));
    try {
      const session = await state.initialize();
      await expect(
        state.adapter.mutateOccurrenceMove(session, command),
      ).resolves.toEqual(receipt);
      expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
        origin + "/rest/v1/rpc/fn_session_bootstrap",
        origin + "/rest/v1/rpc/fn_occurrence_move",
      ]);
      expect(state.fetch.mock.calls[1]![1]).toMatchObject({
        method: "POST",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        body: JSON.stringify({ request: command }),
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      expect(state.fetch.mock.calls[1]![1].signal?.aborted).toBe(true);
      expect(state.credentials).toHaveBeenCalledTimes(2);
    } finally {
      state.scope.clear();
    }
  });

  it("uses selected-user credentials and exact RPC envelopes, returning a committed receipt", async () => {
    const state = harness(json(ready), json(receipt));
    const session = await state.initialize();
    await expect(state.adapter.mutateBudget(session, command)).resolves.toEqual(
      receipt,
    );
    expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
      origin + "/rest/v1/rpc/fn_session_bootstrap",
      origin + "/rest/v1/rpc/fn_budget_mutate",
    ]);
    expect(state.fetch.mock.calls[0]?.[1].body).toBe("{}");
    expect(state.fetch.mock.calls[1]?.[1].body).toBe(
      JSON.stringify({ request: command }),
    );
    for (const [, init] of state.fetch.mock.calls) {
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      expect(init.signal?.aborted).toBe(true);
    }
    expect(state.credentials).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(state.adapter)).not.toContain(accessToken);
  });

  it("requires real bootstrap on the transport before any mutation", async () => {
    const state = harness();
    const synthetic = state.scope.bind(state.connection, ready);
    await expect(
      state.adapter.mutateBudget(synthetic, command),
    ).rejects.toEqual(platformError("cancelled", id));
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.credentials).not.toHaveBeenCalled();
  });

  it("validates mode, context, bound identity and credential identity before HTTP", async () => {
    const state = harness(json(ready));
    const session = await state.initialize();
    const controller = new AbortController();
    const dispatched = vi.fn();
    for (const [context, code] of [
      [{ ...session, instanceId: "invalid" }, "invalid_input"],
      [{ ...session, mode: "local" }, "capability_unavailable"],
      [{ ...session, userId: other }, "unauthenticated"],
      [{ ...session, instanceId: other }, "cancelled"],
    ] as const)
      await expect(
        state.transport.execute({
          operation: "budget.mutate",
          context,
          request: command,
          signal: controller.signal,
          dispatched,
        }),
      ).rejects.toMatchObject({ code });
    state.credentials.mockResolvedValueOnce({ userId: other, accessToken });
    await expect(state.adapter.mutateBudget(session, command)).rejects.toEqual(
      platformError("unauthenticated", id),
    );
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(dispatched).not.toHaveBeenCalled();
  });

  it("preserves required state and refuses a mismatched bootstrap subject or mode", async () => {
    const state = harness(json(required));
    await expect(state.adapter.bootstrap(state.connection)).resolves.toEqual(
      required,
    );
    for (const [value, code] of [
      [{ ...ready, user: { id: other, email: null } }, "unauthenticated"],
      [{ ...required, userId: other }, "unauthenticated"],
      [{ ...ready, mode: "local" }, "capability_unavailable"],
      [{ ...ready, instanceId: "invalid" }, "retry_later"],
    ] as const) {
      const invalid = harness(json(value));
      await expect(
        invalid.adapter.bootstrap(invalid.connection),
      ).rejects.toMatchObject({ code });
    }
  });

  it("maps exact SQL refusals and HTTP authentication without leaking diagnostics", async () => {
    for (const [reply, code] of [
      [
        json(
          { code: "P0001", message: "EB_VERSION_CONFLICT", details: "private" },
          400,
        ),
        "version_conflict",
      ],
      [json({ message: "private" }, 403), "denied"],
      [json({ message: "private" }, 500), "transport_outcome_unknown"],
      [json({ message: "private" }, 401), "unauthenticated"],
      [json({ message: "private" }, 429), "retry_later"],
    ] as const) {
      const state = harness(json(ready), reply);
      const session = await state.initialize();
      await expect(
        state.adapter.mutateBudget(session, command),
      ).rejects.toEqual(platformError(code, id));
      expect(state.fetch).toHaveBeenCalledTimes(2);
    }
  });

  it("rejects redirects and changed final destinations without following them", async () => {
    for (const reply of [
      (url: string) => responseAt(url, "private", { status: 302 }),
      () => responseAt("https://example.invalid/", "private"),
      (url: string) => {
        const response = responseAt(url, "private");
        Object.defineProperty(response, "redirected", { value: true });
        return response;
      },
    ]) {
      const state = harness(json(ready), reply);
      const session = await state.initialize();
      await expect(
        state.adapter.mutateBudget(session, command),
      ).rejects.toEqual(platformError("transport_outcome_unknown", id));
      expect(state.fetch).toHaveBeenCalledTimes(2);
    }
  });

  it("rejects malformed JSON, UTF-8, content types and unrelated receipts", async () => {
    for (const reply of [
      (url: string) =>
        responseAt(url, "{", {
          headers: { "content-type": "application/json" },
        }),
      (url: string) =>
        responseAt(url, new Uint8Array([255]), {
          headers: { "content-type": "application/json" },
        }),
      (url: string) =>
        responseAt(url, JSON.stringify(receipt), {
          headers: { "content-type": "text/html" },
        }),
      (url: string) => responseAt(url, null),
      json({ ...receipt, requestId: other }),
      json({ ...receipt, privateField: "private" }),
    ]) {
      const state = harness(json(ready), reply);
      const session = await state.initialize();
      await expect(
        state.adapter.mutateBudget(session, command),
      ).rejects.toEqual(platformError("transport_outcome_unknown", id));
    }
  });

  it("bounds declared and streamed bodies and cancels their producers", async () => {
    for (const declared of [true, false]) {
      const cancelled = vi.fn();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1));
        },
        cancel: cancelled,
      });
      const state = harness(json(ready), (url) =>
        responseAt(url, stream, {
          headers: {
            "content-type": "application/json",
            ...(declared ? { "content-length": "8388609" } : {}),
          },
        }),
      );
      const session = await state.initialize();
      await expect(
        state.adapter.mutateBudget(session, command),
      ).rejects.toEqual(platformError("transport_outcome_unknown", id));
      expect(cancelled).toHaveBeenCalledTimes(1);
      expect(stream.locked).toBe(false);
    }
  });

  it("refuses a valid oversized individual page without relaxing the transport bound", async () => {
    const record = {
      ...largeOccurrenceSnapshot().history[0]!,
      description: "é".repeat(4200000),
    };
    let oversizedPageObserved = false;
    const pageReply: Responder = (url, init) => {
      if (typeof init.body !== "string")
        throw new Error("Synthetic page request must be JSON text");
      const envelope: unknown = JSON.parse(init.body);
      const { request } = z
        .strictObject({ request: budgetOccurrencePageRequestSchema })
        .parse(envelope);
      const reply = budgetOccurrencePageSchema.parse({
        budgetId: id,
        permission: "view",
        scopeRevision: 7,
        family: request.family,
        afterId: null,
        nextAfterId: null,
        totalCount: request.family === "history" ? 1 : 0,
        items: request.family === "history" ? [record] : [],
      });
      if (request.family === "history") {
        expect(
          new TextEncoder().encode(JSON.stringify(reply)).byteLength,
        ).toBeGreaterThan(8 * 1024 * 1024);
        oversizedPageObserved = true;
      }
      return json(reply)(url, init);
    };
    const state = harness(
      json(ready),
      ...Array.from({ length: 6 }, () => pageReply),
    );
    const session = await state.initialize();
    await expect(
      state.adapter.readBudgetOccurrences(session, { budgetId: id }),
    ).rejects.toEqual(platformError("retry_later"));
    expect(oversizedPageObserved).toBe(true);
    expect(state.fetch).toHaveBeenCalledTimes(7);
  });

  it("assembles a valid history larger than the transport limit from bounded pages", async () => {
    const snapshot = largeOccurrenceSnapshot();
    const requested: BudgetOccurrencePageRequest[] = [];
    let maximumBytes = 0;
    const pageReply: Responder = (url, init) => {
      if (typeof init.body !== "string")
        throw new Error("Synthetic page request must be JSON text");
      const envelope: unknown = JSON.parse(init.body);
      const { request } = z
        .strictObject({ request: budgetOccurrencePageRequestSchema })
        .parse(envelope);
      requested.push(request);
      const collection = snapshot[request.family];
      const remaining = collection.filter(
        (row) => request.afterId === null || row.id > request.afterId,
      );
      const items = remaining.slice(0, 100);
      const reply = {
        budgetId: snapshot.budgetId,
        permission: snapshot.permission,
        scopeRevision: snapshot.scopeRevision,
        family: request.family,
        afterId: request.afterId,
        nextAfterId: remaining.length > items.length ? items.at(-1)!.id : null,
        totalCount: collection.length,
        items,
      };
      maximumBytes = Math.max(
        maximumBytes,
        new TextEncoder().encode(JSON.stringify(reply)).byteLength,
      );
      return json(reply)(url, init);
    };
    const state = harness(
      json(ready),
      ...Array.from({ length: 85 }, () => pageReply),
    );
    const session = await state.initialize();
    await expect(
      state.adapter.readBudgetOccurrences(session, { budgetId: id }),
    ).resolves.toEqual(snapshot);
    expect(requested.filter((row) => row.family === "history")).toHaveLength(
      80,
    );
    expect(requested.filter((row) => row.afterId === null)).toHaveLength(6);
    expect(
      requested
        .filter((row) => row.afterId !== null)
        .every((row) => row.expectedScopeRevision === 7),
    ).toBe(true);
    expect(maximumBytes).toBeLessThan(1024 * 1024);
    expect(
      new TextEncoder().encode(JSON.stringify(snapshot)).byteLength,
    ).toBeGreaterThan(8 * 1024 * 1024);
    expect(state.fetch).toHaveBeenCalledTimes(86);
  });

  it("rejects an oversized outbound envelope before retrieving credentials", async () => {
    const state = harness(json(ready));
    const session = await state.initialize();
    const dispatched = vi.fn();
    await expect(
      state.transport.execute({
        operation: "budget.mutate",
        context: session,
        request: { value: "x".repeat(8 * 1024 * 1024) },
        signal: new AbortController().signal,
        dispatched,
      }),
    ).rejects.toEqual(platformError("invalid_input"));
    expect(dispatched).not.toHaveBeenCalled();
    expect(state.credentials).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch credentials that arrive after cancellation", async () => {
    const state = harness(json(ready));
    const session = await state.initialize();
    const pending = deferred<unknown>();
    state.credentials.mockReturnValueOnce(pending.promise);
    const controller = new AbortController();
    const outcome = expect(
      state.adapter.mutateBudget(session, command, {
        signal: controller.signal,
      }),
    ).rejects.toEqual(platformError("cancelled", id));
    controller.abort();
    await outcome;
    pending.resolve({ userId: id, accessToken });
    await Promise.resolve();
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it("cancels late HTTP bodies and reports dispatched writes as uncertain", async () => {
    const pending = deferred<Response>();
    const entered = deferred<string>();
    const state = harness(json(ready), (url) => {
      entered.resolve(url);
      return pending.promise;
    });
    const session = await state.initialize();
    const outcome = expect(
      state.adapter.mutateBudget(session, command),
    ).rejects.toEqual(platformError("transport_outcome_unknown", id));
    const url = await entered.promise;
    state.scope.clear();
    await outcome;
    const cancelled = vi.fn();
    pending.resolve(responseAt(url, new ReadableStream({ cancel: cancelled })));
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it("interrupts a stalled response reader at the deadline and releases its lock", async () => {
    vi.useFakeTimers();
    const cancelled = vi.fn();
    const stream = new ReadableStream({ cancel: cancelled });
    const state = harness((url) =>
      responseAt(url, stream, {
        headers: { "content-type": "application/json" },
      }),
    );
    const outcome = expect(
      state.adapter.bootstrap(state.connection),
    ).rejects.toEqual(platformError("retry_later"));
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects older bootstrap completion after a newer binding", async () => {
    const pending = deferred<Response>();
    const entered = deferred<string>();
    const state = harness(
      (url) => {
        entered.resolve(url);
        return pending.promise;
      },
      json(ready),
      json(receipt),
    );
    const old = expect(
      state.adapter.bootstrap(state.connection),
    ).rejects.toEqual(platformError("cancelled"));
    const url = await entered.promise;
    const session = await state.initialize();
    pending.resolve(await json(required)(url, {}));
    await old;
    await expect(state.adapter.mutateBudget(session, command)).resolves.toEqual(
      receipt,
    );
  });

  it("does not dispatch a mutation whose bootstrap binding changed while credentials were pending", async () => {
    const state = harness(json(ready), json(required));
    const session = await state.initialize();
    const pending = deferred<unknown>();
    state.credentials.mockReturnValueOnce(pending.promise);
    const old = expect(
      state.adapter.mutateBudget(session, command),
    ).rejects.toEqual(platformError("cancelled", id));
    await expect(state.adapter.bootstrap(state.connection)).resolves.toEqual(
      required,
    );
    pending.resolve({ userId: id, accessToken });
    await old;
    expect(state.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps a superseded dispatched write uncertain after a new bootstrap", async () => {
    const pending = deferred<Response>();
    const entered = deferred<string>();
    const state = harness(
      json(ready),
      (url) => {
        entered.resolve(url);
        return pending.promise;
      },
      json(required),
    );
    const session = await state.initialize();
    const old = expect(
      state.adapter.mutateBudget(session, command),
    ).rejects.toEqual(platformError("transport_outcome_unknown", id));
    const url = await entered.promise;
    await expect(state.adapter.bootstrap(state.connection)).resolves.toEqual(
      required,
    );
    pending.resolve(await json(receipt)(url, {}));
    await old;
  });

  it("rejects superseded responses whose headers arrived before the new bootstrap", async () => {
    for (const mutation of [false, true]) {
      let finish = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          finish = () => {
            controller.enqueue(
              new TextEncoder().encode(
                JSON.stringify(mutation ? receipt : required),
              ),
            );
            controller.close();
          };
        },
      });
      const reply: Responder = (url) =>
        responseAt(url, stream, {
          headers: { "content-type": "application/json" },
        });
      const state = mutation
        ? harness(json(ready), reply, json(ready))
        : harness(reply, json(ready));
      const session = mutation ? await state.initialize() : null;
      const old = expect(
        session
          ? state.adapter.mutateBudget(session, command)
          : state.adapter.bootstrap(state.connection),
      ).rejects.toEqual(
        mutation
          ? platformError("transport_outcome_unknown", id)
          : platformError("cancelled"),
      );
      await vi.waitFor(() => expect(stream.locked).toBe(true));
      await state.initialize();
      finish();
      await old;
      expect(stream.locked).toBe(false);
    }
  });
});

it("reads the authorized budget collection without replacing the bootstrap transport identity", async () => {
  const snapshot = { scopeRevision: 5, budgets: [] };
  const state = harness(json(ready), json(snapshot), json(receipt));
  const session = await state.initialize();
  await expect(state.adapter.listBudgets(session)).resolves.toEqual(snapshot);
  expect(state.fetch.mock.calls[1]?.[0]).toBe(
    origin + "/rest/v1/rpc/fn_budgets_read",
  );
  expect(state.fetch.mock.calls[1]?.[1].body).toBe(
    JSON.stringify({ request: {} }),
  );
  await expect(state.adapter.mutateBudget(session, command)).resolves.toEqual(
    receipt,
  );
  expect(state.fetch).toHaveBeenCalledTimes(3);
});
it("keeps malformed and failed list responses retryable without uncertain-write classification", async () => {
  const state = harness(
    json(ready),
    json({ scopeRevision: -1, budgets: [] }),
    json(null, 502),
  );
  const session = await state.initialize();
  await expect(state.adapter.listBudgets(session)).rejects.toMatchObject({
    code: "retry_later",
  });
  await expect(state.adapter.listBudgets(session)).rejects.toMatchObject({
    code: "retry_later",
  });
});
it("requires a bound session for list reads and cancels old-group reads", async () => {
  const late = deferred<Response>();
  const state = harness(json(ready), () => late.promise);
  const unbound = { ...state.connection, instanceId: id, userId: id };
  await expect(state.adapter.listBudgets(unbound)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(state.fetch).not.toHaveBeenCalled();
  const session = await state.initialize();
  const pending = state.adapter.listBudgets(session);
  const cancelled = expect(pending).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2));
  state.scope.clear();
  await cancelled;
  late.resolve(
    responseAt(
      origin + "/rest/v1/rpc/fn_budgets_read",
      JSON.stringify({ scopeRevision: 1, budgets: [] }),
      { headers: { "content-type": "application/json" } },
    ),
  );
});

describe("same-session prerequisite refresh", () => {
  it("preserves an established binding while independent reads and writes complete", async () => {
    const pending = deferred<Response>();
    const entered = deferred<string>();
    const state = harness(
      json(ready),
      (url, init) => {
        expect(init.body).toBe("{}");
        entered.resolve(url);
        return pending.promise;
      },
      json({ scopeRevision: 0, budgets: [] }),
      json(receipt),
    );
    const session = await state.initialize();
    const refresh = state.adapter.refreshBootstrap(session);
    const url = await entered.promise;
    await expect(state.adapter.listBudgets(session)).resolves.toEqual({
      scopeRevision: 0,
      budgets: [],
    });
    await expect(state.adapter.mutateBudget(session, command)).resolves.toEqual(
      receipt,
    );
    pending.resolve(await json({ ...ready, welcomeComplete: true })(url, {}));
    await expect(refresh).resolves.toMatchObject({ welcomeComplete: true });
  });

  it("cannot establish a session through refresh alone", async () => {
    const state = harness();
    const session = state.scope.bind(state.connection, ready);
    await expect(state.adapter.refreshBootstrap(session)).rejects.toMatchObject(
      { code: "cancelled" },
    );
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("fences in-flight writes and future requests after revoked, malformed or failed refresh", async () => {
    const cases: Array<{
      value: unknown;
      code: string | null;
      status?: number;
    }> = [
      { value: required, code: null },
      { value: {}, code: "retry_later" },
      { value: { ...ready, instanceId: other }, code: "unauthenticated" },
      {
        value: { ...ready, user: { id: other, email: null } },
        code: "unauthenticated",
      },
      { value: { ...ready, mode: "local" }, code: "capability_unavailable" },
      {
        value: { message: "synthetic failure" },
        status: 503,
        code: "retry_later",
      },
    ];
    for (const entry of cases) {
      const pending = deferred<Response>();
      const entered = deferred<string>();
      const state = harness(
        json(ready),
        (url) => {
          entered.resolve(url);
          return pending.promise;
        },
        json(entry.value, entry.status),
      );
      const session = await state.initialize();
      const write = expect(
        state.adapter.mutateBudget(session, command),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
      const url = await entered.promise;
      const refresh = state.adapter.refreshBootstrap(session);
      if (entry.code)
        await expect(refresh).rejects.toMatchObject({ code: entry.code });
      else await expect(refresh).resolves.toEqual(required);
      pending.resolve(await json(receipt)(url, {}));
      await write;
      await expect(state.adapter.listBudgets(session)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(state.fetch).toHaveBeenCalledTimes(3);
    }
  });

  it("does not let a superseded refresh invalidate a newer bootstrap", async () => {
    const pending = deferred<Response>();
    const entered = deferred<string>();
    const state = harness(
      json(ready),
      (url) => {
        entered.resolve(url);
        return pending.promise;
      },
      json(ready),
      json(receipt),
    );
    const session = await state.initialize();
    const old = expect(
      state.adapter.refreshBootstrap(session),
    ).rejects.toMatchObject({ code: "cancelled" });
    const url = await entered.promise;
    await state.initialize();
    pending.resolve(await json(required)(url, {}));
    await old;
    await expect(state.adapter.mutateBudget(session, command)).resolves.toEqual(
      receipt,
    );
  });

  it("invalidates a cancelled refresh and discards its late ready response", async () => {
    const pending = deferred<Response>();
    const entered = deferred<string>();
    const state = harness(json(ready), (url) => {
      entered.resolve(url);
      return pending.promise;
    });
    const session = await state.initialize();
    const abort = new AbortController();
    const refresh = expect(
      state.adapter.refreshBootstrap(session, { signal: abort.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    const url = await entered.promise;
    abort.abort();
    await refresh;
    pending.resolve(await json(ready)(url, {}));
    await expect(state.adapter.listBudgets(session)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(state.fetch).toHaveBeenCalledTimes(2);
  });
});

it("routes one atomic occurrence Save through the authenticated hosted RPC envelope", async () => {
  const { command, receipt } = occurrenceSaveFixture();
  const state = harness(json(ready), json(receipt));
  try {
    const session = await state.initialize();
    await expect(
      state.adapter.mutateOccurrenceSave(session, command),
    ).resolves.toEqual(receipt);
    expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
      origin + "/rest/v1/rpc/fn_session_bootstrap",
      origin + "/rest/v1/rpc/fn_occurrence_save",
    ]);
    expect(state.fetch.mock.calls[1]![1].body).toBe(
      JSON.stringify({ request: command }),
    );
    expect(state.fetch.mock.calls[1]![1]).toMatchObject({
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
    });
    expect(state.fetch.mock.calls[1]![1].signal?.aborted).toBe(true);
  } finally {
    state.scope.clear();
  }
});
