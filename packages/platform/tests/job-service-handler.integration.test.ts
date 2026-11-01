import { describe, expect, it, vi } from "vitest";
import {
  createJobDispatchHandler,
  unavailableJobHandler,
} from "../src/server/job-service-handler.js";
import { deliveryFixture } from "./delivery-fixture.js";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10,
};
const backupIdle = {
  state: "housekeeping",
  expired: { state: "downloads-expired", releasedCount: 0 },
  purge: { state: "idle" },
  retirement: { state: "idle" },
  discard: { state: "idle" },
};
const backupSummary = {
  state: "complete",
  expiredDownloads: 0,
  purgedRows: 0,
  retiredEntries: 0,
  discardedEntries: 0,
  closedGenerations: 0,
  objects: "cleanup-idle",
};
function housekeepingReply(url: string): unknown {
  if (url.endsWith("fn_backup_housekeeping")) return backupIdle;
  if (url.endsWith("fn_backup_object_cleanup"))
    return { state: "cleanup-idle" };
  return undefined;
}
const id = "00000000-0000-4000-8000-000000000001";
const claimed = {
  state: "claimed",
  kind: "search.reindex",
  jobId: id,
  claimToken: id,
  claimFence: 1,
  leaseExpiresAt: "2026-10-31T00:00:30.000Z",
};
function request(
  body: unknown = {},
  headers: Record<string, string> = { apikey: config.secretKey },
) {
  return new Request("https://example.invalid/functions/v1/job-dispatch", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
function effects(...values: unknown[]) {
  const fetch = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(async (url) => {
      const housekeeping = housekeepingReply(url);
      if (housekeeping !== undefined) {
        const response = Response.json(housekeeping);
        Object.defineProperty(response, "url", { value: url });
        return response;
      }

      if (url.endsWith("fn_changes_prune")) {
        const response = Response.json({ revisions: 0, changes: 0 });
        Object.defineProperty(response, "url", { value: url });
        return response;
      }
      if (url.endsWith("fn_change_delivery_claim")) {
        const response = Response.json({ state: "idle" });
        Object.defineProperty(response, "url", { value: url });
        return response;
      }
      if (!values.length) throw new Error("No synthetic response");
      const response = Response.json(values.shift());
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
  return { fetch, now: () => 0 };
}
describe("private authenticated job dispatcher endpoint", () => {
  it("returns only bounded counts and disposition with no CORS or cached result", async () => {
    const io = effects(claimed, { state: "complete", processed: 2, done: 2 });
    const result = await createJobDispatchHandler(config, io)(request());
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      protocolVersion: 3,
      backupMaintenance: backupSummary,
      job: { state: "complete", batches: 1, processed: 2 },
      delivery: { state: "idle", batches: 0, accepted: 0 },
      maintenance: { state: "complete", revisions: 0, changes: 0 },
    });
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(result.headers.has("access-control-allow-origin")).toBe(false);
    expect(io.fetch).toHaveBeenCalledTimes(6);
  });
  it("authenticates the scheduler's public key and protected Basic credential", async () => {
    const io = effects({ state: "idle" });
    const response = await createJobDispatchHandler(
      config,
      io,
    )(
      request(
        {},
        {
          apikey: config.publishableKey,
          authorization: "Basic " + btoa("eb-job-dispatch:" + config.secretKey),
        },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      protocolVersion: 3,
      backupMaintenance: backupSummary,
      job: { state: "idle", batches: 0, processed: 0 },
      delivery: { state: "idle", batches: 0, accepted: 0 },
      maintenance: { state: "complete", revisions: 0, changes: 0 },
    });
    expect(io.fetch).toHaveBeenCalledTimes(5);
  });
  it("rejects browser/user/forged credentials before dispatching", async () => {
    const io = effects();
    const handler = createJobDispatchHandler(config, io);
    for (const headers of [
      {},
      { apikey: config.publishableKey },
      { authorization: "Bearer user.token.signature" },
      { authorization: `Bearer ${config.secretKey}` },
      { apikey: config.secretKey.slice(0, -1) + "x" },
    ]) {
      const response = await handler(request({}, headers));
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthenticated" });
    }
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("refuses every non-POST method and releases its unused body", async () => {
    const io = effects();
    const handler = createJobDispatchHandler(config, io);
    for (const method of ["OPTIONS", "PUT"]) {
      const cancel = vi.fn();
      const input = new Request("https://example.invalid/", {
        method,
        body: new ReadableStream<Uint8Array>({ cancel }),
        duplex: "half",
      });
      const response = await handler(input);
      expect(response.status).toBe(405);
      expect(cancel).toHaveBeenCalledTimes(1);
    }
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("requires an empty bounded JSON request", async () => {
    const io = effects();
    const handler = createJobDispatchHandler(config, io);
    for (const input of [
      request({ jobId: id }),
      request([]),
      request(null),
      request({ padding: "x".repeat(2049) }),
      request({}, { apikey: config.secretKey, "content-type": "text/html" }),
      new Request("https://example.invalid/", {
        method: "POST",
        headers: {
          apikey: config.secretKey,
          "content-type": "application/json",
        },
        body: "invalid JSON",
      }),
    ]) {
      const response = await handler(input);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_input" });
    }
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("bounds stalled authenticated request bodies without invoking SQL", async () => {
    const cancel = vi.fn();
    const io = effects();
    const input = new Request("https://example.invalid/", {
      method: "POST",
      headers: { apikey: config.secretKey, "content-type": "application/json" },
      body: new ReadableStream<Uint8Array>({ cancel }),
      duplex: "half",
    });
    const result = await createJobDispatchHandler(config, io)(input);
    expect(result.status).toBe(503);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("reports an unknown page outcome without repeating it or publishing private details", async () => {
    const io = effects(claimed, {
      state: "failed",
      diagnostic: config.secretKey,
    });
    const result = await createJobDispatchHandler(config, io)(request());
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({
      protocolVersion: 3,
      backupMaintenance: backupSummary,
      job: { state: "interrupted", batches: 0, processed: 0 },
      delivery: { state: "idle", batches: 0, accepted: 0 },
      maintenance: { state: "complete", revisions: 0, changes: 0 },
    });
    expect(io.fetch).toHaveBeenCalledTimes(6);
  });
  it("aborts an active request and cleans up its deadline", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const input = new Request("https://example.invalid/", {
        method: "POST",
        headers: {
          apikey: config.secretKey,
          "content-type": "application/json",
        },
        body: "{}",
        signal: controller.signal,
      });
      let started: () => void = () => {};
      const reached = new Promise<void>((resolve) => {
        started = resolve;
      });
      const fetch = vi.fn(() => {
        started();
        return new Promise<Response>(() => {});
      });
      const pending = createJobDispatchHandler(config, { fetch, now: () => 0 })(
        input,
      );
      await reached;
      controller.abort();
      const response = await pending;
      expect(response.status).toBe(503);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("includes request intake in the yield reservation", async () => {
    vi.useFakeTimers();
    try {
      const input = new Request("https://example.invalid/", {
        method: "POST",
        headers: {
          apikey: config.secretKey,
          "content-type": "application/json",
        },
        duplex: "half",
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              controller.enqueue(new TextEncoder().encode("{}"));
              controller.close();
            }, 9000);
          },
        }),
      });
      const fetch = vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            const value =
              housekeepingReply(url) ??
              (url.endsWith("fn_changes_prune")
                ? { revisions: 0, changes: 0 }
                : url.endsWith("fn_job_claim")
                  ? claimed
                  : url.endsWith("fn_change_delivery_claim")
                    ? { state: "idle" }
                    : url.endsWith("fn_job_yield")
                      ? { state: "yielded" }
                      : { state: "progress", processed: 200, done: 200 });
            setTimeout(() => {
              const response = Response.json(value);
              Object.defineProperty(response, "url", { value: url });
              resolve(response);
            }, 9000);
          }),
      );
      const pending = createJobDispatchHandler(
        { ...config, timeoutMs: 10000 },
        { fetch, now: () => Date.now() },
      )(input);
      await vi.advanceTimersByTimeAsync(65000);
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        protocolVersion: 3,
        backupMaintenance: backupSummary,
        job: { state: "yielded", batches: 3, processed: 600 },
        delivery: { state: "idle", batches: 0, accepted: 0 },
        maintenance: { state: "complete", revisions: 0, changes: 0 },
      });
      expect(fetch.mock.calls.at(-1)?.[0]).toMatch(/fn_job_yield$/);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("enforces an absolute invocation deadline even if the injected clock stops", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            const value =
              housekeepingReply(url) ??
              (url.endsWith("fn_changes_prune")
                ? { revisions: 0, changes: 0 }
                : url.endsWith("fn_change_delivery_claim")
                  ? { state: "idle" }
                  : url.endsWith("fn_job_claim")
                    ? claimed
                    : { state: "progress", processed: 200, done: 200 });
            setTimeout(() => {
              const response = Response.json(value);
              Object.defineProperty(response, "url", { value: url });
              resolve(response);
            }, 9000);
          }),
      );
      const pending = createJobDispatchHandler(
        { ...config, timeoutMs: 10000 },
        { fetch, now: () => 0 },
      )(request());
      await vi.advanceTimersByTimeAsync(60000);
      const response = await pending;
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        protocolVersion: 3,
        backupMaintenance: backupSummary,
        job: { state: "interrupted", batches: 5, processed: 1000 },
        delivery: { state: "idle", batches: 0, accepted: 0 },
        maintenance: { state: "complete", revisions: 0, changes: 0 },
      });
      const dispatched = fetch.mock.calls.length;
      await vi.advanceTimersByTimeAsync(10000);
      expect(fetch).toHaveBeenCalledTimes(dispatched);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("fails closed when runtime configuration is unavailable and releases the input", async () => {
    const cancel = vi.fn();
    const input = new Request("https://example.invalid/", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({ cancel }),
      duplex: "half",
    });
    const response = await unavailableJobHandler(input);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "capability_unavailable" });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("runs jobs and delivery independently with at most two concurrent requests", async () => {
    vi.useFakeTimers();
    try {
      let active = 0;
      let maximum = 0;
      let deliveryClaims = 0;
      const fetch = vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            active++;
            maximum = Math.max(maximum, active);
            const broadcast = url.endsWith("/api/broadcast");
            const value =
              housekeepingReply(url) ??
              (url.endsWith("fn_changes_prune")
                ? { revisions: 0, changes: 0 }
                : url.endsWith("fn_job_claim")
                  ? claimed
                  : url.endsWith("fn_job_run")
                    ? { state: "complete", processed: 2, done: 2 }
                    : url.endsWith("fn_change_delivery_claim")
                      ? deliveryClaims++ === 0
                        ? deliveryFixture()
                        : { state: "idle" }
                      : { accepted: 1, retrying: 0, leaseLost: 0 });
            setTimeout(() => {
              active--;
              const response = broadcast
                ? new Response(null, { status: 202 })
                : Response.json(value);
              Object.defineProperty(response, "url", { value: url });
              resolve(response);
            }, 1);
          }),
      );
      const pending = createJobDispatchHandler(config, {
        fetch,
        now: () => Date.now(),
      })(request());
      await vi.advanceTimersByTimeAsync(100);
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        protocolVersion: 3,
        backupMaintenance: backupSummary,
        job: { state: "complete", batches: 1, processed: 2 },
        delivery: { state: "idle", batches: 1, accepted: 1 },
        maintenance: { state: "complete", revisions: 0, changes: 0 },
      });
      expect(maximum).toBe(2);
      expect(active).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps job execution successful while a Realtime outage requests a durable delivery retry", async () => {
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementation(async (url) => {
        const value =
          housekeepingReply(url) ??
          (url.endsWith("fn_changes_prune")
            ? { revisions: 0, changes: 0 }
            : url.endsWith("fn_job_claim")
              ? claimed
              : url.endsWith("fn_job_run")
                ? { state: "complete", processed: 2, done: 2 }
                : url.endsWith("fn_change_delivery_claim")
                  ? deliveryFixture()
                  : { accepted: 0, retrying: 1, leaseLost: 0 });
        const response = url.endsWith("/api/broadcast")
          ? new Response(null, { status: 503 })
          : Response.json(value);
        Object.defineProperty(response, "url", { value: url });
        return response;
      });
    const response = await createJobDispatchHandler(config, {
      fetch,
      now: () => 0,
    })(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      protocolVersion: 3,
      backupMaintenance: backupSummary,
      job: { state: "complete", batches: 1, processed: 2 },
      delivery: { state: "retrying", batches: 1, accepted: 0 },
      maintenance: { state: "complete", revisions: 0, changes: 0 },
    });
    const finish = fetch.mock.calls.find(([url]) =>
      url.endsWith("fn_change_delivery_finish"),
    );
    expect(JSON.parse(String(finish?.[1].body))).toMatchObject({
      request: { outcome: "retry" },
    });
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith("fn_job_run")),
    ).toHaveLength(1);
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith("/api/broadcast")),
    ).toHaveLength(1);
  });
  it("does not replay an unknown cleanup or fail healthy jobs because of it", async () => {
    const fetch = vi.fn(async (url: string) => {
      const response = url.endsWith("fn_changes_prune")
        ? new Response("Synthetic private maintenance diagnostic", {
            status: 503,
          })
        : Response.json(housekeepingReply(url) ?? { state: "idle" });
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    const response = await createJobDispatchHandler(config, {
      fetch,
      now: () => 0,
    })(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      protocolVersion: 3,
      backupMaintenance: backupSummary,
      job: { state: "idle", batches: 0, processed: 0 },
      delivery: { state: "idle", batches: 0, accepted: 0 },
      maintenance: { state: "interrupted", revisions: 0, changes: 0 },
    });
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith("fn_changes_prune")),
    ).toHaveLength(1);
  });
  it("keeps healthy jobs successful when automatic backup cleanup loses its response", async () => {
    const io = effects(claimed, { state: "complete", processed: 2, done: 2 });
    const ordinary = io.fetch.getMockImplementation()!;
    io.fetch.mockImplementation(async (url, init) => {
      if (url.endsWith("fn_backup_housekeeping"))
        throw new Error("Synthetic private housekeeping diagnostic");
      return ordinary(url, init);
    });
    const response = await createJobDispatchHandler(config, io)(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      protocolVersion: 3,
      job: { state: "complete", batches: 1, processed: 2 },
      delivery: { state: "idle", batches: 0, accepted: 0 },
      maintenance: { state: "complete", revisions: 0, changes: 0 },
      backupMaintenance: {
        ...backupSummary,
        state: "interrupted",
        objects: "skipped",
      },
    });
    expect(
      io.fetch.mock.calls.filter(([url]) =>
        url.endsWith("fn_backup_housekeeping"),
      ),
    ).toHaveLength(1);
    expect(
      io.fetch.mock.calls.filter(([url]) =>
        url.endsWith("fn_backup_object_cleanup"),
      ),
    ).toHaveLength(0);
  });
});
