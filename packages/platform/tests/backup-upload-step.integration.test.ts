import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import type { SnapshotUploadContext } from "@essential-budget/core/backup-upload-context";
import type { SnapshotUploadDescriptor } from "@essential-budget/core/backup-upload";
import { createPortableCryptoFixture } from "./portable-crypto-fixture.js";
import {
  runSnapshotUploadStep,
  type SnapshotUploadPorts,
} from "../src/server/backup-upload-step.js";
import { createHostedBackupStorage } from "../src/server/hosted-backup-storage.js";
const id = "00000000-0000-4000-8000-000000000001";
const claim = { jobId: id, claimToken: id, claimFence: 1 };
let crypto: Awaited<ReturnType<typeof createPortableCryptoFixture>>;
beforeAll(async () => {
  crypto = await createPortableCryptoFixture();
});
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
function reply(url: string, data: unknown, status = 200) {
  const response =
    data instanceof Uint8Array
      ? new Response(new Uint8Array(data).buffer, {
          headers: { "content-type": "application/octet-stream" },
        })
      : new Response(JSON.stringify(data), {
          status,
          headers: { "content-type": "application/json" },
        });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function harness() {
  const rows = [
    Buffer.from('{"locked":true}\n'),
    Buffer.from('{"name":"Synthetic"}\n'),
  ];
  const controller = new AbortController();
  const context: SnapshotUploadContext = {
    state: "upload-context",
    generationId: id,
    sourceId: id,
    sourceRevision: 0,
    currencyLocked: true,
    capturedAt: "2026-11-01T00:00:00.000Z",
    material: crypto.material,
    rowCount: 2,
    byteCount: rows[0]!.length + rows[1]!.length,
    imageCount: 0,
    contents: { "budget-guard": 1, budget: 1 },
    offsets: {},
    cursor: { row: 1, byte: 0 },
    partCount: 0,
    completedRows: 0,
    completedBytes: 0,
    pending: null,
  };
  const saved = new Map<string, Uint8Array>();
  const abandoned: SnapshotUploadDescriptor[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const key = url.slice(url.indexOf("eb-backups/") + 11);
    if (init.method === "POST") {
      if (!(init.body instanceof ArrayBuffer))
        throw new Error("Expected binary upload");
      expect(saved.has(key)).toBe(false);
      saved.set(key, new Uint8Array(init.body));
      return reply(url, { Key: "eb-backups/" + key });
    }
    const bytes = saved.get(key);
    return bytes === undefined
      ? reply(url, { code: "NoSuchKey" }, 404)
      : reply(url, bytes);
  });
  const storage = createHostedBackupStorage(
    {
      projectReference: "a".repeat(20),
      publishableKey: "sb_publishable_" + "p".repeat(32),
      secretKey: "sb_secret_" + "s".repeat(32),
      timeoutMs: 1000,
    },
    { fetch, now: () => 0 },
    controller.signal,
  );
  const read = vi.fn<SnapshotUploadPorts["read"]>(async (request) => {
    const row = request.cursor.row;
    const bytes = rows[row - 1]!;
    return {
      state: "snapshot-part",
      generationId: id,
      entity: row === 1 ? "budget-guard" : "budget",
      offset: 0,
      rows: 1,
      byteCount: bytes.length,
      bytes: bytes.toString("base64"),
      sha256: hash(bytes),
      recipient: crypto.material.recipient,
      next: row === 1 ? { row: 2, byte: 0 } : null,
    };
  });
  let sequence = 20;
  const reserve = vi.fn<SnapshotUploadPorts["reserve"]>(
    async (_, descriptor) => {
      expect(context.pending).toBeNull();
      context.pending = {
        position: context.partCount + 1,
        descriptor: structuredClone(descriptor),
      };
      return { state: "upload-reserved", ...context.pending };
    },
  );
  const verify = vi.fn<SnapshotUploadPorts["verify"]>(async (_, descriptor) => {
    expect(descriptor).toEqual(context.pending?.descriptor);
    const position = context.pending!.position;
    context.cursor = descriptor.next;
    context.partCount++;
    context.completedRows += descriptor.rows;
    context.completedBytes += descriptor.plaintextBytes;
    context.offsets[descriptor.entity] =
      descriptor.offset + descriptor.plaintextBytes;
    context.pending = null;
    return { state: "upload-verified", position, descriptor };
  });
  const abandon = vi.fn<SnapshotUploadPorts["abandon"]>(
    async (_, descriptor) => {
      expect(descriptor).toEqual(context.pending?.descriptor);
      const position = context.pending!.position;
      abandoned.push(descriptor);
      context.pending = null;
      return { state: "upload-abandoned", position, descriptor };
    },
  );
  const ports = {
    context: vi.fn<SnapshotUploadPorts["context"]>(async () =>
      structuredClone(context),
    ),
    read,
    reserve,
    verify,
    abandon,
    storage: { upload: vi.fn(storage.upload), inspect: vi.fn(storage.inspect) },
    newId: vi.fn(
      () => `00000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
    ),
  };
  return {
    ports,
    context,
    rows,
    saved,
    fetch,
    abandoned,
    controller,
    run: () => runSnapshotUploadStep(claim, ports, controller.signal),
  };
}
describe("bounded durable backup upload orchestration", () => {
  it("composes actual preparation, encryption, immutable transport and verified progress one part at a time", async () => {
    const h = harness();
    for (const row of h.rows) {
      const result = await h.run();
      expect(result.state).toBe("upload-verified");
      if (!("descriptor" in result)) throw new Error("Missing receipt");
      expect(
        await crypto.recoverSummary(
          h.saved.get(`${id}/${result.descriptor.id}.age`)!,
        ),
      ).toEqual({ bytes: row.length, sha256: hash(row) });
    }
    expect(await h.run()).toEqual({
      state: "data-complete",
      generationId: id,
      partCount: 2,
    });
    expect(h.ports.reserve).toHaveBeenCalledTimes(2);
    expect(h.ports.verify).toHaveBeenCalledTimes(2);
    expect(h.fetch.mock.calls.map(([, request]) => request.method)).toEqual([
      "POST",
      "GET",
      "POST",
      "GET",
    ]);
    expect(h.ports.abandon).not.toHaveBeenCalled();
    expect(h.context.completedBytes).toBe(h.context.byteCount);
  });
  it("reconciles a lost upload acknowledgement by readback without a second POST", async () => {
    const h = harness();
    const upload = h.ports.storage.upload.getMockImplementation()!;
    h.ports.storage.upload.mockImplementationOnce(async (...args) => {
      await upload(...args);
      throw new Error("lost reply");
    });
    expect((await h.run()).state).toBe("upload-verified");
    expect(h.ports.storage.upload).toHaveBeenCalledTimes(1);
    expect(h.fetch.mock.calls.map(([, request]) => request.method)).toEqual([
      "POST",
      "GET",
    ]);
    expect(h.context.partCount).toBe(1);
  });
  it("keeps uncertain reservation replies durable and abandons proven absence before creating a new identity", async () => {
    const h = harness();
    const reserve = h.ports.reserve.getMockImplementation()!;
    h.ports.reserve.mockImplementationOnce(async (...args) => {
      await reserve(...args);
      throw new Error("lost reservation reply");
    });
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    const old = h.context.pending!.descriptor.id;
    expect(h.ports.storage.upload).not.toHaveBeenCalled();
    expect((await h.run()).state).toBe("upload-abandoned");
    expect(h.ports.newId).toHaveBeenCalledTimes(1);
    expect(h.context.completedBytes).toBe(0);
    expect((await h.run()).state).toBe("upload-verified");
    expect(h.abandoned[0]!.id).toBe(old);
    expect(h.ports.verify.mock.calls[0]![1].id).not.toBe(old);
    expect(h.ports.storage.upload).toHaveBeenCalledTimes(1);
  });
  it("retains a stored pending object when readback is uncertain and verifies it on the next step", async () => {
    const h = harness();
    h.ports.storage.inspect.mockRejectedValueOnce(
      new DomainError("transport_outcome_unknown"),
    );
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(h.context.pending).not.toBeNull();
    expect(h.ports.abandon).not.toHaveBeenCalled();
    expect((await h.run()).state).toBe("upload-verified");
    expect(h.ports.storage.upload).toHaveBeenCalledTimes(1);
    expect(h.ports.read).toHaveBeenCalledTimes(2);
  });
  it("does not repeat a committed verification after its reply is lost", async () => {
    const h = harness();
    await h.run();
    const verify = h.ports.verify.getMockImplementation()!;
    h.ports.verify.mockImplementationOnce(async (...args) => {
      await verify(...args);
      throw new Error("lost commit reply");
    });
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(await h.run()).toEqual({
      state: "data-complete",
      generationId: id,
      partCount: 2,
    });
    expect(h.ports.storage.upload).toHaveBeenCalledTimes(2);
    expect(h.ports.verify).toHaveBeenCalledTimes(2);
  });
  it("abandons actual corrupt readback without advancing rows or bytes", async () => {
    const h = harness();
    const upload = h.ports.storage.upload.getMockImplementation()!;
    h.ports.storage.upload.mockImplementationOnce(async (...args) => {
      await upload(...args);
      for (const bytes of h.saved.values()) bytes[bytes.length - 1]! ^= 1;
    });
    expect((await h.run()).state).toBe("upload-abandoned");
    expect(h.context.completedBytes).toBe(0);
    expect(h.ports.verify).not.toHaveBeenCalled();
    expect(h.saved.size).toBe(1);
  });
  it("returns current authorization refusal without further work and refuses malformed context", async () => {
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
    ]) {
      const h = harness();
      h.ports.context.mockResolvedValueOnce({ state });
      expect(await h.run()).toEqual({ state });
      expect(h.ports.read).not.toHaveBeenCalled();
      expect(h.fetch).not.toHaveBeenCalled();
    }
    const h = harness();
    h.context.completedRows = 3;
    await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
    expect(h.ports.read).not.toHaveBeenCalled();
    await expect(
      runSnapshotUploadStep(null, h.ports, h.controller.signal),
    ).rejects.toEqual(platformError("invalid_input"));
  });
  it("rejects mismatched durable receipts and wrong verification evidence", async () => {
    for (const stage of ["reserve", "verify", "inspect"] as const) {
      const h = harness();
      if (stage === "inspect")
        h.ports.storage.inspect.mockResolvedValueOnce({
          state: "verified",
          ciphertextBytes: 201,
          ciphertextSha256: "a".repeat(64),
        });
      else
        h.ports[stage].mockImplementationOnce(async (_, descriptor) => ({
          state: stage === "reserve" ? "upload-reserved" : "upload-verified",
          position: 1,
          descriptor: { ...descriptor, ciphertextSha256: "c".repeat(64) },
        }));
      await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
      if (stage === "reserve") expect(h.fetch).not.toHaveBeenCalled();
      if (stage === "inspect") expect(h.ports.verify).not.toHaveBeenCalled();
    }
  });
  it("reconciles a competing pending reservation without uploading newly randomized ciphertext", async () => {
    const h = harness();
    h.ports.reserve.mockImplementationOnce(async (_, descriptor) => ({
      state: "upload-pending",
      position: 1,
      descriptor: { ...descriptor, id, ciphertextSha256: "c".repeat(64) },
    }));
    expect(await h.run()).toEqual({ state: "reconcile-required" });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("requires terminal receipts from verification and abandonment and reconciles competing verification", async () => {
    for (const operation of ["verify", "abandon"] as const) {
      const h = harness();
      if (operation === "abandon")
        h.ports.storage.inspect.mockResolvedValueOnce({ state: "absent" });
      h.ports[operation].mockImplementationOnce(async (_, descriptor) => ({
        state: "upload-reserved",
        position: 1,
        descriptor,
      }));
      await expect(h.run()).rejects.toEqual(platformError("invalid_input"));
    }
    const h = harness();
    h.ports.storage.inspect.mockResolvedValueOnce({ state: "absent" });
    h.ports.abandon.mockImplementationOnce(async (_, descriptor) => ({
      state: "upload-verified",
      position: 1,
      descriptor,
    }));
    expect(await h.run()).toEqual({ state: "reconcile-required" });
  });
  it("preserves read refusals and known failures without reserving or uploading", async () => {
    const h = harness();
    h.ports.read.mockResolvedValueOnce({ state: "lease-lost" });
    expect(await h.run()).toEqual({ state: "lease-lost" });
    expect(h.ports.reserve).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    h.ports.context.mockRejectedValueOnce(platformError("denied"));
    await expect(h.run()).rejects.toEqual(platformError("denied"));
    const bad = harness();
    bad.ports.newId.mockReturnValueOnce("bad");
    await expect(bad.run()).rejects.toEqual(platformError("invalid_input"));
    expect(bad.ports.reserve).not.toHaveBeenCalled();
  });
  it("never abandons an object for an unrecognized inspection state", async () => {
    const h = harness();
    await expect(
      runSnapshotUploadStep(
        claim,
        {
          ...h.ports,
          storage: {
            ...h.ports.storage,
            inspect: async () => ({ state: "unknown" }),
          },
        },
        h.controller.signal,
      ),
    ).rejects.toEqual(platformError("invalid_input"));
    expect(h.ports.abandon).not.toHaveBeenCalled();
    expect(h.context.pending).not.toBeNull();
  });
  it("keeps current authority checks effective after Storage work", async () => {
    const h = harness();
    h.ports.verify.mockResolvedValueOnce({ state: "denied" });
    expect(await h.run()).toEqual({ state: "denied" });
    expect(h.context.completedBytes).toBe(0);
    expect(h.context.pending).not.toBeNull();
  });
  it("interrupts before work and observes late context settlement without starting reads", async () => {
    const pre = harness();
    pre.controller.abort();
    expect(await pre.run()).toEqual({ state: "interrupted" });
    expect(pre.ports.context).not.toHaveBeenCalled();
    const h = harness();
    let reject!: (error: unknown) => void;
    h.ports.context.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const running = h.run();
    h.controller.abort();
    expect(await running).toEqual({ state: "interrupted" });
    reject(new Error("late synthetic failure"));
    await Promise.resolve();
    expect(h.ports.read).not.toHaveBeenCalled();
  });
  it("keeps an in-flight upload receipt after cancellation and never verifies it in the old scope", async () => {
    const h = harness();
    const upload = h.ports.storage.upload.getMockImplementation()!;
    h.ports.storage.upload.mockImplementationOnce(async (...args) => {
      await upload(...args);
      h.controller.abort();
    });
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(h.context.pending).not.toBeNull();
    expect(h.ports.storage.inspect).not.toHaveBeenCalled();
    expect(h.ports.verify).not.toHaveBeenCalled();
  });
});
