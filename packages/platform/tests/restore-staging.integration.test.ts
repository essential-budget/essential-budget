import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreStageRequestSchema } from "@essential-budget/core/restore-staging";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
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
const request = restoreStageRequestSchema.parse({
  operation: "project",
  stageId: id,
  offset: 0,
});
const reply = {
  operation: "project",
  stageId: id,
  offset: 0,
  nextOffset: 2,
  processed: 2,
  rows: 2,
  state: "projected",
};
function setup(
  execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    return reply;
  },
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id, mode }),
    session = scope.bind(connection, { ...ready, mode }),
    transport = { execute: vi.fn(execute) };
  return {
    scope,
    connection,
    session,
    transport,
    adapter: createDataAdapter({
      connection,
      scope,
      transport,
      timeoutMs: 100,
    }),
  };
}
afterEach(() => vi.useRealTimers());
describe("scoped restore staging capability", () => {
  it("returns only correlated committed progress and releases request resources", async () => {
    const h = setup();
    expect(await h.adapter.restoreStaging.stage(h.session, request)).toEqual(
      reply,
    );
    const call = h.transport.execute.mock.calls[0]![0];
    expect(call.operation).toBe("restore.stage.mutate");
    expect(call.request).toEqual(request);
    expect(call.signal.aborted).toBe(true);
  });
  it("refuses invalid input, unavailable local execution and stale sessions before dispatch", async () => {
    const h = setup();
    const forged = { ...request, actorId: other };
    await expect(
      h.adapter.restoreStaging.stage(h.session, forged),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    await expect(
      local.adapter.restoreStaging.stage(local.session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.transport.execute).not.toHaveBeenCalled();
    h.scope.clear();
    await expect(
      h.adapter.restoreStaging.stage(h.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.transport.execute).not.toHaveBeenCalled();
  });
  it("keeps malformed or unrelated replies uncertain so callers retry exact work", async () => {
    const h = setup();
    for (const result of [
      {},
      { ...reply, stageId: other },
      { ...reply, nextOffset: 1 },
    ]) {
      h.transport.execute.mockResolvedValue(result);
      await expect(
        h.adapter.restoreStaging.stage(h.session, request),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    }
    h.transport.execute.mockResolvedValue(reply);
    expect(await h.adapter.restoreStaging.stage(h.session, request)).toEqual(
      reply,
    );
  });
  it("times out without losing original retry input or leaking admission slots", async () => {
    vi.useFakeTimers();
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const pending = h.adapter.restoreStaging.stage(h.session, request);
    const checked = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    h.transport.execute.mockResolvedValue(reply);
    expect(await h.adapter.restoreStaging.stage(h.session, request)).toEqual(
      reply,
    );
    expect(
      h.transport.execute.mock.calls.map(([call]) => call.request),
    ).toEqual([request, request]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("invalidates a reply after sign-out and aborts an already dispatched request", async () => {
    let finish: (value: unknown) => void = () => {};
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const pending = h.adapter.restoreStaging.stage(h.session, request);
    const checked = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    h.scope.clear();
    await checked;
    finish(reply);
    expect(h.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
  });
  it("uses the authenticated RPC with the shared hosted transport after bootstrap", async () => {
    const scope = createAdapterScope(),
      connection = scope.select({ connectionId: id, mode: "hosted" });
    const projectReference = "a".repeat(20),
      origin = `https://${projectReference}.supabase.co`;
    const token = `${Buffer.from(JSON.stringify({ alg: "ES256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ role: "authenticated", sub: id, session_id: id, aud: "authenticated", iss: `${origin}/auth/v1` })).toString("base64url")}.signature`;
    const fetch = vi.fn(
      async (url: string, init: RequestInit & { cache: "no-store" }) => {
        const response = new Response(
          JSON.stringify(url.endsWith("fn_session_bootstrap") ? ready : reply),
          { headers: { "content-type": "application/json" } },
        );
        Object.defineProperty(response, "url", { value: url });
        expect(init.headers).toMatchObject({
          Authorization: `Bearer ${token}`,
        });
        expect(init.redirect).toBe("error");
        expect(init.cache).toBe("no-store");
        return response;
      },
    );
    const transport = createHostedDataTransport(
      {
        projectReference,
        userId: id,
        publishableKey: "sb_publishable_" + "p".repeat(32),
      },
      { fetch, credentials: async () => ({ accessToken: token, userId: id }) },
    );
    const adapter = createDataAdapter({ connection, scope, transport });
    const bootstrap = await adapter.bootstrap(connection),
      session = scope.bind(connection, bootstrap);
    expect(await adapter.restoreStaging.stage(session, request)).toEqual(reply);
    expect(fetch.mock.calls[1]![0]).toBe(
      `${origin}/rest/v1/rpc/fn_restore_stage`,
    );
    expect(JSON.parse(String(fetch.mock.calls[1]![1].body))).toEqual({
      request,
    });
  });
});
