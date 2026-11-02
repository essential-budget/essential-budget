import {
  archiveJobDirectory,
  archiveJobLockName,
  archiveOwnerFile,
  archiveStagingDirectory,
  encodeArchiveJobOwner,
} from "@essential-budget/core/archive-job-files";
import { captureArchiveJob } from "@essential-budget/core/archive-staging";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
import { sweepBrowserArchiveJobs } from "../src/browser-archive-sweep.js";
import { openBrowserArchiveJob } from "../src/browser-archive-job.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { acquireBrowserArchiveLock } from "../src/browser-archive-lock.js";
import {
  archiveIndexDatabaseName,
  openBrowserArchiveIndex,
} from "../src/browser-archive-index.js";
import type {
  ArchiveJobDirectory,
  ArchiveJobEnvironment,
} from "../src/browser-archive-job-ports.js";
import { writePortableZipEntry } from "../src/portable-zip.js";
import { scanPortableZip } from "../src/portable-zip-read.js";
import { delayedArchiveEnvironment } from "./archive-job-late-fixture.js";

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
const job = (jobId: string, createdAt = 1000) =>
  captureArchiveJob({
    id: jobId,
    owner: {
      connectionId: id(2),
      generation: 1,
      mode: "hosted",
      instanceId: id(3),
      userId: id(4),
    },
    createdAt,
    state: "active",
  });
function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error("Job fixture: " + message);
}
async function rejected(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    return platformErrorSchema.parse(error).code;
  }
  throw new Error("Job fixture: expected failure");
}
async function namespace() {
  return (await environment.storage.getDirectory()).getDirectoryHandle(
    archiveStagingDirectory,
    { create: true },
  );
}
async function directory(jobId: string, create = false) {
  return (await namespace()).getDirectoryHandle(archiveJobDirectory(jobId), {
    create,
  });
}
async function filesAbsent(jobId: string) {
  try {
    await directory(jobId);
    return false;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      return true;
    throw error;
  }
}
async function readRow(jobId: string) {
  const index = await openBrowserArchiveIndex(indexedDB, signal());
  try {
    return await index.read(jobId, signal());
  } finally {
    index.dispose();
  }
}
async function assertAbsent(jobId: string) {
  check(await filesAbsent(jobId), "owned directory absent");
  check((await readRow(jobId)) === null, "owned metadata absent");
}
async function writeRaw(
  dir: ArchiveJobDirectory,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const handle = await (
    await dir.getFileHandle(name, { create: true })
  ).createSyncAccessHandle();
  try {
    check(
      (await handle.write(bytes, { at: 0 })) === bytes.length,
      "fixture write count",
    );
    check((await handle.getSize()) === bytes.length, "fixture file size");
    await handle.flush();
  } finally {
    await handle.close();
  }
}
async function readRaw(dir: ArchiveJobDirectory, name: string) {
  const value = await (await dir.getFileHandle(name)).getFile();
  check(value instanceof Blob, "native file");
  return new Uint8Array(await value.arrayBuffer());
}
async function seed(
  jobId: string,
  marker: "valid" | "partial" | "missing",
  metadata = true,
) {
  check(
    await filesAbsent(jobId),
    "seed preflight absence " +
      (jobId === id(920)
        ? "partial orphan"
        : jobId === id(921)
          ? "missing orphan"
          : "other"),
  );
  const current = job(jobId);
  if (metadata) {
    const index = await openBrowserArchiveIndex(indexedDB, signal());
    try {
      check(await index.register(current, signal()), "seed registration");
    } finally {
      index.dispose();
    }
  }
  const dir = await directory(jobId, true);
  if (marker !== "missing")
    await writeRaw(
      dir,
      archiveOwnerFile,
      marker === "valid"
        ? encodeArchiveJobOwner(current)
        : new Uint8Array([69, 66]),
    );
  return { current, dir };
}
async function hold(result: Record<string, unknown>): Promise<never> {
  postMessage(result);
  return new Promise(() => {
    /* Parent owns dedicated Worker termination. */
  });
}
async function reclaim(jobId: string) {
  return reclaimBrowserArchiveJob(environment, jobId, signal());
}
const digest = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");

export async function executeArchiveJobProbe(
  operation: string,
  runId: string,
): Promise<Record<string, unknown>> {
  const current = job(runId);
  if (operation.startsWith("sweep-")) {
    if (operation === "sweep-late-remove") {
      const seeded = await seed(runId, "valid");
      await writeRaw(seeded.dir, "archive.zip", new Uint8Array([1]));
      const delayed = delayedArchiveEnvironment(environment, "remove"),
        owner = new AbortController();
      const sweep = sweepBrowserArchiveJobs(delayed.environment, owner.signal),
        pending = rejected(() => sweep.next());
      await delayed.started;
      owner.abort();
      check(
        (await pending) === "cancelled",
        "no sweep progress after cancellation during cleanup",
      );
      check(
        (await reclaim(runId)) === "busy",
        "sweep retains uncertain removal ownership",
      );
      return hold({ state: "held", pending: true, actualEffect: true });
    }
    if (operation === "sweep-pages") {
      const index = await openBrowserArchiveIndex(indexedDB, signal());
      try {
        for (let n = 2000; n < 2065; n++)
          check(await index.register(job(id(n)), signal()), "sweep page seed");
      } finally {
        index.dispose();
      }
      await seed(runId, "valid", false);
      let completed = 0;
      for await (const result of sweepBrowserArchiveJobs(
        environment,
        signal(),
      )) {
        check(
          result.state === "complete" && result.jobId !== null,
          "indexed and orphan cleanup",
        );
        completed++;
      }
      check(completed === 66, "all metadata pages and orphan visited");
      for (let n = 2000; n < 2065; n++) await assertAbsent(id(n));
      await assertAbsent(runId);
      return { state: "ok", completed, cleanup: true };
    }
    if (operation === "sweep-foreign") {
      const live = await openBrowserArchiveJob(environment, current, signal());
      const unknown = await seed(id(2100), "missing", false),
        parent = await namespace();
      await writeRaw(parent, "unrelated.txt", new Uint8Array([9]));
      await writeRaw(
        parent,
        archiveJobDirectory(id(2102)),
        new Uint8Array([7]),
      );
      await writeRaw(unknown.dir, "foreign.txt", new Uint8Array([8]));
      const orphan = await seed(id(2101), "valid", false);
      const complete: string[] = [],
        busy: string[] = [];
      let foreign = 0;
      try {
        for await (const result of sweepBrowserArchiveJobs(
          environment,
          signal(),
        )) {
          if (result.state === "complete" && result.jobId)
            complete.push(result.jobId);
          else if (result.state === "busy" && result.jobId)
            busy.push(result.jobId);
          else if (result.state === "foreign") foreign++;
          else throw new Error("Job fixture: unexpected sweep result");
        }
        check(
          complete.join() === orphan.current.id &&
            busy.includes(runId) &&
            foreign === 3,
          "live and foreign work skipped without hiding orphan",
        );
        check(
          !live.signal.aborted &&
            (await readRaw(unknown.dir, "foreign.txt")).join() === "8" &&
            (await readRaw(parent, "unrelated.txt")).join() === "9",
          "foreign bytes and live owner preserved",
        );
        await assertAbsent(orphan.current.id);
      } finally {
        check(
          (await live.dispose()) === "complete",
          "live owner cleans itself",
        );
      }
      return {
        state: "ok",
        livePreserved: true,
        foreignPreserved: true,
        orphanRemoved: true,
      };
    }
    if (operation === "sweep-pending") {
      const seeded = await seed(runId, "valid"),
        index = await openBrowserArchiveIndex(indexedDB, signal());
      try {
        for (let n = 0; n < 257; n++)
          check(
            await index.reserve(
              seeded.current,
              id(3000 + n) + ".age",
              signal(),
            ),
            "sweep cleanup names",
          );
      } finally {
        index.dispose();
      }
      const first = [];
      for await (const result of sweepBrowserArchiveJobs(environment, signal()))
        first.push(result.state);
      check(first.join() === "pending", "sweep stops after one pending job");
      check(
        (await filesAbsent(runId)) &&
          (await readRow(runId))?.state === "cleanup",
        "pending names retain metadata",
      );
      const second = [];
      for await (const result of sweepBrowserArchiveJobs(environment, signal()))
        second.push(result.state);
      check(
        second.join() === "complete",
        "fresh sweep finishes remaining batch",
      );
      await assertAbsent(runId);
      return { state: "ok", bounded: true, cleanup: true };
    }
    if (operation === "sweep-cancel") {
      const index = await openBrowserArchiveIndex(indexedDB, signal());
      try {
        check(
          await index.register(job(id(4000)), signal()),
          "first cancellation seed",
        );
        check(
          await index.register(job(id(4001)), signal()),
          "second cancellation seed",
        );
      } finally {
        index.dispose();
      }
      const owner = new AbortController(),
        sweep = sweepBrowserArchiveJobs(environment, owner.signal);
      check(
        (await sweep.next()).value?.state === "complete",
        "first sweep progress",
      );
      owner.abort();
      check(
        (await rejected(() => sweep.next())) === "cancelled",
        "cancelled sweep stops",
      );
      check((await readRow(id(4001))) !== null, "unvisited job remains");
      const fresh = sweepBrowserArchiveJobs(environment, signal());
      check(
        (await fresh.next()).value?.state === "complete",
        "fresh sweep continues",
      );
      await fresh.return();
      await assertAbsent(id(4000));
      await assertAbsent(id(4001));
      await seed(id(4002), "missing", false);
      const directoryOwner = new AbortController(),
        directorySweep = sweepBrowserArchiveJobs(
          environment,
          directoryOwner.signal,
        );
      check(
        (await directorySweep.next()).value?.state === "foreign",
        "streamed foreign candidate",
      );
      directoryOwner.abort();
      check(
        (await rejected(() => directorySweep.next())) === "cancelled",
        "directory iteration cancelled",
      );
      const early = sweepBrowserArchiveJobs(environment, signal());
      check(
        (await early.next()).value?.state === "foreign",
        "fresh native iterator opens",
      );
      await early.return();
      check(
        !(await filesAbsent(id(4002))),
        "cancelled discovery preserves foreign directory",
      );
      return { state: "ok", cancelled: true, cleanup: true };
    }
    throw new Error("Job fixture: unknown sweep operation");
  }
  if (operation === "job-reclaim") {
    const state = await reclaim(runId);
    if (state === "complete") await assertAbsent(runId);
    return { state, absent: state === "complete" };
  }
  if (operation === "job-collision") {
    const foreign = await directory(runId, true),
      bytes = new Uint8Array([7, 9]);
    await writeRaw(foreign, "foreign.txt", bytes);
    check(
      (await rejected(() =>
        openBrowserArchiveJob(environment, current, signal()),
      )) === "file_in_use",
      "foreign directory refused",
    );
    check((await readRow(runId)) === null, "foreign directory not claimed");
    check(
      (await readRaw(foreign, "foreign.txt")).join() === bytes.join(),
      "foreign bytes unchanged",
    );
    const old = job(id(901), 999),
      index = await openBrowserArchiveIndex(indexedDB, signal());
    try {
      check(await index.register(old, signal()), "old metadata seeded");
    } finally {
      index.dispose();
    }
    check(
      (await rejected(() =>
        openBrowserArchiveJob(environment, job(old.id), signal()),
      )) === "retry_later",
      "metadata collision refused",
    );
    check(
      (await readRow(old.id))?.createdAt === 999 && (await filesAbsent(old.id)),
      "old metadata preserved without directory",
    );
    return { state: "ok", directoryPreserved: true, metadataPreserved: true };
  }
  if (operation === "job-partial" || operation === "job-orphan") {
    if (operation === "job-partial") {
      for (const [n, marker] of [
        [0, "partial"],
        [1, "missing"],
        [2, "valid"],
      ] as const) {
        const target = n === 0 ? runId : id(910 + n);
        await seed(target, marker);
        if (n === 2) {
          const parent = await namespace(),
            dir = await directory(target);
          await dir.removeEntry(archiveOwnerFile);
          await parent.removeEntry(archiveJobDirectory(target));
        }
        check(
          (await reclaim(target)) === "complete",
          "partial initialization reclaimed",
        );
        await assertAbsent(target);
      }
      return { state: "ok", partialRemoved: true, missingRemoved: true };
    }
    const orphan = await seed(runId, "valid", false);
    await writeRaw(orphan.dir, "archive.zip", new Uint8Array([1]));
    check((await reclaim(runId)) === "complete", "valid orphan reclaimed");
    await assertAbsent(runId);
    for (const [n, marker] of [
      [920, "partial"],
      [921, "missing"],
    ] as const) {
      await seed(id(n), marker, false);
      check((await reclaim(id(n))) === "foreign", "unproven orphan preserved");
      check(
        !(await filesAbsent(id(n))) && (await readRow(id(n))) === null,
        "unproven orphan not claimed",
      );
    }
    return { state: "ok", orphanRemoved: true, unprovenPreserved: true };
  }
  if (operation === "job-paths") {
    const seeded = await seed(runId, "valid");
    await seeded.dir.getDirectoryHandle("archive.zip", { create: true });
    check(
      (await reclaim(runId)) === "foreign",
      "known filename directory preserved",
    );
    check(
      (await readRaw(seeded.dir, archiveOwnerFile)).join() ===
        encodeArchiveJobOwner(current).join(),
      "marker preserved before foreign child",
    );
    await seeded.dir.removeEntry("archive.zip");
    check(
      (await reclaim(runId)) === "complete",
      "safe retry after fixture directory removal",
    );
    await assertAbsent(runId);
    for (const [n, bytes] of [
      [930, new Uint8Array(513)],
      [931, encodeArchiveJobOwner(job(id(999)))],
    ] as const) {
      const target = await seed(id(n), "missing");
      await writeRaw(target.dir, archiveOwnerFile, bytes);
      check(
        (await reclaim(id(n))) === "foreign",
        "oversized or wrong-path marker preserved",
      );
      check(
        (await readRaw(target.dir, archiveOwnerFile)).join() === bytes.join(),
        "foreign marker bytes preserved",
      );
      check(
        (await readRow(id(n))) !== null,
        "foreign marker metadata retained",
      );
    }
    const empty = await seed(id(932), "missing");
    await writeRaw(empty.dir, archiveOwnerFile, new Uint8Array());
    check(
      (await reclaim(id(932))) === "complete",
      "empty owned marker reclaimed",
    );
    await assertAbsent(id(932));
    return { state: "ok", foreignPathsPreserved: true, emptyRemoved: true };
  }
  if (operation === "job-lock-loss") {
    const lease = await acquireBrowserArchiveLock(
      environment.locks,
      runId,
      signal(),
    );
    check(lease !== null && lease.held, "initial actual lock held");
    const lost = new Promise<void>((resolve) =>
      lease.lost.addEventListener("abort", () => resolve(), { once: true }),
    );
    const native = navigator.locks as unknown as {
      request<T>(
        name: string,
        options: { steal: true },
        callback: (lock: object) => Promise<T>,
      ): Promise<T>;
    };
    try {
      await native.request(
        archiveJobLockName(runId),
        { steal: true },
        async () => {
          await lost;
          check(
            !lease.held && lease.signal.aborted && lease.lost.aborted,
            "native lock loss invalidates ownership",
          );
        },
      );
    } finally {
      lease.release();
    }
    return { state: "ok", ownershipInvalidated: true };
  }
  if (operation.startsWith("job-late-")) {
    const kind = operation.slice(9),
      owner = new AbortController();
    const delayed = delayedArchiveEnvironment(environment, kind);
    if (kind === "remove") {
      const seeded = await seed(runId, "valid");
      await writeRaw(seeded.dir, "archive.zip", new Uint8Array([1]));
      const pending = reclaimBrowserArchiveJob(
        delayed.environment,
        runId,
        owner.signal,
      );
      await delayed.started;
      owner.abort();
      check((await pending) === "pending", "uncertain removal remains pending");
    } else if (kind === "create") {
      const pending = rejected(() =>
        openBrowserArchiveJob(delayed.environment, current, owner.signal),
      );
      await delayed.started;
      owner.abort();
      check((await pending) === "cancelled", "uncertain creation cancelled");
    } else {
      const session = await openBrowserArchiveJob(
        delayed.environment,
        current,
        owner.signal,
      );
      let pending: Promise<string>;
      if (kind === "acquire" || kind === "file")
        pending = rejected(() => session.openWriter("archive.zip"));
      else {
        const writer = await session.openWriter("archive.zip");
        if (kind === "flush" || kind === "close") {
          await writer.append(new Uint8Array([8, 2]), signal());
          pending = rejected(() => writer.seal(signal()));
        } else
          pending = rejected(() =>
            writer.append(new Uint8Array([8, 2]), signal()),
          );
      }
      await delayed.started;
      owner.abort();
      check((await pending) === "cancelled", "uncertain file work cancelled");
      check(
        (await session.dispose()) === "pending",
        "uncertain file disposal pending",
      );
    }
    check(
      (await reclaim(runId)) === "busy",
      "uncertain native effect retains actual lock",
    );
    check((await readRow(runId)) !== null, "uncertain metadata retained");
    return hold({ state: "held", pending: true, actualEffect: true });
  }
  const owner = new AbortController(),
    session = await openBrowserArchiveJob(environment, current, owner.signal);
  if (operation === "job-hold") {
    const writer = await session.openWriter("archive.zip");
    await writer.append(new Uint8Array([7]), signal());
    check(await session.reserve("key.age", signal()), "live reservation");
    return hold({ state: "held" });
  }
  try {
    if (operation === "job-reservation") {
      const writer = await session.openWriter("archive.zip"),
        request = new AbortController();
      const pending = rejected(() =>
        session.reserve("key.age", request.signal),
      );
      request.abort();
      check((await pending) === "cancelled", "actual reservation cancelled");
      check(session.signal.aborted, "reservation failure invalidates job");
      check(
        (await rejected(() => writer.append(new Uint8Array([1]), signal()))) ===
          "cancelled",
        "file write refused after reservation failure",
      );
      check(
        (await session.dispose()) === "complete",
        "failed reservation cleanup complete",
      );
      await assertAbsent(runId);
      return { state: "ok", invalidated: true, cleanup: true };
    }
    if (operation === "job-roundtrip") {
      const archive = await session.openWriter("archive.zip"),
        spool = await session.openWriter("directory.bin");
      const parts = [
        { name: "key.age", bytes: new Uint8Array([7, 1]) },
        {
          name: id(10) + ".age",
          bytes: Uint8Array.from({ length: 262191 }, (_, n) => n % 251),
        },
        { name: "manifest.age", bytes: new Uint8Array([3, 9, 5]) },
      ];
      for (const part of parts) {
        const result = await writePortableZipEntry(
          { ...part, offset: archive.bytes },
          async (bytes) => {
            await archive.append(bytes, signal());
          },
          signal(),
        );
        await spool.append(result.central, signal());
      }
      const centralOffset = archive.bytes,
        centralBytes = await spool.seal(signal());
      const directorySource = await session.openSource("directory.bin");
      try {
        for (let offset = 0; offset < centralBytes; offset += 31)
          await archive.append(
            await directorySource.read(
              { offset, length: Math.min(31, centralBytes - offset) },
              signal(),
            ),
            signal(),
          );
      } finally {
        check(
          (await directorySource.dispose()) === "confirmed",
          "spool reader closed",
        );
      }
      await archive.append(
        encodePortableZipEnd({
          entries: parts.length,
          offset: centralOffset,
          bytes: centralBytes,
        }),
        signal(),
      );
      const archiveBytes = await archive.seal(signal()),
        source = await session.openSource("archive.zip");
      let entries = 0;
      for await (const read of scanPortableZip({
        source,
        reserveName: session.reserve,
        signal: signal(),
      })) {
        const part = parts[entries++];
        check(
          part !== undefined && part.name === read.entry.name,
          "readback names",
        );
        check(
          (await digest(await read.read())) === (await digest(part.bytes)),
          "readback hash",
        );
      }
      check(entries === 3, "complete iterator drained");
      check((await source.dispose()) === "confirmed", "old source closed");
      const next = await session.openSource("archive.zip");
      check((await source.dispose()) === "confirmed", "old source idempotent");
      check(
        (await rejected(() => session.openSource("archive.zip"))) ===
          "file_in_use",
        "third source refused",
      );
      const prefix = await next.read({ offset: 0, length: 4 }, signal());
      check(
        !session.signal.aborted &&
          prefix instanceof Uint8Array &&
          prefix.join() === "80,75,3,4",
        "newer source remains valid",
      );
      await next.dispose();
      check((await session.dispose()) === "complete", "job disposal complete");
      await assertAbsent(runId);
      return {
        state: "ok",
        entries,
        archiveBytes,
        cleanup: true,
        readerOwnership: true,
      };
    }
    if (operation === "job-foreign") {
      const dir = await directory(runId),
        bytes = new Uint8Array([6, 4]);
      await writeRaw(dir, "foreign.txt", bytes);
      check((await session.dispose()) === "foreign", "unknown child protected");
      check(
        (await readRaw(dir, "foreign.txt")).join() === bytes.join() &&
          (await readRow(runId)) !== null,
        "foreign file and ownership preserved",
      );
      await dir.removeEntry("foreign.txt");
      check(
        (await reclaim(runId)) === "complete",
        "known files reclaimed after fixture removal",
      );
      await assertAbsent(runId);
      return { state: "ok", foreignPreserved: true, cleanup: true };
    }
    if (operation === "job-ownership") {
      const dir = await directory(runId),
        replacement = job(runId, 2000);
      await writeRaw(dir, archiveOwnerFile, encodeArchiveJobOwner(replacement));
      check(
        (await session.dispose()) === "foreign",
        "replacement marker protected",
      );
      check(
        (await readRaw(dir, archiveOwnerFile)).join() ===
          encodeArchiveJobOwner(replacement).join(),
        "replacement bytes preserved",
      );
      check(
        (await readRow(runId))?.createdAt === 1000,
        "original metadata preserved",
      );
      await writeRaw(dir, archiveOwnerFile, encodeArchiveJobOwner(current));
      check(
        (await reclaimBrowserArchiveJob(
          environment,
          runId,
          signal(),
          replacement,
        )) === "foreign",
        "stale incarnation refused",
      );
      check(!(await filesAbsent(runId)), "stale cleanup preserves files");
      check(
        (await reclaimBrowserArchiveJob(
          environment,
          runId,
          signal(),
          current,
        )) === "complete",
        "correct incarnation reclaimed",
      );
      await assertAbsent(runId);
      return {
        state: "ok",
        replacementPreserved: true,
        staleRefused: true,
        cleanup: true,
      };
    }
    if (operation === "job-cleanup-pages") {
      for (let offset = 0; offset < 257; offset += 4)
        check(
          (
            await Promise.all(
              Array.from({ length: Math.min(4, 257 - offset) }, (_, n) =>
                session.reserve(id(1000 + offset + n) + ".age", signal()),
              ),
            )
          ).every(Boolean),
          "names reserved",
        );
      check((await session.dispose()) === "pending", "first cleanup bounded");
      check(
        (await filesAbsent(runId)) &&
          (await readRow(runId))?.state === "cleanup",
        "files absent before final metadata removal",
      );
      check(
        (await reclaim(runId)) === "complete",
        "next bounded cleanup completes",
      );
      await assertAbsent(runId);
      return { state: "ok", bounded: true, cleanup: true };
    }
    if (operation === "job-cancel" || operation === "job-version") {
      const writer = await session.openWriter("archive.zip");
      await writer.append(new Uint8Array([1, 2]), signal());
      if (operation === "job-version") {
        const database = await new Promise<
          ReturnType<ArchiveJobEnvironment["indexedDB"]["open"]>["result"]
        >((resolve, reject) => {
          const request = indexedDB.open(archiveIndexDatabaseName, 2);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () =>
            reject(new Error("Job fixture: upgrade failed"));
        });
        database.close();
      } else owner.abort();
      check(session.signal.aborted, "session invalidated");
      check(
        (await rejected(() => writer.append(new Uint8Array([3]), signal()))) ===
          "cancelled",
        "stale write refused",
      );
      const state = await session.dispose();
      if (operation === "job-version") {
        check(
          state === "pending" && !(await filesAbsent(runId)),
          "unsupported version preserves uncertain staging",
        );
        return { state: "ok", invalidated: true, preserved: true };
      }
      check(state === "complete", "cancelled job cleaned independently");
      await assertAbsent(runId);
      return { state: "ok", invalidated: true, cleanup: true };
    }
    throw new Error("Job fixture: unknown operation");
  } finally {
    await session.dispose();
  }
}
