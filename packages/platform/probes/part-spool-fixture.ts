import { captureArchiveJob } from "@essential-budget/core/archive-staging";
import {
  archiveStagingDirectory,
  archiveJobDirectory,
} from "@essential-budget/core/archive-job-files";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { openBrowserArchiveJob } from "../src/browser-archive-job.js";
import { openBrowserPartSpool } from "../src/browser-part-spool.js";
import { openBrowserArchiveIndex } from "../src/browser-archive-index.js";
import type {
  ArchiveJobDirectory,
  ArchiveJobEnvironment,
} from "../src/browser-archive-job-ports.js";
declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
const environment: ArchiveJobEnvironment = {
  storage: navigator.storage,
  locks: navigator.locks,
  indexedDB,
};
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error("Part spool fixture: " + message);
}
export function controlledSpoolEnvironment(
  kind: string,
  targetFile = "parts.bin",
): ArchiveJobEnvironment {
  const opened = new Map<string, number>();
  function directory(value: ArchiveJobDirectory): ArchiveJobDirectory {
    return {
      async getDirectoryHandle(name, options) {
        return directory(await value.getDirectoryHandle(name, options));
      },
      async getFileHandle(name, options) {
        const file = await value.getFileHandle(name, options);
        return {
          getFile: () => file.getFile(),
          async createSyncAccessHandle() {
            const native = await file.createSyncAccessHandle();
            const count = (opened.get(name) ?? 0) + 1;
            opened.set(name, count);
            let delayedClose: Promise<void> | undefined;
            return {
              getSize: () => native.getSize(),
              flush: () => native.flush(),
              close() {
                if (
                  name === targetFile &&
                  count === 2 &&
                  kind.startsWith("spool-late-reader-close")
                ) {
                  delayedClose ??= (async () => {
                    await native.close();
                    await new Promise<void>(() => {});
                  })();
                  return delayedClose;
                }
                return native.close();
              },
              async write(bytes, options) {
                if (name === targetFile && kind === "spool-quota")
                  throw new DOMException(
                    "Synthetic quota",
                    "QuotaExceededError",
                  );
                return native.write(bytes, options);
              },
              async read(bytes, options) {
                const read = await native.read(bytes, options);
                if (name === targetFile && kind === "spool-tamper" && read > 4)
                  bytes[0] = bytes[0]! ^ 1;
                if (
                  name === targetFile &&
                  kind === "spool-late-reader-close-tamper" &&
                  options.at > 0 &&
                  read > 4
                )
                  bytes[0] = bytes[0]! ^ 1;
                return read;
              },
            };
          },
        };
      },
      removeEntry: (name, options) => value.removeEntry(name, options),
      entries: () => value.entries(),
    };
  }
  return {
    ...environment,
    storage: {
      async getDirectory() {
        return directory(await environment.storage.getDirectory());
      },
    },
  };
}
export async function executePartSpoolProbe(operation: string, runId: string) {
  const owner = new AbortController(),
    metadata = captureArchiveJob({
      id: runId,
      owner: {
        connectionId: id(2),
        generation: 1,
        mode: "hosted",
        instanceId: id(3),
        userId: id(4),
      },
      createdAt: 1000,
      state: "active",
    });
  const job = await openBrowserArchiveJob(
    controlledSpoolEnvironment(operation),
    metadata,
    owner.signal,
  );
  let spool: Awaited<ReturnType<typeof openBrowserPartSpool>> | undefined;
  const part = {
    kind: "data",
    id: id(5),
    entity: "user-settings",
    offset: 0,
    rows: 1,
    plaintextBytes: 2,
    plaintextSha256: "a".repeat(64),
    ciphertextBytes: 202,
    ciphertextSha256: "b".repeat(64),
  };
  let result: Record<string, unknown>;
  try {
    spool = await openBrowserPartSpool(job, id(6));
    let phase = "append";
    try {
      await spool.append(Array.from({ length: 256 }, () => ({ ...part })));
      await spool.append([{ ...part, id: id(7) }]);
      if (operation === "spool-cancel") owner.abort();
      phase = "seal";
      check((await spool.seal()) === 2, "exact batch count");
      phase = "read";
      const last = await spool.next(),
        first = await spool.next();
      check(
        last?.position === 2 &&
          last.parts.length === 1 &&
          last.parts[0]?.id === id(7),
        "last batch",
      );
      check(first?.position === 1 && first.parts.length === 256, "first batch");
      check((await spool.next()) === null, "complete exhaustion");
      check(operation === "spool-roundtrip", "expected rejection");
      result = { state: "ok", batches: 2, parts: 257, cleanup: true };
    } catch (error) {
      const code = platformErrorSchema.parse(error).code;
      check(
        phase ===
          (operation === "spool-quota"
            ? "append"
            : operation === "spool-cancel"
              ? "seal"
              : "read"),
        "expected failure boundary",
      );
      check(
        code ===
          (operation === "spool-quota"
            ? "recovery_storage"
            : operation === "spool-cancel"
              ? "cancelled"
              : "recovery_invalid"),
        "specific refusal",
      );
      check(operation !== "spool-roundtrip", "successful round trip required");
      result = { state: "ok", refused: true, cleanup: true };
    }
  } finally {
    try {
      await spool?.dispose();
    } finally {
      check((await job.dispose()) === "complete", "owned cleanup");
    }
  }
  const namespace = await (
    await environment.storage.getDirectory()
  ).getDirectoryHandle(archiveStagingDirectory);
  let absent = false;
  try {
    await namespace.getDirectoryHandle(archiveJobDirectory(runId));
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      absent = true;
    else throw error;
  }
  check(absent, "directory absent");
  const index = await openBrowserArchiveIndex(
    indexedDB,
    new AbortController().signal,
  );
  try {
    check(
      (await index.read(runId, new AbortController().signal)) === null,
      "metadata absent",
    );
  } finally {
    index.dispose();
  }
  return result;
}
