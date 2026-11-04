import { describe, expect, it, vi } from "vitest";
import { runRestoreImageCleanup } from "../src/server/restore-image-cleanup-step.js";
import { createHostedRestoreImageCleanup } from "../src/server/hosted-restore-image-cleanup.js";
import { restoreImageCleanupRequestSchema } from "@essential-budget/core/restore-image-cleanup";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lease = {
  objectId: id(1),
  claimToken: id(2),
  claimFence: 1,
  leaseExpiresAt: "2026-01-02T03:04:05.000Z",
};
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
function harness() {
  const controller = new AbortController();
  const state: {
    claim: unknown;
    finish: unknown;
    deletion: unknown;
    missing: unknown;
    status: number;
    present: boolean;
    now: number;
    redirect: boolean;
    late: boolean;
  } = {
    claim: { ...lease, state: "cleanup-claimed" },
    finish: null,
    deletion: [{ name: lease.objectId, bucket_id: "eb-images" }],
    missing: { code: "NoSuchKey" },
    status: 404,
    present: false,
    now: Date.parse("2026-01-02T03:00:00.000Z"),
    redirect: false,
    late: false,
  };
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    let body: ConstructorParameters<typeof Response>[0],
      status = 200,
      mime = "application/json";
    if (url.endsWith("/rest/v1/rpc/fn_portable_restore_image_cleanup")) {
      if (typeof init.body !== "string")
        throw new Error("Expected synthetic cleanup request");
      const request = restoreImageCleanupRequestSchema.parse(
        (JSON.parse(init.body) as { request: unknown }).request,
      );
      body = JSON.stringify(
        request.operation === "claim"
          ? state.claim
          : (state.finish ?? {
              state: request.absent ? "cleanup-recorded" : "cleanup-retry",
              objectId: request.objectId,
              nextCheckAt: "2026-01-02T04:00:00.000Z",
            }),
      );
    } else if (init.method === "DELETE") {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/storage/v1/object/eb-images`,
      );
      expect(JSON.parse(String(init.body))).toEqual({
        prefixes: [lease.objectId],
      });
      body = JSON.stringify(state.deletion);
      if (state.late) state.now = Date.parse(lease.leaseExpiresAt);
    } else {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/storage/v1/object/authenticated/eb-images/${lease.objectId}`,
      );
      status = state.present ? 200 : state.status;
      body = state.present
        ? new Uint8Array(10).buffer
        : JSON.stringify(state.missing);
      if (state.present) mime = "image/png";
    }
    const response = new Response(body, {
      status,
      headers: { "content-type": mime },
    });
    Object.defineProperty(response, "url", { value: url });
    Object.defineProperty(response, "redirected", { value: state.redirect });
    return response;
  });
  const ports = createHostedRestoreImageCleanup(
    config,
    { fetch, now: () => state.now },
    controller.signal,
  );
  return {
    controller,
    state,
    requests,
    fetch,
    ports,
    run: () => runRestoreImageCleanup(ports, controller.signal),
  };
}
describe("fenced retired image cleanup through the trusted service exchange", () => {
  it("deletes one exact image, proves absence and records its fenced result", async () => {
    const h = harness();
    expect(await h.run()).toMatchObject({
      state: "cleanup-recorded",
      objectId: lease.objectId,
    });
    expect(h.requests.map((r) => r.init.method)).toEqual([
      "POST",
      "DELETE",
      "GET",
      "POST",
    ]);
    for (const { url, init } of h.requests) {
      expect(
        url.startsWith(`https://${config.projectReference}.supabase.co/`),
      ).toBe(true);
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("apikey")).toBe(config.secretKey);
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
    }
    expect(JSON.parse(String(h.requests.at(-1)!.init.body))).toEqual({
      request: {
        operation: "finish",
        objectId: lease.objectId,
        claimToken: lease.claimToken,
        claimFence: 1,
        absent: true,
      },
    });
  });
  it("returns idle and lost claim states without storage access", async () => {
    for (const state of ["cleanup-idle", "lease-lost"]) {
      const h = harness();
      h.state.claim = { state };
      expect(await h.run()).toEqual({ state });
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("never accepts a present object or generic service failure as absence", async () => {
    for (const patch of [
      { present: true },
      { status: 401 },
      { status: 403 },
      { status: 500 },
      { missing: { code: "NoSuchBucket" } },
      { missing: { statusCode: "404" } },
    ]) {
      const h = harness();
      Object.assign(h.state, patch);
      expect(await h.run()).toMatchObject({ state: "cleanup-retry" });
      expect(JSON.parse(String(h.requests.at(-1)!.init.body))).toMatchObject({
        request: { absent: false },
      });
    }
  });
  it("requires the exact deletion identity and accepts an already absent deletion response", async () => {
    const empty = harness();
    empty.state.deletion = [];
    expect((await empty.run()).state).toBe("cleanup-recorded");
    for (const deletion of [
      null,
      [{ name: id(99) }],
      [{ name: lease.objectId, bucket_id: "other" }],
      [{ name: lease.objectId }, { name: lease.objectId }],
    ]) {
      const h = harness();
      h.state.deletion = deletion;
      expect((await h.run()).state).toBe("cleanup-retry");
      expect(h.requests.some((r) => r.init.method === "GET")).toBe(false);
    }
  });
  it("refuses expired claims and expiry during deletion without acknowledging absence", async () => {
    const old = harness();
    old.state.now = Date.parse(lease.leaseExpiresAt);
    expect(await old.run()).toEqual({ state: "interrupted" });
    expect(old.fetch).toHaveBeenCalledTimes(1);
    const late = harness();
    late.state.late = true;
    expect(await late.run()).toEqual({ state: "interrupted" });
    expect(late.requests.map((r) => r.init.method)).toEqual(["POST", "DELETE"]);
  });
  it("accepts blocked/lost finishes and refuses substituted completion receipts", async () => {
    for (const state of ["lease-lost", "cleanup-blocked"]) {
      const h = harness();
      h.state.finish = { state };
      expect(await h.run()).toEqual({ state });
    }
    for (const finish of [
      { state: "unknown" },
      {
        state: "cleanup-retry",
        objectId: lease.objectId,
        nextCheckAt: lease.leaseExpiresAt,
      },
      {
        state: "cleanup-recorded",
        objectId: id(99),
        nextCheckAt: lease.leaseExpiresAt,
      },
    ]) {
      const h = harness();
      h.state.finish = finish;
      expect(await h.run()).toEqual({ state: "interrupted" });
    }
  });
  it("refuses malformed claim authority and redirected responses", async () => {
    for (const claim of [
      null,
      { ...lease, state: "cleanup-claimed", objectId: "../other" },
      { ...lease, state: "cleanup-claimed", actorId: id(9) },
    ]) {
      const h = harness();
      h.state.claim = claim;
      expect(await h.run()).toEqual({ state: "interrupted" });
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
    const h = harness();
    h.state.redirect = true;
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not start an aborted invocation or acknowledge a late deletion response", async () => {
    const before = harness();
    before.controller.abort();
    expect(await before.run()).toEqual({ state: "interrupted" });
    expect(before.fetch).not.toHaveBeenCalled();
    const h = harness();
    const original = h.fetch.getMockImplementation()!;
    let release: (response: Response) => void = () => {};
    let begin: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    h.fetch.mockImplementation((url, init) =>
      init.method === "DELETE"
        ? new Promise<Response>((resolve) => {
            release = resolve;
            begin();
          })
        : original(url, init),
    );
    const pending = h.run();
    await started;
    h.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    const cancel = vi.fn();
    release(new Response(new ReadableStream({ cancel })));
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(h.requests).toHaveLength(1);
  });
  it("treats an uncertain finish as interrupted and retains the claim for SQL reconciliation", async () => {
    const h = harness();
    h.ports.finish = async () => {
      throw new Error("Synthetic lost cleanup receipt");
    };
    expect(await h.run()).toEqual({ state: "interrupted" });
  });
});
