import { captureArchiveJob } from "@essential-budget/core/archive-staging";
import {
  archiveJobDirectory,
  archiveStagingDirectory,
} from "@essential-budget/core/archive-job-files";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { openBrowserArchiveWriter } from "../src/browser-archive-writer.js";
import { openBrowserArchiveIndex } from "../src/browser-archive-index.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { verifyPortableArchive } from "../src/portable-archive-verify.js";
import { writePortableZipEntry } from "../src/portable-zip.js";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
import { scanPortableZip } from "../src/portable-zip-read.js";
import { delayedArchiveEnvironment } from "./archive-job-late-fixture.js";
import type {
  ArchiveJobDirectory,
  ArchiveJobEnvironment,
  ArchiveJobFile,
} from "../src/browser-archive-job-ports.js";

declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
declare function postMessage(value: unknown): void;
const environment: ArchiveJobEnvironment = {
  storage: navigator.storage,
  locks: navigator.locks,
  indexedDB,
};
const signal = () => new AbortController().signal;
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error("Writer fixture: " + message);
}
async function rejected(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    return platformErrorSchema.parse(error).code;
  }
  throw new Error("Writer fixture: expected failure");
}
async function assertAbsent(jobId: string) {
  const root = await environment.storage.getDirectory();
  const namespace = await root.getDirectoryHandle(archiveStagingDirectory);
  let absent = false;
  try {
    await namespace.getDirectoryHandle(archiveJobDirectory(jobId));
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      absent = true;
    else throw error;
  }
  check(absent, "owned directory absent");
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
function controlledEnvironment(
  kind: string,
  observed = { directoryBytes: 0, tailWrites: 0, maximumTailWrite: 0 },
): ArchiveJobEnvironment {
  let injected = false;
  const targetName = kind.endsWith("receipts")
    ? "receipts.bin"
    : kind.endsWith("directory")
      ? "directory.bin"
      : "archive.zip";
  function file(target: ArchiveJobFile, name: string): ArchiveJobFile {
    return {
      getFile: () => target.getFile(),
      async createSyncAccessHandle() {
        const native = await target.createSyncAccessHandle();
        let wrote = false;
        return {
          getSize: () => native.getSize(),
          read: (bytes, options) => native.read(bytes, options),
          flush: () => native.flush(),
          async write(bytes, options) {
            if (!injected && kind.startsWith("quota-") && name === targetName) {
              injected = true;
              throw new DOMException("Synthetic quota", "QuotaExceededError");
            }
            wrote = true;
            if (name === "archive.zip" && observed.directoryBytes > 0) {
              observed.tailWrites++;
              observed.maximumTailWrite = Math.max(
                observed.maximumTailWrite,
                bytes.length,
              );
            }
            return native.write(bytes, options);
          },
          async close() {
            if (name === "directory.bin" && wrote)
              observed.directoryBytes = await native.getSize();
            await native.close();
            if (
              !injected &&
              wrote &&
              (kind.startsWith("replace-") || kind.startsWith("tamper-")) &&
              name === targetName
            ) {
              injected = true;
              const extra = await target.createSyncAccessHandle();
              try {
                if (kind === "tamper-content") {
                  const parts: Uint8Array<ArrayBuffer>[] = [];
                  const entry = await writePortableZipEntry(
                    { name: "key.age", bytes: new Uint8Array([2]), offset: 0 },
                    async (chunk) => {
                      parts.push(chunk);
                    },
                    signal(),
                  );
                  parts.push(
                    entry.central,
                    encodePortableZipEnd({
                      entries: 1,
                      offset: entry.localBytes,
                      bytes: entry.central.length,
                    }),
                  );
                  check(
                    parts.reduce((n, part) => n + part.length, 0) ===
                      (await extra.getSize()),
                    "replacement retains exact ZIP size",
                  );
                  let at = 0;
                  for (const part of parts) {
                    check(
                      (await extra.write(part, { at })) === part.length,
                      "actual replacement write",
                    );
                    at += part.length;
                  }
                } else {
                  const at =
                    kind === "tamper-receipts" ? 49 : await extra.getSize();
                  const bytes =
                    kind === "tamper-receipts"
                      ? new Uint8Array(32)
                      : new Uint8Array([99]);
                  check(
                    (await extra.write(bytes, { at })) === bytes.length,
                    "native interference write",
                  );
                }
                await extra.flush();
              } finally {
                await extra.close();
              }
            }
          },
        };
      },
    };
  }
  function directory(target: ArchiveJobDirectory): ArchiveJobDirectory {
    return {
      getDirectoryHandle: async (name, options) =>
        directory(await target.getDirectoryHandle(name, options)),
      getFileHandle: async (name, options) =>
        file(await target.getFileHandle(name, options), name),
      removeEntry: (name, options) => target.removeEntry(name, options),
      entries: () => target.entries(),
    };
  }
  return {
    ...environment,
    storage: {
      getDirectory: async () =>
        directory(await environment.storage.getDirectory()),
    },
  };
}
export async function executeArchiveWriterProbe(
  operation: string,
  runId: string,
): Promise<Record<string, unknown>> {
  const current = captureArchiveJob({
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
  const owner = new AbortController();
  if (operation === "writer-late-acquire") {
    const delayed = delayedArchiveEnvironment(environment, "acquire");
    const pending = rejected(() =>
      openBrowserArchiveWriter(delayed.environment, current, owner.signal),
    );
    await delayed.started;
    owner.abort();
    check((await pending) === "cancelled", "constructor cancellation");
    check(
      (await reclaimBrowserArchiveJob(environment, runId, signal())) === "busy",
      "late constructor retains actual lock",
    );
    postMessage({ state: "held", pending: true, actualEffect: true });
    return new Promise(() => {
      /* Parent terminates this dedicated Worker. */
    });
  }
  const kind = operation.slice(7),
    observed = { directoryBytes: 0, tailWrites: 0, maximumTailWrite: 0 },
    writer = await openBrowserArchiveWriter(
      controlledEnvironment(kind, observed),
      current,
      owner.signal,
    );
  try {
    if (kind === "many") {
      const total = 2600;
      for (let n = 0; n < total; n++)
        await writer.append(
          id(10000 + n) + ".age",
          new Uint8Array([n % 251]),
          signal(),
        );
      const completed = await writer.finish(signal());
      check(
        observed.directoryBytes > 262144 &&
          observed.tailWrites === 3 &&
          observed.maximumTailWrite === 262144,
        "directory crosses bounded copy window",
      );
      let recovered = 0;
      for await (const part of verifyPortableArchive({
        ...completed,
        signal: signal(),
      })) {
        const bytes = part.bytes;
        check(
          part.entry.name === id(10000 + recovered) + ".age" &&
            bytes.length === 1 &&
            bytes[0] === recovered % 251,
          "large directory entry recovery",
        );
        recovered++;
      }
      check(recovered === total, "large iterator fully drained");
      await completed.source.dispose();
      let cleanup: "complete" | "pending" | "foreign" = "pending",
        steps = 0;
      while (cleanup === "pending" && steps < 12) {
        cleanup = await writer.dispose();
        steps++;
      }
      check(
        cleanup === "complete" && steps === 11,
        "bounded multi-step index cleanup",
      );
      await assertAbsent(runId);
      return {
        state: "ok",
        entries: recovered,
        directoryCopies: 2,
        cleanupSteps: steps,
        cleanup: true,
      };
    }
    if (kind === "roundtrip") {
      const inputs = [
        { name: "key.age", bytes: new Uint8Array([7, 9]) },
        {
          name: id(10) + ".age",
          bytes: Uint8Array.from({ length: 262171 }, (_, n) => n % 251),
        },
        { name: "manifest.age", bytes: new Uint8Array([3, 1, 8]) },
      ];
      const firstBytes = new Uint8Array(inputs[0]!.bytes);
      const first = writer.append(inputs[0]!.name, firstBytes, signal());
      firstBytes.fill(0);
      check(
        (await rejected(() =>
          writer.append("manifest.age", new Uint8Array([1]), signal()),
        )) === "retry_later",
        "concurrent entry refused",
      );
      check(
        (await rejected(() => writer.finish(signal()))) === "retry_later",
        "concurrent finish refused",
      );
      await first;
      for (const input of inputs.slice(1))
        await writer.append(input.name, input.bytes, signal());
      const completed = await writer.finish(signal());
      check(
        completed.entries === 3 &&
          completed.byteLength === completed.source.byteLength,
        "finished counts",
      );
      check(
        (await rejected(() =>
          writer.append("key.age", new Uint8Array([1]), signal()),
        )) === "file_in_use",
        "sealed append refused",
      );
      check(
        (await rejected(() => writer.finish(signal()))) === "file_in_use",
        "second finish refused",
      );
      let recovered = 0;
      for await (const part of verifyPortableArchive({
        ...completed,
        signal: signal(),
      })) {
        const expected = inputs[recovered++],
          bytes = part.bytes;
        check(
          expected !== undefined &&
            expected.name === part.entry.name &&
            bytes.length === expected.bytes.length &&
            bytes.every((byte, n) => byte === expected.bytes[n]),
          "full actual archive readback",
        );
      }
      check(recovered === 3, "complete archive drained");
      await completed.source.dispose();
      check((await writer.dispose()) === "complete", "writer cleanup");
      await assertAbsent(runId);
      return { state: "ok", entries: recovered, bounded: true, cleanup: true };
    }
    if (kind === "duplicate") {
      await writer.append("key.age", new Uint8Array([1]), signal());
      await writer.append("key.age", new Uint8Array([2]), signal());
      const completed = await writer.finish(signal());
      const code = await rejected(async () => {
        for await (const part of verifyPortableArchive({
          ...completed,
          signal: signal(),
        }))
          check(part.bytes.length > 0, "duplicate scan yields bounded bytes");
      });
      check(
        code === "recovery_invalid",
        "provisional duplicate refused by full scan",
      );
      check(
        (await writer.dispose()) === "complete",
        "duplicate staging discarded",
      );
      await assertAbsent(runId);
      return { state: "ok", duplicateRefused: true, cleanup: true };
    }
    if (kind.startsWith("tamper-")) {
      await writer.append("key.age", new Uint8Array([1]), signal());
      const completed = await writer.finish(signal());
      let crcCount = 0;
      for await (const item of scanPortableZip({
        source: completed.source,
        reserveName: async () => true,
        signal: signal(),
      })) {
        const bytes = await item.read();
        check(
          bytes.length === 1 &&
            bytes[0] === (kind === "tamper-content" ? 2 : 1),
          "valid same-size archive passes independent CRC scan",
        );
        crcCount++;
      }
      check(crcCount === 1, "CRC iterator exhausted");
      check(
        (await rejected(async () => {
          for await (const part of verifyPortableArchive({
            ...completed,
            signal: signal(),
          }))
            check(part.bytes.length > 0, "verified part");
        })) === "recovery_invalid",
        "intended digest refuses valid ZIP or receipt replacement",
      );
      check(
        (await writer.dispose()) === "complete",
        "tampered staging discarded",
      );
      await assertAbsent(runId);
      return { state: "ok", refused: true, cleanup: true };
    }
    if (kind === "empty" || kind === "invalid") {
      const code = await rejected(() =>
        kind === "empty"
          ? writer.finish(signal())
          : writer.append("../key.age", new Uint8Array([1]), signal()),
      );
      check(code === "invalid_input", "invalid assembly refused");
    } else if (kind === "cancel") {
      await writer.append("key.age", new Uint8Array([1]), signal());
      owner.abort();
      check(
        (await rejected(() => writer.finish(signal()))) === "cancelled",
        "cancelled finish refused",
      );
      check(
        (await writer.dispose()) === "complete",
        "cancelled assembly cleaned",
      );
    } else if (kind.startsWith("quota-")) {
      check(
        (await rejected(() =>
          writer.append("key.age", new Uint8Array([1]), signal()),
        )) === "recovery_storage",
        "native quota classification preserved",
      );
    } else if (kind.startsWith("replace-")) {
      await writer.append("key.age", new Uint8Array([1]), signal());
      check(
        (await rejected(() => writer.finish(signal()))) === "recovery_failed",
        "changed sealed size refused",
      );
    } else throw new Error("Writer fixture: unknown operation");
    check(
      (await rejected(() =>
        writer.append("key.age", new Uint8Array([1]), signal()),
      )) === "cancelled",
      "failed job refuses later work",
    );
    await assertAbsent(runId);
    return { state: "ok", refused: true, cleanup: true };
  } finally {
    await writer.dispose();
  }
}
