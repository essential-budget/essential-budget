import { afterEach, describe, expect, it, vi } from "vitest";
import {
  personalExportRequestSchema,
  personalExportContextSchema,
} from "@essential-budget/core/personal-export";
import { personalPortableKinds } from "@essential-budget/core/portable-manifest";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const request = personalExportRequestSchema.parse({
  operation: "begin",
  requestId: id(1),
  devicePreferences: { language: "es", formatLocale: "es-ES", theme: "dark" },
});
const receipt = { operation: "begin", requestId: id(1), exportId: id(2) };
const captured = personalExportContextSchema.parse({
  exportId: id(2),
  sourceId: id(4),
  scope: "personal-assets",
  capturedAt: "2026-01-02T03:04:05.000Z",
  expiresAt: "2026-01-02T04:04:05.000Z",
  rowCount: 1,
  byteCount: 2,
  imageCount: 0,
  contents: Object.fromEntries(
    personalPortableKinds.map((kind) => [
      kind,
      kind === "user-settings" ? 1 : 0,
    ]),
  ),
});
const read = personalExportRequestSchema.parse({
  operation: "context",
  exportId: id(2),
});
const ready = {
  state: "ready",
  mode: "hosted",
  instanceId: id(6),
  user: { id: id(4), email: null },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
function setup(
  execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    return call.operation === "personal.export.mutate"
      ? receipt
      : { ...captured, operation: "context" };
  },
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(6), mode }),
    session = scope.bind(connection, { ...ready, mode }),
    transport = { execute: vi.fn(execute) };
  return {
    scope,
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
describe("personal export capability", () => {
  it("routes capture, context, fragments, renewal and disposal and releases every request", async () => {
    const h = setup();
    expect(await h.adapter.personalExports.execute(h.session, request)).toEqual(
      receipt,
    );
    expect(await h.adapter.personalExports.execute(h.session, read)).toEqual({
      ...captured,
      operation: "context",
    });
    for (const [operation, reply] of [
      ["renew", { ...captured, operation: "renew" }],
      [
        "discard",
        { operation: "discard", exportId: id(2), state: "absent", removed: 2 },
      ],
    ]) {
      h.transport.execute.mockResolvedValue(reply);
      expect(
        await h.adapter.personalExports.execute(
          h.session,
          personalExportRequestSchema.parse({ operation, exportId: id(2) }),
        ),
      ).toEqual(reply);
    }
    const fragment = {
      operation: "read",
      exportId: id(2),
      entity: "user-settings",
      offset: 0,
      rows: 1,
      byteCount: 2,
      bytes: "YQo=",
      sha256: "a".repeat(64),
      next: null,
    };
    h.transport.execute.mockResolvedValue(fragment);
    expect(
      await h.adapter.personalExports.execute(h.session, {
        operation: "read",
        exportId: id(2),
        cursor: { row: 1, byte: 0 },
        limitBytes: 137,
      }),
    ).toEqual(fragment);
    expect(
      h.transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual([
      "personal.export.mutate",
      "personal.export.read",
      "personal.export.mutate",
      "personal.export.mutate",
      "personal.export.read",
    ]);
    expect(
      h.transport.execute.mock.calls.every(([call]) => call.signal.aborted),
    ).toBe(true);
  });
  it("rejects malformed input and unavailable local execution before dispatch", async () => {
    const h = setup();
    await expect(
      h.adapter.personalExports.execute(h.session, {
        operation: "context",
        exportId: "bad",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    for (const input of [request, read])
      await expect(
        local.adapter.personalExports.execute(local.session, input),
      ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.transport.execute).not.toHaveBeenCalled();
  });
  it("keeps unrelated capture replies uncertain and foreign reads retryable", async () => {
    const h = setup();
    for (const value of [{}, { ...receipt, requestId: id(7) }]) {
      h.transport.execute.mockResolvedValue(value);
      await expect(
        h.adapter.personalExports.execute(h.session, request),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id(1),
      });
    }
    for (const value of [
      {},
      { ...captured, operation: "context", exportId: id(7) },
      { ...captured, operation: "context", sourceId: id(7) },
    ]) {
      h.transport.execute.mockResolvedValue(value);
      await expect(
        h.adapter.personalExports.execute(h.session, read),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
  });
  it("retries an exact timed-out capture without leaking data slots or timers", async () => {
    vi.useFakeTimers();
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const checked = expect(
      h.adapter.personalExports.execute(h.session, request),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id(1),
    });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    h.transport.execute.mockResolvedValue(receipt);
    expect(await h.adapter.personalExports.execute(h.session, request)).toEqual(
      receipt,
    );
    expect(
      h.transport.execute.mock.calls.map(([call]) => call.request),
    ).toEqual([request, request]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("invalidates in-flight reads and uncertain writes on sign-out", async () => {
    for (const input of [request, read]) {
      const h = setup(async (call) => {
        call.dispatched();
        return new Promise(() => {});
      });
      const checked = expect(
        h.adapter.personalExports.execute(h.session, input),
      ).rejects.toMatchObject({
        code:
          input.operation === "begin"
            ? "transport_outcome_unknown"
            : "cancelled",
      });
      h.scope.clear();
      await checked;
      expect(h.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
      await expect(
        h.adapter.personalExports.execute(h.session, read),
      ).rejects.toMatchObject({ code: "cancelled" });
    }
  });
  it("uses current user credentials and the named authenticated RPC without caching", async () => {
    const scope = createAdapterScope(),
      connection = scope.select({ connectionId: id(6), mode: "hosted" }),
      projectReference = "abcdefghijklmnopqrst",
      origin = `https://${projectReference}.supabase.co`,
      token = `${Buffer.from(JSON.stringify({ alg: "ES256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ role: "authenticated", sub: id(4), session_id: id(4), aud: "authenticated", iss: `${origin}/auth/v1` })).toString("base64url")}.signature`;
    const fetch = vi.fn(
      async (url: string, init: RequestInit & { cache: "no-store" }) => {
        expect(init.headers).toMatchObject({
          Authorization: `Bearer ${token}`,
        });
        expect(init.redirect).toBe("error");
        expect(init.cache).toBe("no-store");
        const response = new Response(
          JSON.stringify(
            url.endsWith("fn_session_bootstrap")
              ? ready
              : JSON.parse(String(init.body)).request.operation === "begin"
                ? receipt
                : { ...captured, operation: "context" },
          ),
          { headers: { "content-type": "application/json" } },
        );
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    );
    const transport = createHostedDataTransport(
      {
        projectReference,
        userId: id(4),
        publishableKey: "sb_publishable_" + "p".repeat(32),
      },
      {
        fetch,
        credentials: async () => ({ accessToken: token, userId: id(4) }),
      },
    );
    const adapter = createDataAdapter({ connection, scope, transport }),
      session = scope.bind(connection, await adapter.bootstrap(connection));
    expect(await adapter.personalExports.execute(session, request)).toEqual(
      receipt,
    );
    expect(await adapter.personalExports.execute(session, read)).toEqual({
      ...captured,
      operation: "context",
    });
    expect(
      fetch.mock.calls
        .slice(1)
        .map(([url, init]) => [url, JSON.parse(String(init.body))]),
    ).toEqual([
      [`${origin}/rest/v1/rpc/fn_personal_export`, { request }],
      [`${origin}/rest/v1/rpc/fn_personal_export`, { request: read }],
    ]);
  });
});
