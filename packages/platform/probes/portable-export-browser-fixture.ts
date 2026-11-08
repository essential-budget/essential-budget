import { openBrowserPortableExport } from "../src/browser-portable-export.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { scanPortableZip } from "../src/portable-zip-read.js";
import {
  archiveJobDirectory,
  archiveStagingDirectory,
} from "@essential-budget/core/archive-job-files";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { openBrowserArchiveWriter } from "../src/browser-archive-writer.js";
import { openBrowserArchiveIndex } from "../src/browser-archive-index.js";
import { verifyPortableArchive } from "../src/portable-archive-verify.js";
import { writePortableBudgetExport } from "../src/portable-budget-export.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import {
  createPortableExportFixture,
  prepareExportFixtureKey,
  recoverPortableExportFixture,
  exportFixtureId as id,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
const environment: ArchiveJobEnvironment = {
  storage: navigator.storage,
  locks: navigator.locks,
  indexedDB,
};
const signal = () => new AbortController().signal;
async function rejected(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    return platformErrorSchema.parse(error).code;
  }
  throw new Error("Export fixture: expected rejection");
}
export async function assertExportJobAbsent(runId: string) {
  const root = await environment.storage.getDirectory();
  const namespace = await root.getDirectoryHandle(archiveStagingDirectory);
  let absent = false;
  try {
    await namespace.getDirectoryHandle(archiveJobDirectory(runId));
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      absent = true;
    else throw error;
  }
  check(absent, "actual export files absent");
  const index = await openBrowserArchiveIndex(indexedDB, signal());
  try {
    check(
      (await index.read(runId, signal())) === null,
      "actual export metadata absent",
    );
  } finally {
    index.dispose();
  }
}
export async function executePortableExportProbe(
  operation: string,
  runId: string,
): Promise<Record<string, unknown>> {
  const large = operation === "export-many" || operation === "export-collision";
  const fixture = await createPortableExportFixture(
    await prepareExportFixtureKey(),
    large ? 254 : 2,
  );
  const job = {
    id: runId,
    owner: {
      connectionId: id(20),
      mode: "hosted",
      instanceId: id(21),
      userId: id(22),
      generation: 1,
    },
    createdAt: 1000,
    state: "active",
  };
  if (operation === "export-owner" || operation === "export-owner-cancel") {
    const lifetime = new AbortController();
    if (operation === "export-owner-cancel") {
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const pending = rejected(() =>
        openBrowserPortableExport(
          environment,
          job,
          {
            ...fixture,
            metadata: async () => {
              started();
              return new Promise(() => {});
            },
          },
          lifetime.signal,
        ),
      );
      await ready;
      lifetime.abort();
      check(
        (await pending) === "cancelled",
        "independent session cancellation interrupts metadata",
      );
      check(
        (await reclaimBrowserArchiveJob(environment, runId, signal())) ===
          "complete",
        "cancelled owner cleanup",
      );
      await assertExportJobAbsent(runId);
      return { state: "ok", cancelled: true, cleanup: true };
    }
    const owned = await openBrowserPortableExport(
      environment,
      job,
      fixture,
      lifetime.signal,
    );
    try {
      fixture.owner.abort();
      const archive = new Map<string, Uint8Array>();
      for await (const part of scanPortableZip({
        source: owned.source,
        signal: signal(),
        reserveName: async (name) => !archive.has(name),
      }))
        archive.set(part.entry.name, await part.read());
      const recovered = await recoverPortableExportFixture(archive, fixture);
      check(
        owned.entries === recovered.entries &&
          owned.byteLength === owned.source.byteLength,
        "verified owner shape",
      );
      lifetime.abort();
      check(
        (await rejected(() =>
          owned.source.read({ offset: 0, length: 1 }, signal()),
        )) === "cancelled",
        "owning session end invalidates retained reads",
      );
      check((await owned.dispose()) === "complete", "verified owner cleanup");
      await assertExportJobAbsent(runId);
      return { state: "ok", ...recovered, heldReleased: true, cleanup: true };
    } finally {
      await owned.dispose();
    }
  }
  const writer = await openBrowserArchiveWriter(
    environment,
    job,
    fixture.held.signal,
  );
  let count = 0;
  const input = {
    ...fixture,
    createId:
      operation === "export-collision"
        ? () => (count++ === 0 ? id(100) : id(20000 + count))
        : fixture.createId,
    async append(name: string, bytes: Uint8Array, active: AbortSignal) {
      await writer.append(name, bytes, active);
      if (
        operation === "export-cancel" &&
        name.endsWith(".age") &&
        name !== "key.age"
      )
        fixture.owner.abort();
    },
  };
  let result: Record<string, unknown>;
  try {
    if (operation === "export-cancel") {
      check(
        (await rejected(() => writePortableBudgetExport(input))) ===
          "cancelled",
        "mid-export cancellation",
      );
      result = { state: "ok", cancelled: true, cleanup: true };
    } else {
      const manifest = await writePortableBudgetExport(input);
      const completed = await writer.finish(fixture.held.signal);
      check(
        completed.entries === 2 + manifest.pageCount + manifest.partCount,
        "complete archive entry count",
      );
      const archive = new Map<string, Uint8Array>();
      const verify = async () => {
        for await (const part of verifyPortableArchive({
          ...completed,
          signal: fixture.held.signal,
        })) {
          check(archive.size < 300, "bounded synthetic archive");
          archive.set(part.entry.name, part.bytes);
        }
      };
      if (operation === "export-collision") {
        check(
          (await rejected(verify)) === "recovery_invalid",
          "cross-page global identifier collision refused",
        );
        result = { state: "ok", collisionRefused: true, cleanup: true };
      } else {
        await verify();
        const recovered = await recoverPortableExportFixture(archive, fixture);
        result = { state: "ok", ...recovered, cleanup: true };
      }
    }
  } finally {
    let cleanup = await writer.dispose();
    if (cleanup === "pending") cleanup = await writer.dispose();
    check(cleanup === "complete", "bounded export staging cleanup");
  }
  await assertExportJobAbsent(runId);
  return result;
}
