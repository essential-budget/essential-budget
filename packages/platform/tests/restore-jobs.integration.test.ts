import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreCommitRequestSchema } from "@essential-budget/core/restore-jobs";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const restoreCommit = {
  requestId: id(1),
  stageId: id(2),
  preferences: {
    settings: "keep-current",
    notifications: "use-backup",
    expectedSha256: "a".repeat(64),
  },
};
const restoreJob = {
  id: id(3),
  scope: { kind: "personal", id: id(4) },
  kind: "backup.restore",
  state: "queued",
  attempts: 0,
  maxAttempts: 5,
  nextRunAt: "2026-01-02T03:04:05.000Z",
  progressDone: 0,
  progressTotal: 1,
  cancelRequestedAt: null,
  finishedAt: null,
  error: null,
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-01-02T03:04:05.000Z",
  version: 1,
};
const restorePending = {
  requestId: id(1),
  stageId: id(2),
  job: restoreJob,
  publication: null,
};
const restoreCompleted = {
  ...restorePending,
  job: {
    ...restoreJob,
    state: "succeeded",
    attempts: 1,
    progressDone: 1,
    finishedAt: restoreJob.createdAt,
  },
  publication: {
    state: "published",
    requestId: id(1),
    stageId: id(2),
    selectedStages: 2,
    sourceRows: 7,
    budgets: [id(5)],
    images: 0,
    preferences: { settings: "keep-current", notifications: "use-backup" },
    personalRevision: 5,
  },
};

const request = restoreCommitRequestSchema.parse(restoreCommit),
  read = { jobId: restoreJob.id };
const receipt = { requestId: request.requestId, jobId: restoreJob.id };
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
    return call.operation === "restore.commit.mutate"
      ? receipt
      : restorePending;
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
describe("durable restore capability", () => {
  it("resolves only correlated admission responses through the current session", async () => {
    const result = {
      state: "submitted",
      requestId: request.requestId,
      stageId: request.stageId,
      receipt,
    };
    const h = setup(async (call) => {
      call.dispatched();
      return result;
    });
    expect(
      await h.adapter.restoreAdmission.resolve(h.session, request),
    ).toEqual(result);
    expect(h.transport.execute.mock.calls[0]?.[0].operation).toBe(
      "restore.admission.read",
    );
    for (const response of [
      { ...result, requestId: id(90) },
      { ...result, stageId: id(90) },
      { ...result, receipt: { ...receipt, requestId: id(90) } },
      { state: "absent" },
    ]) {
      h.transport.execute.mockResolvedValueOnce(response);
      await expect(
        h.adapter.restoreAdmission.resolve(h.session, request),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    await expect(
      h.adapter.restoreAdmission.resolve(h.session, {
        ...request,
        stageId: "bad",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    h.scope.clear();
    await expect(
      h.adapter.restoreAdmission.resolve(h.session, request),
    ).rejects.toMatchObject({ code: "cancelled" });
    const local = setup(undefined, "local");
    await expect(
      local.adapter.restoreAdmission.resolve(local.session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
  });
  it("returns correlated admission and status while releasing request resources", async () => {
    const h = setup();
    expect(await h.adapter.restoreJobs.commit(h.session, request)).toEqual(
      receipt,
    );
    expect(await h.adapter.restoreJobs.read(h.session, read)).toEqual(
      restorePending,
    );
    h.transport.execute.mockResolvedValue(restoreCompleted);
    expect(await h.adapter.restoreJobs.read(h.session, read)).toEqual(
      restoreCompleted,
    );
    expect(
      h.transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual([
      "restore.commit.mutate",
      "restore.result.read",
      "restore.result.read",
    ]);
    expect(
      h.transport.execute.mock.calls.every(([call]) => call.signal.aborted),
    ).toBe(true);
  });
  it("rejects invalid inputs and unavailable local execution without dispatch", async () => {
    const h = setup();
    await expect(
      h.adapter.restoreJobs.commit(h.session, { ...request, stageId: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.adapter.restoreJobs.read(h.session, { jobId: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    await expect(
      local.adapter.restoreJobs.commit(local.session, request),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    await expect(
      local.adapter.restoreJobs.read(local.session, read),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.transport.execute).not.toHaveBeenCalled();
  });
  it("keeps unrelated admission uncertain and unrelated status retryable", async () => {
    const h = setup();
    for (const value of [{}, { ...receipt, requestId: id(7) }]) {
      h.transport.execute.mockResolvedValue(value);
      await expect(
        h.adapter.restoreJobs.commit(h.session, request),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    }
    for (const value of [
      {},
      { ...restorePending, job: { ...restoreJob, id: id(7) } },
      {
        ...restorePending,
        job: { ...restoreJob, scope: { kind: "personal", id: id(7) } },
      },
    ]) {
      h.transport.execute.mockResolvedValue(value);
      await expect(
        h.adapter.restoreJobs.read(h.session, read),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
  });
  it("retries the exact uncertain request after timeout without leaking slots", async () => {
    vi.useFakeTimers();
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const checked = expect(
      h.adapter.restoreJobs.commit(h.session, request),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    h.transport.execute.mockResolvedValue(receipt);
    expect(await h.adapter.restoreJobs.commit(h.session, request)).toEqual(
      receipt,
    );
    expect(
      h.transport.execute.mock.calls.map(([call]) => call.request),
    ).toEqual([request, request]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("invalidates reads and uncertain submissions when the session changes", async () => {
    for (const mutation of [false, true]) {
      const h = setup(async (call) => {
        call.dispatched();
        return new Promise(() => {});
      });
      const pending = mutation
        ? h.adapter.restoreJobs.commit(h.session, request)
        : h.adapter.restoreJobs.read(h.session, read);
      const checked = expect(pending).rejects.toMatchObject({
        code: mutation ? "transport_outcome_unknown" : "cancelled",
      });
      h.scope.clear();
      await checked;
      expect(h.transport.execute.mock.calls[0]![0].signal.aborted).toBe(true);
      await expect(
        h.adapter.restoreJobs.read(h.session, read),
      ).rejects.toMatchObject({ code: "cancelled" });
    }
  });
  it("uses named authenticated RPCs with the shared hosted transport", async () => {
    const scope = createAdapterScope(),
      connection = scope.select({ connectionId: id(6), mode: "hosted" });
    const projectReference = "abcdefghijklmnopqrst",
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
              : url.endsWith("fn_restore_commit")
                ? receipt
                : restorePending,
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
    expect(await adapter.restoreJobs.commit(session, request)).toEqual(receipt);
    expect(await adapter.restoreJobs.read(session, read)).toEqual(
      restorePending,
    );
    expect(
      fetch.mock.calls
        .slice(1)
        .map(([url, init]) => [url, JSON.parse(String(init.body))]),
    ).toEqual([
      [`${origin}/rest/v1/rpc/fn_restore_commit`, { request }],
      [`${origin}/rest/v1/rpc/fn_restore_result`, { request: read }],
    ]);
  });
});
