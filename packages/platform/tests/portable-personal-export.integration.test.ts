import { personalExportRequestSchema } from "@essential-budget/core/personal-export";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import type { RecoveryKeyMaterial } from "@essential-budget/core/recovery-keys";
import { writePortablePersonalExport } from "../src/portable-personal-export.js";
import { createPortablePartSpool } from "../src/portable-part-spool.js";
import {
  createPersonalExportFixture,
  recoverPersonalExportFixture,
} from "../probes/personal-export-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixtureId as id,
} from "../probes/portable-export-fixture.js";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let material: RecoveryKeyMaterial;
beforeAll(async () => {
  material = await prepareExportFixtureKey();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function setup(
  options: Parameters<typeof createPersonalExportFixture>[1] = {},
) {
  const source = await createPersonalExportFixture(material, options),
    archive = new Map<string, Uint8Array>();
  let scratch = new Uint8Array(0);
  const spool = await createPortablePartSpool({
    generationId: source.held.capture.exportId,
    signal: source.owner.signal,
    storage: {
      async append(bytes, signal) {
        signal.throwIfAborted();
        const next = new Uint8Array(scratch.length + bytes.length);
        next.set(scratch);
        next.set(bytes, scratch.length);
        scratch = next;
      },
      async seal(signal) {
        signal.throwIfAborted();
        return {
          byteLength: scratch.length,
          async read(range, signal) {
            signal.throwIfAborted();
            return scratch.slice(range.offset, range.offset + range.length);
          },
        };
      },
    },
  });
  const input = {
    ...source,
    spool,
    async append(name: string, bytes: Uint8Array, signal: AbortSignal) {
      expect(signal.aborted).toBe(false);
      if (archive.has(name)) throw platformError("recovery_invalid");
      archive.set(name, bytes.slice());
    },
  };
  return {
    source,
    archive,
    input,
    spool,
    tamper() {
      scratch[0] = scratch[0]! ^ 1;
    },
    dispose() {
      spool.dispose();
      source.owner.abort();
    },
  };
}
describe("bounded held personal archive composition", () => {
  it("accepts the exact validated cursor after schema canonicalization", async () => {
    const source = await createPersonalExportFixture(material);
    const request = personalExportRequestSchema.parse(source.requests[0]);
    expect(await source.read(request, source.owner.signal)).toEqual(
      source.parts[0],
    );
    source.owner.abort();
  });
  it("independently recovers captured images, exact personal bytes and the passphrase key", async () => {
    const h = await setup();
    try {
      const result = await writePortablePersonalExport(h.input);
      expect(result).toMatchObject({
        scope: "personal-assets",
        pageCount: 1,
        partCount: 9,
        imageCount: 1,
      });
      expect(result.contents).toEqual(h.source.held.capture.contents);
      expect(await recoverPersonalExportFixture(h.archive, h.source)).toEqual({
        entries: 12,
        pages: 1,
        parts: 9,
        images: 1,
      });
      expect(h.source.owner.signal.aborted).toBe(false);
    } finally {
      h.dispose();
    }
  });
  for (const fragments of [256, 257])
    it(`recovers exact descriptor pages for ${fragments} fragments without images`, async () => {
      const h = await setup({ images: false, fragments });
      try {
        const result = await writePortablePersonalExport(h.input),
          pages = fragments === 256 ? 1 : 2;
        expect(result).toMatchObject({
          partCount: fragments,
          pageCount: pages,
          imageCount: 0,
        });
        expect(await recoverPersonalExportFixture(h.archive, h.source)).toEqual(
          {
            entries: 2 + pages + fragments,
            pages,
            parts: fragments,
            images: 0,
          },
        );
      } finally {
        h.dispose();
      }
    });
  it("refuses read identity, cursor, hash, offset and total mismatches before a root is emitted", async () => {
    for (const change of [
      { exportId: id(9) },
      { next: null },
      { sha256: "0".repeat(64) },
      { offset: 1 },
      { rows: 1 },
      { entity: "notification" },
    ]) {
      const h = await setup({ images: false });
      try {
        const read = h.input.read;
        h.input.read = async (...args) => ({
          ...((await read(...args)) as object),
          ...change,
        });
        await expect(
          writePortablePersonalExport(h.input),
        ).rejects.toBeDefined();
        expect(h.archive.has("manifest.age")).toBe(false);
      } finally {
        h.dispose();
      }
    }
  });
  it("refuses incomplete source accounting even after all reported fragments arrive", async () => {
    const h = await setup({ images: false });
    try {
      h.input.held = {
        ...h.input.held,
        capture: {
          ...h.input.held.capture,
          byteCount: h.input.held.capture.byteCount + 1,
        },
      };
      await expect(writePortablePersonalExport(h.input)).rejects.toMatchObject({
        code: "recovery_invalid",
      });
      expect(h.archive.has("manifest.age")).toBe(false);
    } finally {
      h.dispose();
    }
  });
  it("refuses foreign captured image metadata before requesting image bytes", async () => {
    const h = await setup({ imageFragments: 1 });
    try {
      const first = h.source.parts[0]!,
        text = atob(first.bytes).replace(id(2), id(9)),
        bytes = Uint8Array.from(text, (char) => char.charCodeAt(0));
      first.bytes = btoa(text);
      first.sha256 = await portableBytesSha256(bytes);
      const download = vi.fn(h.input.download);
      h.input.download = download;
      await expect(writePortablePersonalExport(h.input)).rejects.toMatchObject({
        code: "recovery_invalid",
      });
      expect(download).not.toHaveBeenCalled();
      expect(h.archive.has("manifest.age")).toBe(false);
    } finally {
      h.dispose();
    }
  });
  it("rejects modified image bytes and prevents a downloader from changing captured expectations", async () => {
    for (const mutateMetadata of [false, true]) {
      const h = await setup();
      let received: Uint8Array | undefined;
      try {
        h.input.download = async (reference) => {
          received = h.source.image.slice();
          received[received.length - 13] = received[received.length - 13]! ^ 1;
          if (mutateMetadata)
            reference.metadata.sha256 = await portableBytesSha256(received);
          return received;
        };
        await expect(
          writePortablePersonalExport(h.input),
        ).rejects.toMatchObject({ code: "recovery_invalid" });
        expect(received?.every((byte) => byte === 0)).toBe(true);
        expect(h.archive.has("manifest.age")).toBe(false);
      } finally {
        h.dispose();
      }
    }
  });
  it("refuses corrupt encrypted descriptor storage and changed page accounting", async () => {
    for (const change of ["cipher", "count", "position", "extra"] as const) {
      const h = await setup({ images: false });
      try {
        const seal = h.spool.seal,
          next = h.spool.next;
        h.input.spool = {
          ...h.spool,
          async seal(signal) {
            const count = await seal(signal);
            if (change === "cipher") h.tamper();
            return change === "count" ? count + 1 : count;
          },
          async next(signal) {
            const batch = await next(signal);
            if (change === "position" && batch)
              return { ...batch, position: 2 };
            if (change === "extra" && batch === null)
              return { generationId: id(1), position: 2, parts: [] };
            return batch;
          },
        };
        await expect(
          writePortablePersonalExport(h.input),
        ).rejects.toMatchObject({ code: "recovery_invalid" });
        expect(h.archive.has("manifest.age")).toBe(false);
      } finally {
        h.dispose();
      }
    }
  });
  it("preserves native write failures when storage first invalidates the composed signal", async () => {
    for (const port of ["archive", "spool"]) {
      const h = await setup({ images: false }),
        stopped = new AbortController();
      try {
        h.input.held = { ...h.input.held, signal: stopped.signal };
        const reject = async () => {
          stopped.abort();
          throw platformError("recovery_storage");
        };
        if (port === "archive") h.input.append = reject;
        else h.input.spool = { ...h.spool, append: reject };
        await expect(
          writePortablePersonalExport(h.input),
        ).rejects.toMatchObject({ code: "recovery_storage" });
        expect(h.archive.has("manifest.age")).toBe(false);
      } finally {
        h.dispose();
      }
    }
  });
  it("preserves concrete output failure and refuses duplicate archive identifiers", async () => {
    for (const failure of ["storage", "duplicate"] as const) {
      const h = await setup({ images: false });
      try {
        if (failure === "storage")
          h.input.append = async () => {
            throw platformError("recovery_storage");
          };
        else h.input.createId = () => id(10);
        await expect(
          writePortablePersonalExport(h.input),
        ).rejects.toMatchObject({
          code: failure === "storage" ? "recovery_storage" : "recovery_invalid",
        });
        expect(h.archive.has("manifest.age")).toBe(false);
      } finally {
        h.dispose();
      }
    }
  });
  it("cancels a pending image download and clears its late owned bytes", async () => {
    const h = await setup(),
      late = deferred<Uint8Array>();
    try {
      const download = vi.fn(() => late.promise);
      h.input.download = download;
      const checked = expect(
        writePortablePersonalExport(h.input),
      ).rejects.toMatchObject({ code: "cancelled" });
      await expect.poll(() => download.mock.calls.length).toBe(1);
      h.source.owner.abort();
      await checked;
      const bytes = h.source.image.slice();
      late.resolve(bytes);
      await expect.poll(() => bytes.every((byte) => byte === 0)).toBe(true);
      expect(h.archive.has("manifest.age")).toBe(false);
    } finally {
      h.dispose();
    }
  });
  it("bounds native append settlement and refuses late success after cancellation", async () => {
    for (const cancel of [false, true]) {
      const h = await setup({ images: false }),
        late = deferred<void>();
      try {
        vi.useFakeTimers();
        const append = vi.fn(
          async (_name: string, _bytes: Uint8Array, signal: AbortSignal) => {
            expect(signal.aborted).toBe(false);
            return late.promise;
          },
        );
        h.input.append = append;
        const checked = expect(
          writePortablePersonalExport(h.input),
        ).rejects.toMatchObject({ code: cancel ? "cancelled" : "retry_later" });
        await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(1));
        if (cancel) {
          h.source.owner.abort();
          late.resolve();
        } else await vi.advanceTimersByTimeAsync(10000);
        await checked;
        expect(append.mock.calls[0]![2].aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        expect(h.archive.size).toBe(0);
      } finally {
        h.dispose();
        vi.useRealTimers();
      }
    }
  });
  it("bounds a stalled source read and releases operation timers", async () => {
    const h = await setup({ images: false });
    try {
      vi.useFakeTimers();
      const read = vi.fn(() => new Promise<unknown>(() => {}));
      h.input.read = read;
      const checked = expect(
        writePortablePersonalExport(h.input),
      ).rejects.toMatchObject({ code: "retry_later" });
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(10000);
      await checked;
      expect(vi.getTimerCount()).toBe(0);
      expect(h.archive.has("manifest.age")).toBe(false);
    } finally {
      h.dispose();
    }
  });
  it("refuses a cancelled hold and mismatched recovery material before output", async () => {
    for (const cancel of [true, false]) {
      const h = await setup({ images: false });
      try {
        if (cancel) h.source.owner.abort();
        else h.input.material = { ...material, identitySha256: "0".repeat(64) };
        await expect(
          writePortablePersonalExport(h.input),
        ).rejects.toMatchObject({
          code: cancel ? "cancelled" : "recovery_invalid",
        });
        expect(h.archive.size).toBe(0);
      } finally {
        h.dispose();
      }
    }
  });
});
