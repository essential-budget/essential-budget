import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createHostedRestoreImageStorage } from "../src/server/hosted-restore-image-storage.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const work = {
  state: "image-reserved" as const,
  stageId: id(1),
  sourceObjectId: id(2),
  objectId: id(3),
  leaseExpiresAt: "2026-01-02T03:04:05.000Z",
  metadata: {
    mimeType: "image/png" as const,
    byteSize: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    width: 3,
    height: 2,
  },
};
function harness() {
  const controller = new AbortController();
  const state: {
    status: number;
    missing: unknown;
    payload: Uint8Array<ArrayBuffer>;
    mime: string;
    redirected: boolean;
    url: string | null;
    upload: unknown;
    now: number;
  } = {
    status: 200,
    missing: { code: "NoSuchKey" },
    payload: bytes.slice(),
    mime: "image/png",
    redirected: false,
    url: null,
    upload: { Key: `eb-images/${work.objectId}` },
    now: Date.parse("2026-01-02T03:00:00.000Z"),
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const response = new Response(
      init.method === "POST"
        ? JSON.stringify(state.upload)
        : state.status === 200
          ? state.payload.slice().buffer
          : JSON.stringify(state.missing),
      {
        status: state.status,
        headers: {
          "content-type":
            init.method === "POST" || state.status !== 200
              ? "application/json"
              : state.mime,
        },
      },
    );
    Object.defineProperty(response, "url", { value: state.url ?? url });
    Object.defineProperty(response, "redirected", { value: state.redirected });
    return response;
  });
  const storage = createHostedRestoreImageStorage(
    config,
    { fetch, now: () => state.now },
    controller.signal,
  );
  return { controller, state, fetch, storage };
}
describe("restored image immutable hosted storage transport", () => {
  it("uses only allocated IDs on the configured image bucket with immutable writes", async () => {
    const h = harness();
    await h.storage.upload(work, bytes);
    expect(await h.storage.read(work)).toEqual(bytes);
    expect(h.fetch.mock.calls.map((c) => c[0])).toEqual([
      `https://${config.projectReference}.supabase.co/storage/v1/object/eb-images/${work.objectId}`,
      `https://${config.projectReference}.supabase.co/storage/v1/object/authenticated/eb-images/${work.objectId}`,
    ]);
    const upload = h.fetch.mock.calls[0]![1];
    expect(upload.method).toBe("POST");
    expect(new Uint8Array(upload.body as ArrayBuffer)).toEqual(bytes);
    const headers = new Headers(upload.headers);
    expect(headers.get("apikey")).toBe(config.secretKey);
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.get("content-type")).toBe("image/png");
    expect(headers.get("x-upsert")).toBe("false");
    expect(upload.redirect).toBe("error");
  });
  it("requires object-specific missing evidence and rejects missing buckets or ambiguous status", async () => {
    for (const missing of [
      { code: "NoSuchKey" },
      { statusCode: "404", error: "not_found", message: "Object not found" },
    ]) {
      const h = harness();
      h.state.status = 404;
      h.state.missing = missing;
      expect(await h.storage.read(work)).toBeNull();
    }
    for (const missing of [
      { code: "NoSuchBucket" },
      { statusCode: "404" },
      null,
    ]) {
      const h = harness();
      h.state.status = 404;
      h.state.missing = missing;
      await expect(h.storage.read(work)).rejects.toThrow(
        "transport_outcome_unknown",
      );
    }
  });
  it("rejects denied, failed and conflicted storage replies", async () => {
    for (const status of [401, 403, 409, 429, 500]) {
      const h = harness();
      h.state.status = status;
      await expect(h.storage.read(work)).rejects.toThrow(
        "transport_outcome_unknown",
      );
      await expect(h.storage.upload(work, bytes)).rejects.toThrow(
        "transport_outcome_unknown",
      );
    }
  });
  it("requires an exact immutable upload key", async () => {
    for (const reply of [
      null,
      { Key: `eb-images/${id(9)}` },
      { Key: `eb-backups/${work.objectId}` },
    ]) {
      const h = harness();
      h.state.upload = reply;
      await expect(h.storage.upload(work, bytes)).rejects.toThrow(
        "transport_outcome_unknown",
      );
    }
  });
  it("rejects redirects, MIME substitution and oversized or short responses", async () => {
    for (const patch of [
      { redirected: true },
      { url: "https://invalid.example/image" },
      { mime: "text/html" },
      { payload: new Uint8Array(2097153) },
    ]) {
      const h = harness();
      Object.assign(h.state, patch);
      await expect(h.storage.read(work)).rejects.toThrow(
        "transport_outcome_unknown",
      );
    }
    const small = harness();
    small.state.payload = bytes.slice(1);
    await expect(small.storage.read(work)).rejects.toThrow("invalid_image");
  });
  it("checks bound image bytes before any request", async () => {
    const bad = bytes.slice();
    bad[20] = bad[20]! ^ 1;
    for (const input of [
      null,
      "bytes",
      bytes.slice(1),
      new Uint8Array(2097153),
      new Uint8Array(new SharedArrayBuffer(bytes.length)),
      bad,
    ]) {
      const h = harness();
      await expect(h.storage.upload(work, input)).rejects.toThrow(
        "invalid_image",
      );
      expect(h.fetch).not.toHaveBeenCalled();
    }
  });
  it("refuses expired, malformed and caller-selected path inputs without a network call", async () => {
    for (const input of [
      { ...work, objectId: "../other" },
      { ...work, bucket: "other" },
      { ...work, leaseExpiresAt: "2025-01-01T00:00:00.000Z" },
    ]) {
      const h = harness();
      await expect(h.storage.read(input)).rejects.toThrow();
      await expect(h.storage.upload(input, bytes)).rejects.toThrow();
      expect(h.fetch).not.toHaveBeenCalled();
    }
  });
  it("checks the selected lease after readback and leaves interrupted writes uncertain", async () => {
    const h = harness();
    const fetch = h.fetch.getMockImplementation()!;
    h.fetch.mockImplementation(async (...args) => {
      const response = await fetch(...args);
      h.state.now = Date.parse(work.leaseExpiresAt);
      return response;
    });
    await expect(h.storage.read(work)).rejects.toThrow("recovery_failed");
    const cancelled = harness();
    cancelled.controller.abort();
    await expect(cancelled.storage.upload(work, bytes)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(cancelled.fetch).not.toHaveBeenCalled();
  });
  it("releases a response arriving after cancellation", async () => {
    const h = harness();
    let deliver: (reply: Response) => void = () => {};
    let begin: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    h.fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          deliver = resolve;
          begin();
        }),
    );
    const pending = h.storage.read(work);
    await started;
    h.controller.abort();
    await expect(pending).rejects.toThrow("transport_outcome_unknown");
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }));
    deliver(response);
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
