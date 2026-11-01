import { decodePreparedCatalog } from "@essential-budget/core/backup-catalog-work";
import { z } from "zod";
import { backupWorkerRequestSchema } from "@essential-budget/core/backup-worker";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createHostedBackupWorker } from "../src/server/hosted-backup-worker.js";
import { decodeSnapshotPart } from "@essential-budget/core/backup-snapshot";
import type { SnapshotUploadDescriptor } from "@essential-budget/core/backup-upload";
const id = "00000000-0000-4000-8000-000000000001";
const claim = { jobId: id, claimToken: id, claimFence: 1 };
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const descriptor: SnapshotUploadDescriptor = {
  id,
  generationId: id,
  entity: "budget",
  offset: 0,
  rows: 1,
  start: { row: 1, byte: 0 },
  next: null,
  plaintextBytes: 3,
  plaintextSha256: "a".repeat(64),
  ciphertextBytes: 203,
  ciphertextSha256: "b".repeat(64),
};
function response(url: string, body: unknown, init: ResponseInit = {}) {
  const result = new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    ...init,
  });
  Object.defineProperty(result, "url", { value: url });
  return result;
}
function harness(timeoutMs = 1000) {
  const controller = new AbortController();
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url) => response(url, { state: "lease-lost" }),
  );
  const newId = vi.fn(() => id);
  const worker = createHostedBackupWorker(
    { ...config, timeoutMs },
    { fetch, newId, now: () => 0 },
    controller.signal,
  );
  return { worker, fetch, newId, controller };
}
describe("service-only backup RPC and Storage composition", () => {
  it("serializes four catalog operations without browser identity or client-generated object IDs", async () => {
    const h = harness();
    const reference = {
      id,
      generationId: id,
      ciphertextBytes: 300,
      ciphertextSha256: "a".repeat(64),
    };
    await h.worker.catalog.prepare(claim);
    await h.worker.catalog.reserve(claim, reference);
    await h.worker.catalog.verify(claim, reference);
    await h.worker.catalog.abandon(claim, reference);
    expect(h.fetch).toHaveBeenCalledTimes(4);
    expect(h.newId).not.toHaveBeenCalled();
    const operations = [];
    for (const [url, init] of h.fetch.mock.calls) {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_backup_worker`,
      );
      const headers = new Headers(init.headers);
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("authorization")).toBe(false);
      const body = z
        .strictObject({ request: backupWorkerRequestSchema })
        .parse(JSON.parse(String(init.body)));
      expect(body.request).not.toHaveProperty("generationId");
      operations.push(body.request.operation);
      if (body.request.operation !== "catalog-prepare")
        expect(body.request).toHaveProperty("objectId", id);
    }
    expect(operations).toEqual([
      "catalog-prepare",
      "catalog-reserve",
      "catalog-verify",
      "catalog-abandon",
    ]);
  });
  it("decodes a full metadata page above ordinary reply limits while refusing oversized catalog replies", async () => {
    const h = harness();
    const page = {
      format: "essential-budget-hosted-page-v1",
      generationId: id,
      id,
      position: 1,
      nextPage: null,
      entries: Array.from({ length: 256 }, (_, n) => ({
        kind: "data",
        id: `00000000-0000-4000-8000-${String(n + 100).padStart(12, "0")}`,
        entity: "transaction",
        offset: n * 100,
        rows: 0,
        plaintextBytes: 100,
        plaintextSha256: "a".repeat(64),
        ciphertextBytes: 300,
        ciphertextSha256: "b".repeat(64),
      })),
    };
    const bytes = Buffer.from(JSON.stringify(page));
    expect(bytes.length).toBeGreaterThan(16384);
    const work = {
      state: "catalog-prepared",
      id,
      generationId: id,
      position: 1,
      recipient: "age1" + "q".repeat(58),
      plaintextBytes: bytes.length,
      plaintextSha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.toString("base64"),
      ciphertextBytes: null,
      ciphertextSha256: null,
    };
    h.fetch.mockImplementation(async (url) => response(url, work));
    expect(
      (await decodePreparedCatalog(await h.worker.catalog.prepare(claim))).body,
    ).toEqual(page);
    h.fetch.mockImplementation(async (url) =>
      response(url, { payload: "x".repeat(524288) }),
    );
    await expect(h.worker.catalog.prepare(claim)).rejects.toThrow(
      "transport_outcome_unknown",
    );
  });
  it("serializes exactly six allowed operations with own-project API-key authorization", async () => {
    const h = harness();
    await h.worker.capture(claim);
    await h.worker.context(claim);
    await h.worker.read({
      ...claim,
      cursor: { row: 1, byte: 0 },
      limitBytes: 4194304,
    });
    await h.worker.reserve(claim, descriptor);
    await h.worker.verify(claim, descriptor);
    await h.worker.abandon(claim, descriptor);
    expect(h.fetch).toHaveBeenCalledTimes(6);
    const operations: string[] = [];
    for (const [url, init] of h.fetch.mock.calls) {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_backup_worker`,
      );
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("error");
      expect(init.signal?.aborted).toBe(true);
      const headers = new Headers(init.headers);
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.get("content-type")).toBe("application/json");
      if (typeof init.body !== "string")
        throw new Error("Expected JSON request");
      const body = z
        .strictObject({ request: backupWorkerRequestSchema })
        .parse(JSON.parse(init.body));
      expect(Object.keys(body)).toEqual(["request"]);
      expect(body.request).toMatchObject(claim);
      operations.push(body.request.operation);
    }
    expect(operations).toEqual([
      "capture",
      "context",
      "read",
      "reserve",
      "verify",
      "abandon",
    ]);
    expect(JSON.parse(String(h.fetch.mock.calls[4]![1].body))).toEqual({
      request: {
        ...claim,
        operation: "verify",
        partId: id,
        ciphertextBytes: 203,
        ciphertextSha256: "b".repeat(64),
      },
    });
    expect(h.worker.newId()).toBe(id);
    expect(h.newId).toHaveBeenCalledTimes(1);
  });
  it("owns reservation metadata before the asynchronous exchange", async () => {
    const h = harness(),
      input = structuredClone(descriptor);
    const running = h.worker.reserve(claim, input);
    input.id = "00000000-0000-4000-8000-000000000002";
    input.start.byte = 999;
    await running;
    const request = z
      .strictObject({ request: backupWorkerRequestSchema })
      .parse(JSON.parse(String(h.fetch.mock.calls[0]![1].body)));
    expect(request.request).toMatchObject({ operation: "reserve", descriptor });
    await expect(h.worker.context({ ...claim, claimFence: 0 })).rejects.toThrow(
      "invalid_input",
    );
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("reads and authenticates a full 4 MiB fragment within the bounded JSON envelope", async () => {
    const h = harness();
    const bytes = Buffer.alloc(4194304, 97),
      recipient = "age1" + "q".repeat(58);
    h.fetch.mockImplementationOnce(async (url) =>
      response(url, {
        state: "snapshot-part",
        generationId: id,
        entity: "account",
        offset: 0,
        rows: 0,
        byteCount: bytes.length,
        bytes: bytes.toString("base64"),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        recipient,
        next: { row: 1, byte: 4194304 },
      }),
    );
    const result = await h.worker.read({
      ...claim,
      cursor: { row: 1, byte: 0 },
      limitBytes: 4194304,
    });
    const decoded = await decodeSnapshotPart(result, {
      generationId: id,
      recipient,
      rowCount: 2,
      cursor: { row: 1, byte: 0 },
      offsets: {},
      limitBytes: 4194304,
    });
    expect(Buffer.from(decoded.bytes).equals(bytes)).toBe(true);
  });
  it("refuses unbounded metadata and malformed capture replies without claiming readiness", async () => {
    const h = harness();
    h.fetch.mockImplementationOnce(async (url) =>
      response(url, {
        state: "snapshot-ready",
        generationId: id,
        rowCount: 0,
        byteCount: 1,
        imageCount: 0,
      }),
    );
    await expect(h.worker.capture(claim)).rejects.toThrow("invalid_input");
    h.fetch.mockImplementationOnce(async (url) =>
      response(url, { oversized: "x".repeat(16384) }),
    );
    await expect(h.worker.context(claim)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    h.fetch.mockImplementationOnce(async (url) =>
      response(url, {
        state: "snapshot-ready",
        generationId: id,
        rowCount: 2,
        byteCount: 100,
        imageCount: 0,
      }),
    );
    expect(await h.worker.capture(claim)).toEqual({
      state: "snapshot-ready",
      generationId: id,
      rowCount: 2,
      byteCount: 100,
      imageCount: 0,
    });
  });
  it("keeps bad status, MIME and origin failures uncertain", async () => {
    for (const mode of ["status", "mime", "origin"] as const) {
      const h = harness();
      h.fetch.mockImplementationOnce(async (url) =>
        response(
          mode === "origin" ? "https://invalid.example" : url,
          {},
          mode === "status"
            ? { status: 500 }
            : mode === "mime"
              ? { headers: { "content-type": "text/html" } }
              : {},
        ),
      );
      await expect(h.worker.context(claim)).rejects.toThrow(
        "transport_outcome_unknown",
      );
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("interrupts cancelled or uncooperative calls and observes late rejection", async () => {
    const pre = harness();
    pre.controller.abort();
    await expect(pre.worker.context(claim)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(pre.fetch).not.toHaveBeenCalled();
    const h = harness(10);
    let reject!: (error: unknown) => void;
    h.fetch.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    await expect(h.worker.capture(claim)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    reject(new Error("late synthetic failure"));
    await Promise.resolve();
  });
});
