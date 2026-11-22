import { executePersonalExportProbe } from "./personal-export-browser-fixture.js";
import { executeReportEncryptionProbe } from "./report-encryption-fixture.js";
import { executeReportArchiveProbe } from "./report-archive-fixture.js";
import { executePortableExportProbe } from "./portable-export-browser-fixture.js";
import { executePartSpoolProbe } from "./part-spool-fixture.js";
import { executeArchiveSelectionProbe } from "./archive-selection-fixture.js";
import { executeArchiveCatalogProbe } from "./archive-catalog-fixture.js";
import { executeArchiveWriterProbe } from "./archive-writer-fixture.js";
import { executeArchiveJobProbe } from "./archive-job-fixture.js";
import { executeArchiveIndexProbe } from "./archive-index-fixture.js";
import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
import { evaluateArchiveStorage } from "@essential-budget/core/archive-storage";
import {
  openBrowserArchiveAccess,
  type ArchiveFileAccessHandle,
} from "../src/browser-archive-access.js";
import {
  openBrowserArchiveSource,
  type ArchiveReadAccessHandle,
} from "../src/browser-archive-source.js";
import { writePortableZipEntry } from "../src/portable-zip.js";
import { scanPortableZip } from "../src/portable-zip-read.js";

interface FileHandle {
  createSyncAccessHandle(): Promise<
    ArchiveFileAccessHandle & ArchiveReadAccessHandle
  >;
  getFile(): Promise<File>;
}
interface Directory {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<Directory>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}
interface Storage {
  getDirectory(): Promise<Directory>;
  estimate?: () => Promise<unknown>;
}
interface Locks {
  request<T>(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: object | null) => Promise<T>,
  ): Promise<T>;
}
declare const self: {
  navigator: { storage?: Storage; locks?: Locks };
  postMessage(value: unknown): void;
  addEventListener(
    type: "message",
    callback: (event: { data: unknown }) => void,
    options: { once: true },
  ): void;
  close(): void;
};
const requestSchema = z.strictObject({
  runId: uuidSchema,
  operation: z.enum([
    "report-archive-roundtrip",
    "report-archive-cancel",
    "report-archive-stage-quota",
    "report-archive-zip-quota",
    "report-archive-readback-tamper",
    "report-archive-late-close",
    "report-archive-late-close-tamper",
    "report-stream-roundtrip",
    "report-stream-cancel",
    "personal-export-owner",
    "personal-export-many",
    "personal-export-cancel",
    "personal-export-spool-quota",
    "personal-export-archive-quota",
    "spool-roundtrip",
    "spool-tamper",
    "spool-quota",
    "spool-cancel",
    "selection-roundtrip",
    "selection-partial",
    "selection-zero",
    "selection-unknown",
    "selection-headroom",
    "selection-tamper-archive",
    "selection-tamper-receipts",
    "selection-grow-archive",
    "selection-grow-receipts",
    "selection-quota-archive",
    "selection-quota-receipts",
    "selection-cancel-copy",
    "selection-cancel-verify",
    "selection-read-timeout",
    "index-image-reservations",
    "index-entry-basic",
    "index-entry-concurrency",
    "index-entry-rollback",
    "index-entry-deadline",
    "index-entry-corrupt",
    "index-entry-cleanup",
    "catalog-roundtrip",
    "catalog-many",
    "catalog-missing",
    "catalog-duplicate",
    "catalog-trailing",
    "catalog-crc",
    "catalog-reuse",
    "catalog-cancel-scan",
    "catalog-cancel-read",
    "catalog-request-cancel",
    "catalog-concurrency",
    "roundtrip",
    "partial",
    "zero",
    "size",
    "abort",
    "snapshot",
    "quota",
    "hold",
    "reclaim",
    "sweep-late-remove",
    "export-owner",
    "export-owner-cancel",
    "export-roundtrip",
    "export-many",
    "export-collision",
    "export-cancel",
    "writer-many",
    "writer-roundtrip",
    "writer-duplicate",
    "writer-empty",
    "writer-invalid",
    "writer-cancel",
    "writer-quota-archive",
    "writer-quota-directory",
    "writer-quota-receipts",
    "writer-replace-receipts",
    "writer-tamper-content",
    "writer-tamper-receipts",
    "writer-replace-archive",
    "writer-replace-directory",
    "writer-late-acquire",
    "sweep-pages",
    "sweep-foreign",
    "sweep-pending",
    "sweep-cancel",
    "job-reservation",
    "job-paths",
    "job-late-file",
    "job-late-close",
    "job-roundtrip",
    "job-collision",
    "job-partial",
    "job-orphan",
    "job-lock-loss",
    "job-late-create",
    "job-late-acquire",
    "job-late-write",
    "job-late-flush",
    "job-late-remove",
    "job-hold",
    "job-reclaim",
    "job-foreign",
    "job-ownership",
    "job-cleanup-pages",
    "job-cancel",
    "job-version",
    "index-basic",
    "index-rollback",
    "index-concurrency",
    "index-cleanup",
    "index-pagination",
    "index-lifetime",
    "index-version",
    "index-blocked",
    "index-deadline",
  ]),
});
const digest = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
async function absent(root: Directory, name: string): Promise<boolean> {
  try {
    await root.getDirectoryHandle(name);
    return false;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      return true;
    throw error;
  }
}
async function expectedFailure(operation: () => Promise<unknown>) {
  try {
    await operation();
  } catch (error) {
    return platformErrorSchema.parse(error).code;
  }
  throw new Error("Expected synthetic failure");
}
let phase = "request";
async function execute(value: unknown) {
  const request = requestSchema.parse(value),
    storage = self.navigator.storage;
  if (request.operation.startsWith("report-stream-")) {
    phase = request.operation;
    return executeReportEncryptionProbe(request.operation);
  }
  if (request.operation.startsWith("report-archive-")) {
    phase = request.operation;
    return executeReportArchiveProbe(request.operation, request.runId);
  }
  if (request.operation.startsWith("catalog-")) {
    phase = request.operation;
    return executeArchiveCatalogProbe(
      request.operation.slice("catalog-".length),
      request.runId,
    );
  }
  if (request.operation.startsWith("personal-export-")) {
    phase = request.operation;
    return executePersonalExportProbe(request.operation, request.runId);
  }
  if (request.operation.startsWith("spool-")) {
    phase = request.operation;
    return executePartSpoolProbe(request.operation, request.runId);
  }
  if (request.operation.startsWith("selection-")) {
    phase = request.operation;
    return executeArchiveSelectionProbe(
      request.operation.slice("selection-".length),
      request.runId,
    );
  }
  if (request.operation.startsWith("export-")) {
    phase = request.operation;
    return executePortableExportProbe(request.operation, request.runId);
  }
  if (request.operation.startsWith("writer-")) {
    phase = request.operation;
    return executeArchiveWriterProbe(request.operation, request.runId);
  }
  if (
    request.operation.startsWith("job-") ||
    request.operation.startsWith("sweep-")
  ) {
    phase = request.operation;
    return executeArchiveJobProbe(request.operation, request.runId);
  }
  if (request.operation.startsWith("index-")) {
    phase = request.operation;
    return executeArchiveIndexProbe(request.operation, request.runId);
  }
  if (!storage || typeof storage.getDirectory !== "function")
    return { state: "unavailable" };
  phase = "origin-directory";
  const root = await (
    await storage.getDirectory()
  ).getDirectoryHandle("eb-archive-storage-fixture", { create: true });
  const lockName = "essential-budget:archive-fixture:" + request.runId;
  if (request.operation === "hold") {
    const locks = self.navigator.locks;
    if (!locks) return { state: "unavailable" };
    return locks.request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error("Fixture lock busy");
      phase = "job-directory";
      const directory = await root.getDirectoryHandle(request.runId, {
          create: true,
        }),
        file = await directory.getFileHandle("archive.zip", { create: true });
      const access = await openBrowserArchiveAccess(
        await file.createSyncAccessHandle(),
        new AbortController().signal,
      );
      await access.append(new Uint8Array([7]), new AbortController().signal);
      self.postMessage({ state: "held" });
      await new Promise<void>(() => {
        /* Hold the fixture lock until Worker termination. */
      });
      return { state: "unexpected" };
    });
  }
  if (request.operation === "reclaim") {
    const locks = self.navigator.locks;
    if (!locks) return { state: "unavailable" };
    return locks.request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock)
        return { state: "busy", present: !(await absent(root, request.runId)) };
      try {
        await root.removeEntry(request.runId, { recursive: true });
      } catch (error) {
        if (
          error instanceof DOMException &&
          error.name === "NoModificationAllowedError"
        )
          return { state: "retry" };
        throw error;
      }
      return { state: "ok", absent: await absent(root, request.runId) };
    });
  }
  phase = "job-directory";
  const directory = await root.getDirectoryHandle(request.runId, {
      create: true,
    }),
    file = await directory.getFileHandle("archive.zip", { create: true }),
    owner = new AbortController();
  let raw: ArchiveFileAccessHandle | undefined,
    access: Awaited<ReturnType<typeof openBrowserArchiveAccess>> | undefined,
    result: Record<string, unknown>;
  let cleanupConfirmed = true;
  const sources: Awaited<ReturnType<typeof openBrowserArchiveSource>>[] = [];
  async function openSource() {
    const value = await openBrowserArchiveSource(file, owner.signal);
    sources.push(value);
    return value;
  }
  try {
    phase = "access-handle";
    raw = await file.createSyncAccessHandle();
    const handle = raw;
    let writes = 0;
    const wrapped: ArchiveFileAccessHandle = {
      getSize: async () => {
        const size = await handle.getSize();
        return request.operation === "size" && writes ? size + 1 : size;
      },
      write: async (bytes, options) => {
        writes++;
        if (request.operation === "zero" && writes === 2) return 0;
        if (request.operation === "quota")
          throw new DOMException("Synthetic quota", "QuotaExceededError");
        return handle.write(
          request.operation === "partial" || request.operation === "zero"
            ? bytes.subarray(0, 13)
            : bytes,
          options,
        );
      },
      flush: () => handle.flush(),
      close: () => handle.close(),
    };
    phase = "open-access";
    access = await openBrowserArchiveAccess(wrapped, owner.signal);
    phase = request.operation;
    const current = access;
    if (request.operation === "roundtrip") {
      const parts = [
        { name: "key.age", bytes: new Uint8Array(300).fill(17) },
        {
          name: "00000000-0000-4000-8000-000000000001.age",
          bytes: new Uint8Array(300000).fill(29),
        },
        { name: "manifest.age", bytes: new Uint8Array(512).fill(39) },
      ];
      const central: Uint8Array[] = [];
      for (const part of parts) {
        const entry = await writePortableZipEntry(
          { ...part, offset: current.bytes },
          async (bytes) => {
            await current.append(bytes, owner.signal);
          },
          owner.signal,
        );
        central.push(entry.central);
      }
      const directoryOffset = current.bytes;
      for (const record of central) await current.append(record, owner.signal);
      await current.append(
        encodePortableZipEnd({
          entries: 3,
          offset: directoryOffset,
          bytes: current.bytes - directoryOffset,
        }),
        owner.signal,
      );
      await current.seal(owner.signal);
      const source = await openSource(),
        seen = new Set<string>();
      let recovered = 0;
      for await (const item of scanPortableZip({
        source,
        signal: owner.signal,
        async reserveName(name) {
          if (seen.has(name)) return false;
          seen.add(name);
          return true;
        },
      })) {
        const expected = parts[recovered];
        if (
          !expected ||
          item.entry.name !== expected.name ||
          (await digest(await item.read())) !== (await digest(expected.bytes))
        )
          throw new Error("Browser archive readback mismatch");
        recovered++;
      }
      result = {
        entries: recovered,
        archiveBytes: source.byteLength,
        capacity: evaluateArchiveStorage(
          storage.estimate ? await storage.estimate() : null,
          300812,
        ),
      };
    } else if (request.operation === "partial") {
      const bytes = new Uint8Array(47).fill(31);
      await current.append(bytes, owner.signal);
      await current.seal(owner.signal);
      const source = await openSource(),
        read = await source.read({ offset: 0, length: 47 }, owner.signal);
      if (
        !(read instanceof Uint8Array) ||
        (await digest(read)) !== (await digest(bytes))
      )
        throw new Error("Partial write mismatch");
      result = { bytes: source.byteLength, writes };
    } else if (request.operation === "abort") {
      owner.abort();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      let closed = false;
      try {
        await handle.getSize();
      } catch {
        closed = true;
      }
      result = {
        closed,
        code: await expectedFailure(() =>
          current.append(new Uint8Array([1]), new AbortController().signal),
        ),
      };
    } else if (request.operation === "snapshot") {
      await current.append(new Uint8Array([1]), owner.signal);
      await current.seal(owner.signal);
      const snapshot = await openSource();
      let replacementRefused = false;
      try {
        const unexpected = await file.createSyncAccessHandle();
        await unexpected.close();
      } catch (error) {
        if (
          error instanceof DOMException &&
          ["NoModificationAllowedError", "InvalidStateError"].includes(
            error.name,
          )
        )
          replacementRefused = true;
        else throw error;
      }
      if (!replacementRefused)
        throw new Error("Exclusive source lease bypassed");
      const original = await snapshot.read(
        { offset: 0, length: 1 },
        owner.signal,
      );
      if (!(original instanceof Uint8Array) || original[0] !== 1)
        throw new Error("Mutable File snapshot accepted");
      if ((await snapshot.dispose()) !== "confirmed")
        throw new Error("Unconfirmed source cleanup");
      raw = await file.createSyncAccessHandle();
      await raw.write(new Uint8Array([2]), { at: 0 });
      await raw.flush();
      await raw.close();
      const staleCode = await expectedFailure(() =>
        snapshot.read({ offset: 0, length: 1 }, owner.signal),
      );
      const fresh = await openSource(),
        read = await fresh.read({ offset: 0, length: 1 }, owner.signal);
      if (!(read instanceof Uint8Array) || read[0] !== 2)
        throw new Error("Fresh File mismatch");
      result = { snapshot: "original", replacementRefused, staleCode };
    } else {
      result = {
        code: await expectedFailure(() =>
          current.append(new Uint8Array(47).fill(31), owner.signal),
        ),
        partialBytes: (await file.getFile()).size,
      };
    }
  } finally {
    for (const source of sources) {
      try {
        if ((await source.dispose()) !== "confirmed") cleanupConfirmed = false;
      } catch {
        cleanupConfirmed = false;
      }
    }
    try {
      if (access && (await access.dispose()) !== "confirmed")
        cleanupConfirmed = false;
    } catch {
      cleanupConfirmed = false;
    }
    try {
      await raw?.close();
    } catch {
      cleanupConfirmed = false;
    }
    try {
      await root.removeEntry(request.runId, { recursive: true });
    } catch {
      cleanupConfirmed = false;
    }
  }
  if (!cleanupConfirmed || !(await absent(root, request.runId)))
    throw new Error("Owned browser fixture remains");
  return { state: "ok", ...result, cleanup: true };
}
self.addEventListener(
  "message",
  (event) => {
    void execute(event.data)
      .then((result) => self.postMessage(result))
      .catch((error: unknown) =>
        self.postMessage({
          state: "failed",
          phase,
          code: platformErrorSchema.safeParse(error).success
            ? platformErrorSchema.parse(error).code
            : error instanceof Error
              ? error.name
              : "unknown",
          reason:
            error instanceof Error &&
            (error.message.startsWith("Index fixture: ") ||
              error.message.startsWith("Job fixture: ") ||
              error.message.startsWith("Writer fixture: ") ||
              error.message.startsWith("Export fixture: ") ||
              error.message.startsWith("Selection fixture: ") ||
              error.message.startsWith("Catalog fixture: ") ||
              [
                "Mutable File snapshot accepted",
                "Fresh File mismatch",
                "Owned browser fixture remains",
                "Browser archive readback mismatch",
                "Partial write mismatch",
              ].includes(error.message))
              ? error.message
              : undefined,
        }),
      )
      .finally(() => self.close());
  },
  { once: true },
);
