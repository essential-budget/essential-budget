import { describe, expect, it, vi } from "vitest";
import { createHostedBackupJob } from "../src/server/hosted-backup-job.js";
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
      { fetch, now: () => 0 },
      controller.signal,
    ),
  };
}
describe("backup job service transport", () => {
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
