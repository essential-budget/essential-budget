import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { z } from "zod";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { backupWorkerRequestSchema } from "@essential-budget/core/backup-worker";
import { platformError } from "@essential-budget/core/errors";
import { initializeImageValidator } from "../src/server/image-validation.js";
import { createHostedBackupWorker } from "../src/server/hosted-backup-worker.js";
import { runBackupImageStep } from "../src/server/backup-image-step.js";
const require = createRequire(import.meta.url);
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const claim = { jobId: id(1), claimToken: id(2), claimFence: 1 };
const imageBytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const metadata = {
  mimeType: "image/png" as const,
  byteSize: imageBytes.length,
  sha256: createHash("sha256").update(imageBytes).digest("hex"),
  width: 3,
  height: 2,
};
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
beforeAll(async () => {
  await initializeImageValidator(
    readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm")),
  );
});
function harness() {
  const controller = new AbortController();
  const work = {
    state: "image-ready" as const,
    generationId: id(3),
    objectId: id(4),
    position: 1,
    metadata: { ...metadata },
  };
  const state = {
    done: false,
    payload: imageBytes.slice(),
    mime: "image/png",
    status: 200,
    redirected: false,
    missing: { code: "NoSuchKey" },
    publication: {
      state: "generation-published",
      generationId: id(3),
      previousGenerationId: null,
      root: {
        id: id(5),
        ciphertextBytes: 512,
        ciphertextSha256: "a".repeat(64),
      },
    },
  } as {
    done: boolean;
    payload: Uint8Array<ArrayBuffer>;
    mime: string;
    status: number;
    redirected: boolean;
    missing: unknown;
    publication: unknown;
  };
  const methods: string[] = [];
  const fetch = vi.fn(async (url: string, request: RequestInit) => {
    let body: ConstructorParameters<typeof Response>[0],
      mime = "application/json",
      status = 200;
    if (url.endsWith("/rest/v1/rpc/fn_backup_worker")) {
      if (typeof request.body !== "string")
        throw new Error("Expected structured request");
      const input = z
        .strictObject({ request: backupWorkerRequestSchema })
        .parse(JSON.parse(request.body)).request;
      let result: unknown;
      if (input.operation === "image-prepare")
        result = state.done
          ? {
              state: "images-complete",
              generationId: work.generationId,
              imageCount: 1,
            }
          : work;
      else if (input.operation === "image-verify") {
        expect(input).toEqual({
          ...claim,
          operation: "image-verify",
          objectId: work.objectId,
          position: work.position,
          metadata: work.metadata,
        });
        state.done = true;
        result = { ...work, state: "image-verified" };
      } else if (input.operation === "publish") result = state.publication;
      else throw new Error("Unexpected synthetic operation");
      body = JSON.stringify(result);
    } else {
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/storage/v1/object/authenticated/eb-images/${work.objectId}`,
      );
      methods.push(request.method!);
      status = state.status;
      if (status === 200) {
        body = state.payload.slice().buffer;
        mime = state.mime;
      } else body = JSON.stringify(state.missing);
    }
    const reply = new Response(body, {
      status,
      headers: { "content-type": mime },
    });
    Object.defineProperty(reply, "url", { value: url });
    Object.defineProperty(reply, "redirected", { value: state.redirected });
    return reply;
  });
  const worker = createHostedBackupWorker(
    config,
    { fetch, now: () => 0, newId: () => id(99) },
    controller.signal,
  );
  return {
    controller,
    work,
    state,
    methods,
    fetch,
    worker,
    run: () => runBackupImageStep(claim, worker.images, controller.signal),
  };
}
describe("captured image verification with production service transport and image decoding", () => {
  it("reads and decodes one pinned image before the exact committed receipt", async () => {
    const h = harness();
    expect(await h.run()).toEqual({ ...h.work, state: "image-verified" });
    expect(await h.run()).toEqual({
      state: "images-complete",
      generationId: h.work.generationId,
      imageCount: 1,
    });
    expect(h.methods).toEqual(["GET"]);
    for (const [url, request] of h.fetch.mock.calls) {
      expect(
        url.startsWith(`https://${config.projectReference}.supabase.co/`),
      ).toBe(true);
      const headers = new Headers(request.headers);
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("Authorization")).toBe(false);
      expect(request.redirect).toBe("error");
    }
  });
  it("resumes after a lost committed image receipt without rereading the image", async () => {
    const h = harness(),
      verify = h.worker.images.verify;
    h.worker.images.verify = async (...args) => {
      await verify(...args);
      throw new Error("Synthetic lost image verification reply");
    };
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(h.state.done).toBe(true);
    expect((await h.run()).state).toBe("images-complete");
    expect(h.methods).toEqual(["GET"]);
  });
  it("rejects wrong byte counts, actual digests, dimensions and undecodable pixels", async () => {
    const small = harness();
    small.state.payload = small.state.payload.slice(1);
    const hash = harness();
    hash.work.metadata.sha256 = "b".repeat(64);
    const dimensions = harness();
    dimensions.work.metadata.width = 4;
    const corrupt = harness();
    corrupt.state.payload.fill(0, 20, corrupt.state.payload.length - 12);
    for (const h of [small, hash, dimensions, corrupt]) {
      await expect(h.run()).rejects.toEqual(platformError("invalid_image"));
      expect(h.state.done).toBe(false);
    }
  });
  it("distinguishes proven missing objects from unknown service failures", async () => {
    const missing = harness();
    missing.state.status = 404;
    await expect(missing.run()).rejects.toEqual(
      platformError("file_unavailable"),
    );
    expect(missing.state.done).toBe(false);
    const ambiguous = harness();
    ambiguous.state.status = 404;
    ambiguous.state.missing = { code: "NoSuchBucket" };
    await expect(ambiguous.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(ambiguous.state.done).toBe(false);
    for (const status of [401, 403, 500]) {
      const h = harness();
      h.state.status = status;
      await expect(h.run()).rejects.toEqual(
        platformError("transport_outcome_unknown"),
      );
      expect(h.state.done).toBe(false);
    }
  });
  it("refuses MIME substitution, oversized responses and redirects before verification", async () => {
    const mime = harness();
    mime.state.mime = "text/html";
    const huge = harness();
    huge.state.payload = new Uint8Array(2097153);
    const redirected = harness();
    redirected.state.redirected = true;
    for (const h of [mime, huge, redirected]) {
      await expect(h.run()).rejects.toEqual(
        platformError("transport_outcome_unknown"),
      );
      expect(h.state.done).toBe(false);
    }
  });
  it("keeps current authority and prerequisite states distinct without reading bytes", async () => {
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
      "image-required",
    ]) {
      const h = harness();
      h.worker.images.prepare = async () => ({ state });
      expect(await h.run()).toEqual({ state });
      expect(h.fetch).not.toHaveBeenCalled();
    }
    const h = harness();
    h.worker.images.verify = async () => ({ state: "denied" });
    expect(await h.run()).toEqual({ state: "denied" });
    expect(h.state.done).toBe(false);
  });
  it("rejects malformed work, impossible receipts and invalid claims", async () => {
    for (const reply of [
      null,
      { state: "unknown" },
      { ...harness().work, state: "image-verified" },
    ]) {
      const h = harness();
      h.worker.images.prepare = async () => reply;
      await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
      expect(h.methods).toEqual([]);
    }
    for (const patch of [
      { generationId: id(10) },
      { objectId: id(10) },
      { position: 2 },
    ]) {
      const h = harness();
      h.worker.images.verify = async () => ({
        ...h.work,
        ...patch,
        state: "image-verified",
      });
      await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
    }
    const h = harness();
    await expect(
      runBackupImageStep({}, h.worker.images, h.controller.signal),
    ).rejects.toEqual(platformError("invalid_input"));
    h.worker.images.read = async () => "bad";
    await expect(h.run()).rejects.toEqual(platformError("invalid_image"));
  });
  it("observes late failures after cancellation and preserves an unverified cursor", async () => {
    const before = harness();
    before.controller.abort();
    expect(await before.run()).toEqual({ state: "interrupted" });
    expect(before.fetch).not.toHaveBeenCalled();
    const h = harness();
    let reject: ((error: Error) => void) | undefined;
    let started: () => void = () => {};
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    h.worker.images.read = () =>
      new Promise<unknown>((_, fail) => {
        reject = fail;
        started();
      });
    const result = h.run();
    await reading;
    h.controller.abort();
    expect(await result).toEqual({ state: "interrupted" });
    reject!(new Error("Synthetic late read"));
    await Promise.resolve();
    expect(h.state.done).toBe(false);
  });
  it("sanitizes unexpected failures while retaining known platform errors", async () => {
    const unknown = harness();
    unknown.worker.images.prepare = async () => {
      throw new Error("Synthetic private details");
    };
    await expect(unknown.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    const known = harness();
    known.worker.images.prepare = async () => {
      throw platformError("retry_later");
    };
    await expect(known.run()).rejects.toEqual(platformError("retry_later"));
  });
  it("accepts only strict publication receipts through the same service RPC", async () => {
    const h = harness();
    expect(await h.worker.publish(claim)).toEqual(h.state.publication);
    h.state.publication = { state: "denied" };
    expect(await h.worker.publish(claim)).toEqual({ state: "denied" });
    h.state.publication = { state: "generation-published" };
    await expect(h.worker.publish(claim)).rejects.toThrow("invalid_input");
  });
});
