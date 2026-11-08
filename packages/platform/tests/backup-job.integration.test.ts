import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createHostedBackupJob } from "../src/server/hosted-backup-job.js";
import { capacityMetrics, capacityNow } from "./hosted-capacity-fixture.js";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const jobId = "00000000-0000-4000-8000-000000000001";
const request = {
  operation: "next",
  jobId,
  claimToken: "00000000-0000-4000-8000-000000000002",
  claimFence: 1,
};
const receipt = {
  state: "backup-work",
  jobId,
  generationId: "00000000-0000-4000-8000-000000000003",
  phase: "data",
  progressDone: 1,
};
function response(url: string, value: unknown, status = 200) {
  const result = new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
  Object.defineProperty(result, "url", { value: url });
  return result;
}
function harness(reply: unknown = receipt) {
  const controller = new AbortController();
  const fetch = vi.fn(async (url: string, input: RequestInit) => {
    expect(input.method).toBe("POST");
    return response(url, reply);
  });
  return {
    controller,
    fetch,
    step: createHostedBackupJob(
      config,
      { fetch, now: () => 0, wallNow: () => capacityNow },
      controller.signal,
    ),
  };
}
describe("backup job service transport", () => {
  const needsCapacity = { state: "backup-capacity", jobId };
  const observation = {
    availableBytes: 805306368,
    totalBytes: 1073741824,
    sampledAt: capacityNow,
  };
  const operation = (input: RequestInit) =>
    z
      .object({ request: z.object({ operation: z.string() }) })
      .parse(JSON.parse(String(input.body))).request.operation;
  const metrics = (url: string, body = capacityMetrics, status = 200) => {
    const result = new Response(body, {
      status,
      headers: { "content-type": "text/plain" },
    });
    Object.defineProperty(result, "url", { value: url });
    return result;
  };
  it("observes real provider-shaped capacity before one fenced capture admission", async () => {
    const h = harness();
    const posts: unknown[] = [];
    h.fetch.mockImplementation(async (url, input) => {
      if (input.method === "GET") {
        expect(url.endsWith("/customer/v1/privileged/metrics")).toBe(true);
        expect(new Headers(input.headers).get("authorization")).toBe(
          "Basic " + btoa("username:" + config.secretKey),
        );
        return metrics(url);
      }
      posts.push(JSON.parse(String(input.body)) as unknown);
      return response(
        url,
        operation(input) === "next" ? needsCapacity : receipt,
      );
    });
    await expect(h.step(request)).resolves.toEqual(receipt);
    expect(posts).toEqual([
      { request },
      { request: { ...request, operation: "start", capacity: observation } },
    ]);
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });
  it("settles an unavailable check with a safe visible reason and never starts capture", async () => {
    for (const bad of ["http", "malformed", "stale"]) {
      const h = harness();
      const posts: unknown[] = [];
      h.fetch.mockImplementation(async (url, input) => {
        if (input.method === "GET")
          return metrics(
            url,
            bad === "malformed"
              ? "private provider details\n"
              : bad === "stale"
                ? capacityMetrics.replace(String(capacityNow / 1000), "1")
                : capacityMetrics,
            bad === "http" ? 503 : 200,
          );
        posts.push(JSON.parse(String(input.body)) as unknown);
        return response(
          url,
          operation(input) === "next"
            ? needsCapacity
            : { state: "failed", jobId },
        );
      });
      await expect(h.step(request)).resolves.toEqual({
        state: "failed",
        jobId,
      });
      expect(posts).toEqual([
        { request },
        {
          request: {
            ...request,
            operation: "fail",
            errorCode: "backup_capacity_unavailable",
          },
        },
      ]);
    }
  });
  it("reconciles a lost capture reply without observing or admitting another snapshot", async () => {
    const h = harness();
    let admitted = false,
      reads = 0,
      starts = 0;
    h.fetch.mockImplementation(async (url, input) => {
      if (input.method === "GET") {
        reads++;
        return metrics(url);
      }
      if (operation(input) === "next")
        return response(url, admitted ? receipt : needsCapacity);
      starts++;
      admitted = true;
      throw new Error("synthetic committed reply loss");
    });
    await expect(h.step(request)).rejects.toThrow("transport_outcome_unknown");
    await expect(h.step(request)).resolves.toEqual(receipt);
    expect({ reads, starts }).toEqual({ reads: 1, starts: 1 });
  });
  it("captures the original validated claim before asynchronous replies can mutate its caller", async () => {
    const h = harness();
    const changed = { ...request };
    const posts: unknown[] = [];
    h.fetch.mockImplementation(async (url, input) => {
      if (input.method === "GET") return metrics(url);
      posts.push(JSON.parse(String(input.body)) as unknown);
      if (operation(input) === "next") {
        changed.jobId = receipt.generationId;
        changed.claimToken = receipt.generationId;
        return response(url, needsCapacity);
      }
      return response(url, receipt);
    });
    await expect(h.step(changed)).resolves.toEqual(receipt);
    expect(posts).toEqual([
      { request },
      { request: { ...request, operation: "start", capacity: observation } },
    ]);
  });
  it("does not admit or fail a job after cancellation during capacity reading", async () => {
    const h = harness();
    const posts: unknown[] = [];
    h.fetch.mockImplementation(async (url, input) => {
      if (input.method === "GET") {
        h.controller.abort();
        return metrics(url);
      }
      posts.push(JSON.parse(String(input.body)) as unknown);
      return response(url, needsCapacity);
    });
    await expect(h.step(request)).rejects.toThrow("transport_outcome_unknown");
    expect(posts).toEqual([{ request }]);
  });
  it("preserves a committed completion when a capacity-failure settlement reconciles publication", async () => {
    const h = harness();
    const complete = {
      state: "complete",
      jobId,
      generationId: receipt.generationId,
      progressDone: 3,
    };
    h.fetch.mockImplementation(async (url, input) => {
      if (input.method === "GET")
        throw new Error("synthetic unavailable provider");
      return response(
        url,
        operation(input) === "next" ? needsCapacity : complete,
      );
    });
    await expect(h.step(request)).resolves.toEqual(complete);
  });
  it("sends only fixed fenced authority and returns correlated committed progress", async () => {
    const h = harness();
    expect(await h.step(request)).toEqual(receipt);
    const [url, input] = h.fetch.mock.calls[0]!;
    expect(url).toBe(
      `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_backup_job`,
    );
    expect(input.method).toBe("POST");
    expect(input.redirect).toBe("error");
    expect(JSON.parse(String(input.body))).toEqual({ request });
    expect(new Headers(input.headers).get("apikey")).toBe(config.secretKey);
    expect(new Headers(input.headers).has("authorization")).toBe(false);
    expect(
      await harness({ state: "failed", jobId }).step({
        ...request,
        operation: "fail",
        errorCode: "file_unavailable",
      }),
    ).toEqual({ state: "failed", jobId });
  });
  it("refuses malformed requests without effects and malformed or cross-job receipts", async () => {
    const h = harness();
    await expect(h.step({ ...request, actorId: jobId })).rejects.toThrow(
      "invalid_input",
    );
    expect(h.fetch).not.toHaveBeenCalled();
    for (const reply of [
      null,
      { ...receipt, extra: 1 },
      { ...receipt, jobId: receipt.generationId },
    ])
      await expect(harness(reply).step(request)).rejects.toThrow(
        "invalid_input",
      );
  });
  it("preserves uncertain outcomes for wrong destinations, HTTP failures and oversized bodies", async () => {
    for (const kind of ["redirect", "destination", "failure", "large"]) {
      const h = harness();
      h.fetch.mockImplementationOnce(async (url) => {
        if (kind === "destination")
          return response("https://example.invalid", receipt);
        if (kind === "failure")
          return response(url, { error: "private diagnostic" }, 500);
        if (kind === "large") return response(url, "x".repeat(16385));
        const reply = response(url, receipt);
        Object.defineProperty(reply, "redirected", { value: true });
        return reply;
      });
      await expect(h.step(request)).rejects.toThrow(
        "transport_outcome_unknown",
      );
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("interrupts an uncooperative transport and observes its eventual rejection", async () => {
    const h = harness();
    let rejectLate: ((error: Error) => void) | undefined;
    h.fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((_, reject) => {
          rejectLate = reject;
        }),
    );
    const pending = h.step(request);
    h.controller.abort();
    await expect(pending).rejects.toThrow("transport_outcome_unknown");
    rejectLate?.(new Error("late synthetic failure"));
    await Promise.resolve();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not accept a receipt when cancellation arrives during response consumption", async () => {
    const h = harness();
    h.fetch.mockImplementationOnce(async (url) => {
      const result = new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(JSON.stringify(receipt)),
            );
            h.controller.abort();
            controller.close();
          },
        }),
        { headers: { "content-type": "application/json" } },
      );
      Object.defineProperty(result, "url", { value: url });
      return result;
    });
    await expect(h.step(request)).rejects.toThrow("transport_outcome_unknown");
  });
});
