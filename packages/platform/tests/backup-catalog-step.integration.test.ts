import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  catalogWorkSchema,
  type catalogResultSchema,
} from "@essential-budget/core/backup-catalog-work";
import { budgetPortableKinds } from "@essential-budget/core/portable-manifest";
import type { BackupCipherReference } from "@essential-budget/core/backup-object";
import { platformError } from "@essential-budget/core/errors";
import { createHostedBackupStorage } from "../src/server/hosted-backup-storage.js";
import {
  runCatalogUploadStep,
  type CatalogUploadPorts,
} from "../src/server/backup-catalog-step.js";
import { createPortableCryptoFixture } from "./portable-crypto-fixture.js";
import type { z } from "zod";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const claim = { jobId: id(1), claimToken: id(2), claimFence: 1 },
  generationId = id(3);
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
let crypto: Awaited<ReturnType<typeof createPortableCryptoFixture>>;
beforeAll(async () => {
  crypto = await createPortableCryptoFixture();
});
function harness() {
  const controller = new AbortController(),
    saved = new Map<string, Uint8Array>(),
    sources = new Map<string, Uint8Array>(),
    receipts = new Map<string, z.infer<typeof catalogWorkSchema>>();
  let next = 10,
    pageReference: BackupCipherReference | undefined;
  function prepared(position: number) {
    const objectId = id(next++);
    const page = {
      format: "essential-budget-hosted-page-v1",
      generationId,
      id: objectId,
      position: 1,
      nextPage: null,
      entries: [
        ...(["budget", "budget-guard", "file-object"] as const).map(
          (entity, n) => ({
            kind: "data",
            id: id(20 + n),
            entity,
            offset: 0,
            rows: 1,
            plaintextBytes: 100,
            plaintextSha256: "a".repeat(64),
            ciphertextBytes: 300,
            ciphertextSha256: "b".repeat(64),
          }),
        ),
        {
          kind: "image-reference",
          objectId: id(5),
          metadata: {
            mimeType: "image/png",
            byteSize: 100,
            sha256: "a".repeat(64),
            width: 5,
            height: 5,
          },
        },
      ],
    };
    const root = {
      format: "essential-budget-hosted-v1",
      contentVersion: 1,
      scope: "budget",
      generationId,
      sourceId: id(4),
      sourceRevision: 0,
      capturedAt: "2026-11-01T00:00:00.000Z",
      currencyLocked: true,
      key: {
        keyId: crypto.material.keyId,
        recipient: crypto.material.recipient,
        identitySha256: crypto.material.identitySha256,
      },
      firstPage: pageReference && {
        id: pageReference.id,
        ciphertextBytes: pageReference.ciphertextBytes,
        ciphertextSha256: pageReference.ciphertextSha256,
      },
      pageCount: 1,
      dataPartCount: 3,
      imageCount: 1,
      rowCount: 3,
      byteCount: 300,
      contents: {
        ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
        budget: 1,
        "budget-guard": 1,
        "file-object": 1,
      },
    };
    const bytes = Buffer.from(
      JSON.stringify(position === 0 ? root : page, null, 2),
    );
    sources.set(objectId, bytes);
    const work = catalogWorkSchema.parse({
      state: "catalog-prepared",
      id: objectId,
      generationId,
      position,
      recipient: crypto.material.recipient,
      plaintextBytes: bytes.length,
      plaintextSha256: hash(bytes),
      bytes: bytes.toString("base64"),
      ciphertextBytes: null,
      ciphertextSha256: null,
    });
    receipts.set(objectId, work);
    return work;
  }
  let current: z.infer<typeof catalogResultSchema> = prepared(1);
  const response = (
    url: string,
    body: ConstructorParameters<typeof Response>[0],
    status = 200,
    binary = false,
  ) => {
    const result = new Response(body, {
      status,
      headers: {
        "content-type": binary
          ? "application/octet-stream"
          : "application/json",
      },
    });
    Object.defineProperty(result, "url", { value: url });
    return result;
  };
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) => {
      const objectId = url.split("/").at(-1)!.slice(0, -4);
      if (init.method === "POST") {
        expect(saved.has(objectId)).toBe(false);
        expect(init.body).toBeInstanceOf(ArrayBuffer);
        saved.set(objectId, new Uint8Array(init.body as ArrayBuffer));
        return response(
          url,
          JSON.stringify({
            Key: `eb-backups/${generationId}/${objectId}.age`,
            Id: objectId,
          }),
        );
      }
      const bytes = saved.get(objectId);
      return bytes
        ? response(url, new Uint8Array(bytes).buffer, 200, true)
        : response(
            url,
            JSON.stringify({
              statusCode: "404",
              error: "not_found",
              message: "Object not found",
            }),
            404,
          );
    },
  );
  const storage = createHostedBackupStorage(
    config,
    { fetch, now: () => 0 },
    controller.signal,
  );
  const ports = {
    prepare: vi.fn<CatalogUploadPorts["prepare"]>(async (value) => {
      expect(value).toEqual(claim);
      return structuredClone(current);
    }),
    reserve: vi.fn<CatalogUploadPorts["reserve"]>(async (value, reference) => {
      expect(value).toEqual(claim);
      const work = catalogWorkSchema.parse(current);
      expect(work.state).toBe("catalog-prepared");
      expect(reference.id).toBe(work.id);
      current = catalogWorkSchema.parse({
        ...work,
        ...reference,
        state: "catalog-reserved",
        bytes: null,
      });
      receipts.set(work.id, current);
      return structuredClone(current);
    }),
    verify: vi.fn<CatalogUploadPorts["verify"]>(async (value, reference) => {
      expect(value).toEqual(claim);
      const work = catalogWorkSchema.parse(current);
      expect(work.state).toBe("catalog-reserved");
      const verified = catalogWorkSchema.parse({
        ...work,
        state: "catalog-verified",
      });
      expect(reference).toMatchObject({
        id: work.id,
        ciphertextBytes: work.ciphertextBytes,
        ciphertextSha256: work.ciphertextSha256,
      });
      receipts.set(work.id, verified);
      if (work.position === 1) {
        pageReference = reference;
        current = prepared(0);
      } else
        current = {
          state: "catalog-complete",
          generationId,
          root: {
            id: reference.id,
            ciphertextBytes: reference.ciphertextBytes,
            ciphertextSha256: reference.ciphertextSha256,
          },
        };
      return structuredClone(verified);
    }),
    abandon: vi.fn<CatalogUploadPorts["abandon"]>(async (value, reference) => {
      expect(value).toEqual(claim);
      const work = catalogWorkSchema.parse(current);
      expect(reference.id).toBe(work.id);
      const abandoned = catalogWorkSchema.parse({
        ...work,
        state: "catalog-abandoned",
        bytes: null,
      });
      receipts.set(work.id, abandoned);
      current = prepared(work.position);
      return structuredClone(abandoned);
    }),
    storage,
  };
  const run = () => runCatalogUploadStep(claim, ports, controller.signal);
  const posts = () =>
    fetch.mock.calls.filter(([, request]) => request.method === "POST").length;
  return {
    controller,
    ports,
    fetch,
    saved,
    sources,
    receipts,
    run,
    posts,
    current: () => structuredClone(current),
  };
}
describe("bounded production catalog encryption and upload coordination", () => {
  it("uploads and independently recovers linked page/root bytes before reporting catalog completion", async () => {
    const h = harness();
    expect(await h.run()).toMatchObject({
      state: "catalog-verified",
      position: 1,
    });
    expect(await h.run()).toMatchObject({
      state: "catalog-verified",
      position: 0,
    });
    expect(await h.run()).toMatchObject({
      state: "catalog-complete",
      generationId,
    });
    expect(h.posts()).toBe(2);
    expect(h.saved.size).toBe(2);
    for (const [objectId, bytes] of h.saved) {
      const source = h.sources.get(objectId)!;
      expect(await crypto.recoverSummary(bytes)).toEqual({
        bytes: source.length,
        sha256: hash(source),
      });
    }
    expect(h.ports.abandon).not.toHaveBeenCalled();
  });
  it("reconciles a lost reservation without uploading new ciphertext under the reserved identity", async () => {
    const h = harness(),
      reserve = h.ports.reserve.getMockImplementation()!;
    h.ports.reserve.mockImplementationOnce(async (...args) => {
      await reserve(...args);
      throw new Error("synthetic lost reservation");
    });
    await expect(h.run()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const old = catalogWorkSchema.parse(h.current());
    expect(h.posts()).toBe(0);
    expect(await h.run()).toMatchObject({
      state: "catalog-abandoned",
      id: old.id,
    });
    expect(catalogWorkSchema.parse(h.current()).id).not.toBe(old.id);
    expect(await h.run()).toMatchObject({
      state: "catalog-verified",
      position: 1,
    });
    expect(h.posts()).toBe(1);
    expect(h.receipts.get(old.id)?.state).toBe("catalog-abandoned");
  });
  it("verifies actual bytes after a lost upload acknowledgement without a repeated POST", async () => {
    const h = harness(),
      fetch = h.fetch.getMockImplementation()!;
    h.fetch.mockImplementationOnce(async (...args) => {
      await fetch(...args);
      throw new Error("synthetic lost upload");
    });
    expect(await h.run()).toMatchObject({ state: "catalog-verified" });
    expect(h.posts()).toBe(1);
    expect(h.ports.verify).toHaveBeenCalledOnce();
  });
  it("advances to the root after a lost committed verification reply", async () => {
    const h = harness(),
      verify = h.ports.verify.getMockImplementation()!;
    h.ports.verify.mockImplementationOnce(async (...args) => {
      await verify(...args);
      throw new Error("synthetic lost verification");
    });
    await expect(h.run()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(await h.run()).toMatchObject({
      state: "catalog-verified",
      position: 0,
    });
    expect(await h.run()).toMatchObject({ state: "catalog-complete" });
    expect(h.posts()).toBe(2);
  });
  it("retains reserved ciphertext across unknown inspection and resumes without re-encryption", async () => {
    const h = harness(),
      inspect = h.ports.storage.inspect;
    h.ports.storage.inspect = vi
      .fn()
      .mockRejectedValueOnce(platformError("transport_outcome_unknown"))
      .mockImplementation(inspect);
    await expect(h.run()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(catalogWorkSchema.parse(h.current()).state).toBe("catalog-reserved");
    expect(h.ports.abandon).not.toHaveBeenCalled();
    expect(await h.run()).toMatchObject({ state: "catalog-verified" });
    expect(h.posts()).toBe(1);
    expect(h.ports.reserve).toHaveBeenCalledOnce();
  });
  it("abandons proven corrupt bytes while preserving the old object identity", async () => {
    const h = harness(),
      fetch = h.fetch.getMockImplementation()!;
    h.fetch.mockImplementationOnce(async (...args) => {
      const result = await fetch(...args);
      for (const bytes of h.saved.values()) bytes[bytes.length - 1]! ^= 1;
      return result;
    });
    const result = await h.run();
    expect(result.state).toBe("catalog-abandoned");
    expect(h.saved.size).toBe(1);
    expect(h.posts()).toBe(1);
    expect(h.ports.verify).not.toHaveBeenCalled();
  });
  it("rejects bad prepared bytes and unexpected prepared-response states before reservation", async () => {
    for (const patch of [
      { plaintextSha256: "a".repeat(64) },
      { unexpected: true },
      {
        state: "catalog-verified",
        bytes: null,
        ciphertextBytes: 300,
        ciphertextSha256: "a".repeat(64),
      },
    ]) {
      const h = harness();
      h.ports.prepare.mockResolvedValueOnce({ ...h.current(), ...patch });
      await expect(h.run()).rejects.toMatchObject({ code: "invalid_input" });
      expect(h.posts()).toBe(0);
      expect(h.ports.reserve).not.toHaveBeenCalled();
    }
  });
  it("rejects mismatched reservation and verification receipts instead of confirming progress", async () => {
    const h = harness(),
      reserve = h.ports.reserve.getMockImplementation()!;
    h.ports.reserve.mockImplementationOnce(async (...args) => ({
      ...catalogWorkSchema.parse(await reserve(...args)),
      ciphertextSha256: "c".repeat(64),
    }));
    await expect(h.run()).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.posts()).toBe(0);
    const later = harness();
    later.ports.verify.mockImplementationOnce(async () => later.current());
    await expect(later.run()).rejects.toMatchObject({ code: "invalid_input" });
    expect(later.posts()).toBe(1);
  });
  it("refuses unknown inspection shapes without abandoning a reservation", async () => {
    const h = harness();
    h.ports.storage.inspect = vi.fn().mockResolvedValue({ state: "missing" });
    await expect(h.run()).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.ports.abandon).not.toHaveBeenCalled();
    expect(h.ports.verify).not.toHaveBeenCalled();
  });
  it("reconciles competing verification after an earlier absent observation", async () => {
    const h = harness();
    h.ports.storage.inspect = vi.fn().mockResolvedValue({ state: "absent" });
    h.ports.abandon.mockImplementationOnce((...args) =>
      h.ports.verify(...args),
    );
    expect(await h.run()).toEqual({ state: "reconcile-required" });
    expect(h.posts()).toBe(1);
  });
  it("keeps current authority refusals distinct and sanitizes unknown failures", async () => {
    for (const state of [
      "denied",
      "cancelled",
      "lease-lost",
      "data-required",
    ]) {
      const h = harness();
      h.ports.prepare.mockResolvedValueOnce({ state });
      expect(await h.run()).toEqual({ state });
      expect(h.posts()).toBe(0);
    }
    const known = harness();
    known.ports.prepare.mockRejectedValueOnce(platformError("recovery_memory"));
    await expect(known.run()).rejects.toMatchObject({
      code: "recovery_memory",
    });
    const unknown = harness();
    unknown.ports.prepare.mockRejectedValueOnce(new Error("synthetic detail"));
    await expect(unknown.run()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(
      runCatalogUploadStep({}, unknown.ports, unknown.controller.signal),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("interrupts before work and observes an uncooperative late failure without new operations", async () => {
    const before = harness();
    before.controller.abort();
    expect(await before.run()).toEqual({ state: "interrupted" });
    expect(before.ports.prepare).not.toHaveBeenCalled();
    const h = harness();
    let rejectLate: (error: Error) => void = () => {
      throw new Error("Synthetic deferred request not started");
    };
    h.ports.prepare.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectLate = reject;
        }),
    );
    const pending = h.run();
    h.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    rejectLate(new Error("synthetic late failure"));
    await Promise.resolve();
    await Promise.resolve();
    expect(h.ports.reserve).not.toHaveBeenCalled();
  });
  it("stops after cancellation during upload and keeps the durable reservation", async () => {
    const h = harness();
    h.ports.storage.upload = async () => {
      h.controller.abort();
    };
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(catalogWorkSchema.parse(h.current()).state).toBe("catalog-reserved");
    expect(h.ports.verify).not.toHaveBeenCalled();
    expect(h.ports.abandon).not.toHaveBeenCalled();
  });
});
