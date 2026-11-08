import { openBrowserPersonalExport } from "../src/browser-personal-export.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { scanPortableZip } from "../src/portable-zip-read.js";
import { platformErrorSchema } from "@essential-budget/core/errors";
import {
  createPersonalExportFixture,
  recoverPersonalExportFixture,
} from "./personal-export-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixtureId as id,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
import { assertExportJobAbsent } from "./portable-export-browser-fixture.js";
import { controlledSpoolEnvironment } from "./part-spool-fixture.js";

export async function executePersonalExportProbe(
  operation: string,
  runId: string,
): Promise<Record<string, unknown>> {
  const large = operation === "personal-export-many",
    quota = operation.endsWith("quota"),
    environment = controlledSpoolEnvironment(
      quota ? "spool-quota" : "spool-roundtrip",
      operation === "personal-export-archive-quota"
        ? "archive.zip"
        : "parts.bin",
    );
  const fixture = await createPersonalExportFixture(
    await prepareExportFixtureKey(),
    { images: !large, fragments: large ? 257 : 3 },
  );
  const job = {
      id: runId,
      owner: {
        connectionId: id(20),
        mode: "hosted",
        instanceId: id(21),
        userId: id(2),
        generation: 1,
      },
      createdAt: 1000,
      state: "active",
    },
    lifetime = new AbortController();
  const fresh = () => new AbortController().signal;
  if (operation === "personal-export-cancel" || quota) {
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const result = openBrowserPersonalExport(
      environment,
      job,
      operation === "personal-export-cancel"
        ? {
            ...fixture,
            read: async () => {
              started();
              return new Promise(() => {});
            },
          }
        : fixture,
      lifetime.signal,
    ).then(
      async (owned) => {
        await owned.dispose();
        throw new Error("Personal fixture: expected refusal");
      },
      (error) => platformErrorSchema.parse(error).code,
    );
    if (!quota) {
      await ready;
      lifetime.abort();
    }
    check(
      (await result) === (quota ? "recovery_storage" : "cancelled"),
      "specific personal export refusal",
    );
    check(
      (await reclaimBrowserArchiveJob(environment, runId, fresh())) ===
        "complete",
      "failed export cleanup",
    );
    await assertExportJobAbsent(runId);
    return { state: "ok", refused: true, cleanup: true };
  }
  const owned = await openBrowserPersonalExport(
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
      signal: fresh(),
      reserveName: async (name) => !archive.has(name),
    }))
      archive.set(part.entry.name, await part.read());
    const recovered = await recoverPersonalExportFixture(archive, fixture);
    check(
      owned.entries === recovered.entries &&
        owned.byteLength === owned.source.byteLength,
      "fully verified personal archive source",
    );
    lifetime.abort();
    let refused = false;
    try {
      await owned.source.read({ offset: 0, length: 1 }, fresh());
    } catch (error) {
      refused = platformErrorSchema.parse(error).code === "cancelled";
    }
    check(refused, "user session invalidates retained personal archive");
    let cleanup = await owned.dispose();
    if (large) {
      check(
        cleanup === "pending",
        "large archive keeps bounded pending cleanup",
      );
      cleanup = await owned.dispose();
    }
    check(cleanup === "complete", "personal archive owner cleanup");
    await assertExportJobAbsent(runId);
    return { state: "ok", ...recovered, heldReleased: true, cleanup: true };
  } finally {
    await owned.dispose();
  }
}
