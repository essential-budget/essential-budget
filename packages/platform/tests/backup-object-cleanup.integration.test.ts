import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { backupCleanupRequestSchema } from "@essential-budget/core/backup-object-cleanup";
import { createHostedBackupObjectCleanup } from "../src/server/hosted-backup-object-cleanup.js";
import { runBackupObjectCleanup } from "../src/server/backup-object-cleanup-step.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
function harness() {
  const controller = new AbortController();
  const lease = {
    generationId: id(1),
    objectId: id(2),
    claimToken: id(3),
    claimFence: 1,
    leaseExpiresAt: "2026-11-01T12:00:30.000Z",
  };
  const key = `${lease.generationId}/${lease.objectId}.age`;
  const state = {
    claim: { ...lease, state: "cleanup-claimed" } as unknown,
    present: true,
    missing: { code: "NoSuchKey" } as unknown,
    missingStatus: 404,
    deletion: [{ name: key, bucket_id: "eb-backups" }] as unknown,
    lostDelete: false,
    lostFinish: false,
    lateUpload: false,
    redirected: false,
    mime: "application/json",
  };
  const receipts: boolean[] = [];
  const requests: { url: string; method: string }[] = [];
  const fetch = vi.fn(async (url: string, input: RequestInit) => {
    requests.push({ url, method: input.method! });
    let body: unknown,
      status = 200,
      mime = state.mime;
    if (url.endsWith("/rest/v1/rpc/fn_backup_object_cleanup")) {
      if (typeof input.body !== "string")
        throw new Error("Expected JSON cleanup input");
      const request = z
        .strictObject({ request: backupCleanupRequestSchema })
        .parse(JSON.parse(input.body)).request;
      if (request.operation === "claim") body = state.claim;
      else {
        receipts.push(request.absent);
        body = {
          state: request.absent ? "cleanup-recorded" : "cleanup-retry",
          generationId: request.generationId,
          objectId: request.objectId,
          nextCheckAt: "2026-11-01T13:00:00.000Z",
        };
        if (state.lostFinish) {
          state.lostFinish = false;
          throw new Error("Synthetic lost committed cleanup finish");
        }
      }
    } else if (input.method === "DELETE") {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/storage/v1/object/eb-backups`,
      );
      expect(JSON.parse(String(input.body))).toEqual({ prefixes: [key] });
      state.present = false;
      body = state.deletion;
      if (state.lostDelete) {
        state.lostDelete = false;
        throw new Error("Synthetic lost committed deletion");
      }
    } else {
      expect(input.method).toBe("GET");
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/storage/v1/object/authenticated/eb-backups/${key}`,
      );
      if (state.lateUpload) state.present = true;
      status = state.present ? 200 : state.missingStatus;
      body = state.present ? new Uint8Array([1, 2, 3]) : state.missing;
      if (state.present) mime = "application/octet-stream";
    }
    const response = new Response(
      body instanceof Uint8Array ? body.slice().buffer : JSON.stringify(body),
      {
        status,
        headers: { "content-type": mime },
      },
    );
    Object.defineProperty(response, "url", { value: url });
    Object.defineProperty(response, "redirected", { value: state.redirected });
    return response;
  });
  const ports = createHostedBackupObjectCleanup(
    config,
    { fetch, now: () => 0 },
    controller.signal,
  );
  return {
    state,
    lease,
    key,
    requests,
    receipts,
    fetch,
    controller,
    ports,
    run: () => runBackupObjectCleanup(ports, controller.signal),
  };
}
describe("bounded abandoned-backup deletion and independent absence readback", () => {
  it("deletes exactly one opaque path, verifies absence and records a future sweep", async () => {
    const h = harness();
    expect(await h.run()).toEqual({
      state: "cleanup-recorded",
      generationId: h.lease.generationId,
      objectId: h.lease.objectId,
      nextCheckAt: "2026-11-01T13:00:00.000Z",
    });
    expect(h.receipts).toEqual([true]);
    expect(h.requests.map((r) => r.method)).toEqual([
      "POST",
      "DELETE",
      "GET",
      "POST",
    ]);
    for (const [, request] of h.fetch.mock.calls) {
      const headers = new Headers(request.headers);
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("authorization")).toBe(false);
      expect(request.redirect).toBe("error");
    }
  });
  it("records unknown deletion as retry and removes a later arriving upload on a future sweep", async () => {
    const h = harness();
    h.state.lostDelete = true;
    expect(await h.run()).toMatchObject({ state: "cleanup-retry" });
    expect(h.receipts).toEqual([false]);
    expect(h.requests.map((r) => r.method)).toEqual(["POST", "DELETE", "POST"]);
    h.state.present = true;
    expect(await h.run()).toMatchObject({ state: "cleanup-recorded" });
    expect(h.state.present).toBe(false);
    h.state.present = true;
    expect(await h.run()).toMatchObject({ state: "cleanup-recorded" });
    expect(h.receipts).toEqual([false, true, true]);
  });
  it("does not record absence when a delayed upload arrives between deletion and readback", async () => {
    const h = harness();
    h.state.lateUpload = true;
    expect(await h.run()).toMatchObject({ state: "cleanup-retry" });
    expect(h.receipts).toEqual([false]);
  });
  it("refuses unknown missing responses and unrelated deletion receipts", async () => {
    for (const missing of [
      { code: "NoSuchBucket" },
      { error: "not_found" },
      { statusCode: 404 },
      null,
    ]) {
      const h = harness();
      h.state.missing = missing;
      expect(await h.run()).toMatchObject({ state: "cleanup-retry" });
      expect(h.receipts).toEqual([false]);
    }
    for (const status of [401, 403, 500]) {
      const h = harness();
      h.state.missingStatus = status;
      expect(await h.run()).toMatchObject({ state: "cleanup-retry" });
      expect(h.receipts).toEqual([false]);
    }
    const h = harness();
    h.state.deletion = [{ name: id(99) }];
    expect(await h.run()).toMatchObject({ state: "cleanup-retry" });
    expect(h.requests.map((r) => r.method)).toEqual(["POST", "DELETE", "POST"]);
  });
  it("does no deletion for idle, expired or malformed claims", async () => {
    for (const state of ["cleanup-idle", "lease-lost"]) {
      const h = harness();
      h.state.claim = { state };
      expect(await h.run()).toEqual({ state });
      expect(h.requests).toHaveLength(1);
    }
    for (const claim of [null, { state: "cleanup-claimed" }]) {
      const h = harness();
      h.state.claim = claim;
      expect(await h.run()).toEqual({ state: "interrupted" });
      expect(h.requests).toHaveLength(1);
    }
  });
  it("does not invent an acknowledgement after a lost finish response", async () => {
    const h = harness();
    h.state.lostFinish = true;
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(h.receipts).toEqual([true]);
    expect(h.state.present).toBe(false);
  });
  it("cancels uncooperative deletion without finishing a claim or losing a late rejection", async () => {
    const h = harness();
    let rejectLate: ((error: Error) => void) | undefined;
    h.ports.remove = () =>
      new Promise<void>((_, reject) => {
        rejectLate = reject;
      });
    const pending = h.run();
    for (let count = 0; count < 50 && !rejectLate; count++)
      await new Promise((resolve) => setTimeout(resolve, 1));
    expect(rejectLate).toBeDefined();
    h.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    expect(h.receipts).toEqual([]);
    rejectLate!(new Error("Synthetic late private deletion failure"));
    await Promise.resolve();
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(h.requests).toHaveLength(1);
  });
  it("refuses redirected and non-JSON service responses without leaking their content", async () => {
    for (const change of [{ redirected: true }, { mime: "text/html" }]) {
      const h = harness();
      Object.assign(h.state, change);
      expect(await h.run()).toEqual({ state: "interrupted" });
      expect(h.requests).toHaveLength(1);
    }
  });
});
