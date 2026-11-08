import {
  openBrowserArchiveSelection,
  type ArchiveSelectionEnvironment,
} from "../src/browser-archive-selection.js";
import type {
  ArchiveJobDirectory,
  ArchiveJobFile,
} from "../src/browser-archive-job-ports.js";
import {
  archiveJobDirectory,
  archiveStagingDirectory,
} from "@essential-budget/core/archive-job-files";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { openBrowserArchiveIndex } from "../src/browser-archive-index.js";

declare const navigator: Pick<ArchiveSelectionEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveSelectionEnvironment["indexedDB"];
declare const FileReader: {
  new (): ReturnType<ArchiveSelectionEnvironment["createReader"]>;
};
const environment: ArchiveSelectionEnvironment = {
  storage: navigator.storage,
  locks: navigator.locks,
  indexedDB,
  createReader: () => new FileReader(),
};
const signal = () => new AbortController().signal;
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
function check(value: boolean, message: string): asserts value {
  if (!value) throw new Error("Selection fixture: " + message);
}
export async function assertArchiveSelectionAbsent(jobId: string) {
  const root = await navigator.storage.getDirectory();
  try {
    const namespace = await root.getDirectoryHandle(archiveStagingDirectory);
    await namespace.getDirectoryHandle(archiveJobDirectory(jobId));
    throw new Error("Selection fixture: owned directory remains");
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError"))
      throw error;
  }
  const index = await openBrowserArchiveIndex(indexedDB, signal());
  try {
    check(
      (await index.read(jobId, signal())) === null,
      "owned metadata absent",
    );
  } finally {
    index.dispose();
  }
}
function controlled(
  kind: string,
  observed: {
    reads: number;
    maximumRead: number;
    writes: number;
    injected: boolean;
  },
): ArchiveSelectionEnvironment {
  function wrapFile(file: ArchiveJobFile, name: string): ArchiveJobFile {
    return {
      getFile: () => file.getFile(),
      async createSyncAccessHandle() {
        const native = await file.createSyncAccessHandle();
        let wrote = false;
        return {
          getSize: () => native.getSize(),
          read: (bytes, at) => native.read(bytes, at),
          flush: () => native.flush(),
          write(bytes, at) {
            const target = kind.endsWith("receipts")
              ? "receipts.bin"
              : "archive.zip";
            if (
              name === target &&
              kind.startsWith("quota-") &&
              !observed.injected
            ) {
              observed.injected = true;
              throw new DOMException("Synthetic quota", "QuotaExceededError");
            }
            wrote = true;
            if (name === "archive.zip") {
              observed.writes++;
              if (kind === "zero") return 0;
              if (kind === "partial")
                return native.write(
                  bytes.subarray(0, Math.min(bytes.length, 32771)),
                  at,
                );
            }
            return native.write(bytes, at);
          },
          async close() {
            await native.close();
            const target = kind.endsWith("receipts")
              ? "receipts.bin"
              : "archive.zip";
            if (
              !observed.injected &&
              wrote &&
              name === target &&
              (kind.startsWith("tamper-") || kind.startsWith("grow-"))
            ) {
              observed.injected = true;
              const changed = await file.createSyncAccessHandle();
              try {
                await changed.write(new Uint8Array([255]), {
                  at: kind.startsWith("grow-") ? await changed.getSize() : 0,
                });
                await changed.flush();
              } finally {
                await changed.close();
              }
            }
          },
        };
      },
    };
  }
  function directory(value: ArchiveJobDirectory): ArchiveJobDirectory {
    return {
      getDirectoryHandle: async (name, options) =>
        directory(await value.getDirectoryHandle(name, options)),
      getFileHandle: async (name, options) =>
        wrapFile(await value.getFileHandle(name, options), name),
      removeEntry: (name, options) => value.removeEntry(name, options),
      entries: () => value.entries(),
    };
  }
  return {
    ...environment,
    storage: {
      getDirectory: async () =>
        directory(await navigator.storage.getDirectory()),
      estimate: () =>
        kind === "headroom"
          ? Promise.resolve({ quota: 1, usage: 0 })
          : kind === "unknown"
            ? Promise.resolve(null)
            : navigator.storage.estimate(),
    },
    createReader() {
      const reader = new FileReader(),
        read = reader.readAsArrayBuffer.bind(reader);
      reader.readAsArrayBuffer = (blob) => {
        observed.reads++;
        observed.maximumRead = Math.max(observed.maximumRead, blob.size);
        if (kind !== "read-timeout") read(blob);
      };
      return reader;
    },
  };
}

export async function executeArchiveSelectionProbe(
  kind: string,
  runId: string,
) {
  const root = await navigator.storage.getDirectory(),
    parent = await root.getDirectoryHandle("eb-archive-storage-fixture", {
      create: true,
    }),
    directory = await parent.getDirectoryHandle(runId, { create: true }),
    native = await directory.getFileHandle("selected.zip", { create: true });
  const bytes = new Uint8Array(262147);
  for (let n = 0; n < bytes.length; n++) bytes[n] = n % 251;
  const input = await native.createSyncAccessHandle();
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = await input.write(bytes.subarray(offset), { at: offset });
      check(count > 0, "native fixture write progress");
      offset += count;
    }
    await input.flush();
  } finally {
    await input.close();
  }
  const file = await native.getFile();
  check(file instanceof File, "actual selected File");
  const owner = new AbortController(),
    observed = { reads: 0, maximumRead: 0, writes: 0, injected: false };
  const progress: { phase: string; bytes: number; total: number }[] = [];
  let selected:
    Awaited<ReturnType<typeof openBrowserArchiveSelection>> | undefined;
  let code: string | undefined;
  try {
    try {
      selected = await openBrowserArchiveSelection(
        controlled(kind, observed),
        {
          id: runId,
          owner: {
            connectionId: id(1),
            mode: "hosted",
            instanceId: id(2),
            userId: id(3),
            generation: 1,
          },
          createdAt: 1000,
          state: "active",
        },
        file,
        owner.signal,
        (value) => {
          progress.push(value);
          if (
            value.bytes > 0 &&
            ((kind === "cancel-copy" && value.phase === "copying") ||
              (kind === "cancel-verify" && value.phase === "verifying"))
          )
            owner.abort();
        },
      );
      const replacement = await native.createSyncAccessHandle();
      try {
        await replacement.write(new Uint8Array([255]), { at: 0 });
        await replacement.flush();
      } finally {
        await replacement.close();
      }
      const recovered = await selected.source.read(
        { offset: 0, length: bytes.length },
        signal(),
      );
      check(
        recovered instanceof Uint8Array &&
          bytes.every((byte, n) => byte === recovered[n]),
        "immutable exact copied bytes",
      );
      check(
        selected.byteLength === bytes.length && progress.length === 6,
        "complete copy and verification progress",
      );
      check(
        observed.reads === 2 && observed.maximumRead === 262144,
        "bounded native selection reads",
      );
      owner.abort();
      try {
        await selected.source.read({ offset: 0, length: 1 }, signal());
        throw new Error("Selection fixture: cancelled source accepted");
      } catch (error) {
        check(
          platformErrorSchema.parse(error).code === "cancelled",
          "session invalidation",
        );
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Selection fixture: ")
      )
        throw error;
      code = platformErrorSchema.parse(error).code;
    }
  } finally {
    if (selected) {
      let cleanup: string = "pending";
      for (let n = 0; n < 8 && cleanup === "pending"; n++)
        cleanup = await selected.dispose();
      check(cleanup === "complete", "owned staging cleanup");
    }
    await directory.removeEntry("selected.zip");
    await parent.removeEntry(runId);
    await assertArchiveSelectionAbsent(runId);
  }
  return {
    state: "ok",
    code: code ?? "verified",
    ...observed,
    progress,
    cleanup: true,
  };
}
