import { beforeAll, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { writePortableBudgetExport } from "../src/portable-budget-export.js";
import {
  createPortableExportFixture,
  prepareExportFixtureKey,
  recoverPortableExportFixture,
  exportFixtureId,
} from "../probes/portable-export-fixture.js";
import type { BackupExportRequest } from "@essential-budget/core/backup-export-metadata";
import type { RecoveryKeyMaterial } from "@essential-budget/core/recovery-keys";
let material: RecoveryKeyMaterial;
beforeAll(async () => {
  material = await prepareExportFixtureKey();
});
async function setup(fragments: 2 | 254 = 2, images = true) {
  const source = await createPortableExportFixture(material, fragments, images);
  const archive = new Map<string, Uint8Array>();
  const input = {
    ...source,
    async append(name: string, bytes: Uint8Array, signal: AbortSignal) {
      expect(signal.aborted).toBe(false);
      expect(archive.has(name)).toBe(false);
      archive.set(name, new Uint8Array(bytes));
    },
  };
  return { source, archive, input };
}
describe("held-generation portable budget export", () => {
  it("independently recovers exact captured rows, images and key from generated entries", async () => {
    const h = await setup();
    const result = await writePortableBudgetExport(h.input);
    expect(result).toMatchObject({ scope: "budget", currencyLocked: true });
    expect(result.contents).toEqual(h.source.manifest.contents);
    expect(await recoverPortableExportFixture(h.archive, h.source)).toEqual({
      entries: 8,
      pages: 1,
      parts: 5,
      images: 1,
    });
    for (const [id, bytes] of h.source.ciphertext)
      expect(h.archive.get(id + ".age")).toEqual(bytes);
    expect(h.source.owner.signal.aborted).toBe(false);
  });
  it("crosses reverse metadata and portable-page boundaries and recovers all 257 parts", async () => {
    const h = await setup(254);
    let requests = 0;
    const metadata = h.input.metadata;
    h.input.metadata = async (request) => {
      if (request.operation === "page") {
        expect(request.limit).toBe(256);
        requests++;
      }
      return metadata(request);
    };
    const result = await writePortableBudgetExport(h.input);
    expect(result.pageCount).toBe(2);
    expect(requests).toBe(2);
    expect(await recoverPortableExportFixture(h.archive, h.source)).toEqual({
      entries: 261,
      pages: 2,
      parts: 257,
      images: 1,
    });
  });
  it("recovers a generation without images", async () => {
    const h = await setup(2, false);
    const result = await writePortableBudgetExport(h.input);
    expect(result.imageCount).toBe(0);
    expect(await recoverPortableExportFixture(h.archive, h.source)).toEqual({
      entries: 6,
      pages: 1,
      parts: 3,
      images: 0,
    });
  });
  it("refuses an unavailable hold at either metadata stage", async () => {
    for (const operation of ["context", "page"] as const) {
      const h = await setup();
      await expect(
        writePortableBudgetExport({
          ...h.input,
          metadata: async (request) =>
            request.operation === operation
              ? { state: "download-unavailable" }
              : h.input.metadata(request),
        }),
      ).rejects.toEqual(platformError("file_unavailable"));
      expect(h.archive.has("manifest.age")).toBe(false);
    }
  });
  it("binds projected context to the captured hold before any archive write", async () => {
    for (const patch of [
      { sourceId: exportFixtureId(99) },
      { capturedAt: "2026-11-01T11:59:00.000Z" },
      { byteCount: 9999 },
      { key: { ...material, encryptedIdentity: undefined } },
    ]) {
      const h = await setup();
      await expect(
        writePortableBudgetExport({
          ...h.input,
          metadata: async () => ({
            state: "export-context",
            downloadId: h.source.held.lease.downloadId,
            manifest: { ...h.source.manifest, ...patch },
          }),
        }),
      ).rejects.toEqual(platformError("recovery_invalid"));
      expect(h.archive.size).toBe(0);
    }
  });
  it("verifies the actual encrypted identity bytes before emitting key.age", async () => {
    const h = await setup();
    h.source.manifest.key.identitySha256 = "0".repeat(64);
    const held = {
      ...h.source.held,
      lease: {
        ...h.source.held.lease,
        material: { ...material, identitySha256: "0".repeat(64) },
      },
    };
    await expect(
      writePortableBudgetExport({ ...h.input, held }),
    ).rejects.toEqual(platformError("recovery_invalid"));
    expect(h.archive.size).toBe(0);
  });
  it("rejects malformed reverse pages and incomplete exact source accounting", async () => {
    for (const kind of [
      "order",
      "generation",
      "rows",
      "offset",
      "total",
    ] as const) {
      const h = await setup();
      const metadata = async (request: BackupExportRequest) => {
        const reply = await h.source.metadata(request);
        if (reply.state !== "export-page" || !("entries" in reply))
          return reply;
        if (kind === "generation")
          return { ...reply, generationId: exportFixtureId(999) };
        const entries = structuredClone(reply.entries);
        const data = entries.find((entry) => entry.kind === "data")!;
        if (data.kind !== "data") throw new Error("Missing synthetic data");
        if (kind === "order") entries.reverse();
        if (kind === "rows") data.rows = 2;
        if (kind === "offset") data.offset = 1;
        if (kind === "total") entries.pop();
        return { ...reply, entries };
      };
      await expect(
        writePortableBudgetExport({ ...h.input, metadata }),
      ).rejects.toEqual(platformError("recovery_invalid"));
      expect(h.archive.has("manifest.age")).toBe(false);
    }
  });
  it("refuses changed captured image and encrypted data bytes", async () => {
    for (const target of ["image", "data"] as const) {
      const h = await setup();
      await expect(
        writePortableBudgetExport({
          ...h.input,
          download: async (reference) => {
            const bytes = await h.source.download(reference);
            if ("operation" in reference === (target === "image"))
              bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
            return bytes;
          },
        }),
      ).rejects.toEqual(platformError("recovery_invalid"));
      expect(h.archive.has("manifest.age")).toBe(false);
    }
  });
  it("validates generated identities and page-local collisions", async () => {
    for (const createId of [() => "../foreign", () => exportFixtureId(10000)]) {
      const h = await setup();
      await expect(
        writePortableBudgetExport({ ...h.input, createId }),
      ).rejects.toEqual(platformError("recovery_invalid"));
      expect(h.archive.has("manifest.age")).toBe(false);
    }
  });
  it("cancels pending metadata without allowing late replies to write", async () => {
    const h = await setup();
    let release!: (value: unknown) => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = writePortableBudgetExport({
      ...h.input,
      metadata: () => {
        started();
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    });
    const assertion = expect(pending).rejects.toEqual(
      platformError("cancelled"),
    );
    await ready;
    h.source.owner.abort();
    await assertion;
    release({ state: "download-unavailable" });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.archive.size).toBe(0);
    await expect(writePortableBudgetExport(h.input)).rejects.toEqual(
      platformError("cancelled"),
    );
  });
  it("rechecks a revoked held generation after an awaited sink and preserves its failure", async () => {
    const h = await setup();
    let revoked = false,
      writes = 0;
    await expect(
      writePortableBudgetExport({
        ...h.input,
        held: {
          ...h.source.held,
          assertActive() {
            if (revoked) throw platformError("file_unavailable");
          },
        },
        append: async () => {
          writes++;
          revoked = true;
        },
      }),
    ).rejects.toEqual(platformError("file_unavailable"));
    expect(writes).toBe(1);
  });
  it("preserves known sink failures and sanitizes other errors without releasing caller ownership", async () => {
    for (const [error, code] of [
      [platformError("recovery_storage"), "recovery_storage"],
      [platformError("retry_later"), "retry_later"],
      [new RangeError("synthetic internal details"), "recovery_memory"],
      [new Error("synthetic internal details"), "recovery_invalid"],
    ] as const) {
      const h = await setup();
      let writes = 0;
      await expect(
        writePortableBudgetExport({
          ...h.input,
          append: async () => {
            writes++;
            throw error;
          },
        }),
      ).rejects.toEqual(platformError(code));
      expect(writes).toBe(1);
      expect(h.source.owner.signal.aborted).toBe(false);
    }
  });
  it("clears consumed downloads between parts and after verification failure", async () => {
    for (const corrupt of [false, true]) {
      const h = await setup(),
        received: Uint8Array[] = [];
      const run = writePortableBudgetExport({
        ...h.input,
        async download(reference) {
          for (const previous of received)
            expect(previous.every((byte) => byte === 0)).toBe(true);
          const bytes = await h.source.download(reference);
          if (corrupt) bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
          received.push(bytes);
          return bytes;
        },
      });
      if (corrupt)
        await expect(run).rejects.toEqual(platformError("recovery_invalid"));
      else {
        await run;
        await recoverPortableExportFixture(h.archive, h.source);
      }
      expect(received.length).toBeGreaterThan(0);
      expect(received.every((bytes) => bytes.every((byte) => byte === 0))).toBe(
        true,
      );
    }
  });
  it("clears a download that settles after export cancellation", async () => {
    const h = await setup();
    let resolve!: (bytes: Uint8Array) => void;
    const download = vi.fn(
      () =>
        new Promise<Uint8Array>((done) => {
          resolve = done;
        }),
    );
    const run = writePortableBudgetExport({ ...h.input, download }),
      checked = expect(run).rejects.toEqual(platformError("cancelled"));
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    h.source.owner.abort();
    await checked;
    const bytes = new Uint8Array([1, 2, 3]);
    resolve(bytes);
    await vi.waitFor(() => expect(bytes).toEqual(new Uint8Array(3)));
    expect(h.archive.has("manifest.age")).toBe(false);
  });
});
