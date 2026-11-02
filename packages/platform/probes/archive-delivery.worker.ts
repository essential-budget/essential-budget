import { z } from "zod";
import { Decrypter } from "age-encryption";
import { uuidSchema } from "@essential-budget/core/primitives";
import { portableManifestSchema } from "@essential-budget/core/portable-manifest";
import {
  encodeRecoveryIdentity,
  recoveryKeyMaterialSchema,
} from "@essential-budget/core/recovery-keys";
import {
  archiveJobDirectory,
  archiveStagingDirectory,
} from "@essential-budget/core/archive-job-files";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { openBrowserPortableExport } from "../src/browser-portable-export.js";
import {
  openBrowserArchiveSelection,
  type ArchiveSelectionEnvironment,
} from "../src/browser-archive-selection.js";
import { serveArchiveDelivery } from "../src/archive-delivery-source.js";
import { indexBrowserArchiveSelection } from "../src/browser-archive-catalog.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { openBrowserArchiveIndex } from "../src/browser-archive-index.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import {
  createPortableExportFixture,
  prepareExportFixtureKey,
  recoverPortableExportFixture,
  exportFixturePassphrase,
  exportFixtureId as id,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
declare const navigator: Pick<ArchiveSelectionEnvironment, "storage" | "locks">;
declare const FileReader: {
  new (): ReturnType<ArchiveSelectionEnvironment["createReader"]>;
};
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
declare const self: {
  postMessage(value: unknown, transfer?: readonly object[]): void;
  addEventListener(
    type: "message",
    listener: (event: { data: unknown }) => void,
  ): void;
};
const environment = {
  storage: navigator.storage,
  locks: navigator.locks,
  indexedDB,
  createReader: () => new FileReader(),
};
function job(runId: string) {
  return {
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
}
const requestSchema = z.strictObject({
  operation: z.enum(["export", "recover", "reclaim"]),
  runId: uuidSchema,
  large: z.boolean(),
  slow: z.boolean().optional(),
  file: z.instanceof(File).optional(),
});
const lifetime = new AbortController();
let started = false;
async function absent(runId: string) {
  const root = await environment.storage.getDirectory();
  const namespace = await root.getDirectoryHandle(archiveStagingDirectory);
  let missing = false;
  try {
    await namespace.getDirectoryHandle(archiveJobDirectory(runId));
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      missing = true;
    else throw error;
  }
  check(missing, "download files removed");
  const index = await openBrowserArchiveIndex(
    indexedDB,
    new AbortController().signal,
  );
  try {
    check(
      (await index.read(runId, new AbortController().signal)) === null,
      "download metadata removed",
    );
  } finally {
    index.dispose();
  }
}
async function run(value: unknown) {
  const request = requestSchema.parse(value);
  if (request.operation === "reclaim") {
    let state: string = "pending";
    for (let n = 0; n < 8 && state === "pending"; n++)
      state = await reclaimBrowserArchiveJob(
        environment,
        request.runId,
        lifetime.signal,
      );
    if (state === "complete") await absent(request.runId);
    return { state, cleanup: state === "complete" };
  }
  if (request.operation === "recover") {
    const file = request.file;
    check(
      file !== undefined && file.size < 16 * 1024 * 1024,
      "bounded saved fixture",
    );
    self.postMessage({ state: "progress", stage: "saved-file-staging" });
    const selected = await openBrowserArchiveSelection(
      environment,
      job(request.runId),
      file,
      lifetime.signal,
      (value) => {
        self.postMessage({
          state: "progress",
          stage: "saved-file-" + value.phase,
        });
      },
    );
    self.postMessage({ state: "progress", stage: "saved-file-index" });
    const catalog = await indexBrowserArchiveSelection(selected);
    try {
      check(catalog.entries <= 300, "bounded saved inventory");
      const key = await catalog.read("key.age", lifetime.signal),
        root = await catalog.read("manifest.age", lifetime.signal);
      check(key !== undefined && root !== undefined, "saved recovery entries");
      self.postMessage({ state: "progress", stage: "saved-key-recovery" });
      const keyReader = new Decrypter();
      keyReader.addPassphrase(exportFixturePassphrase);
      const reader = new Decrypter();
      reader.addIdentity((await keyReader.decrypt(key, "text")).trim());
      self.postMessage({ state: "progress", stage: "saved-manifest-recovery" });
      const manifest = portableManifestSchema.parse(
        JSON.parse(await reader.decrypt(root, "text")) as unknown,
      );
      const material = recoveryKeyMaterialSchema.parse({
        format: "essential-budget-recovery-key-v1",
        ...manifest.key,
        encryptedIdentity: encodeRecoveryIdentity(key),
      });
      self.postMessage({
        state: "progress",
        stage: "synthetic-comparison-preparation",
      });
      const expected = await createPortableExportFixture(
        material,
        request.large ? 254 : 2,
      );
      self.postMessage({ state: "progress", stage: "complete-saved-recovery" });
      const recovered = await recoverPortableExportFixture(
        {
          size: catalog.entries,
          get: (name) =>
            name === "key.age"
              ? key
              : name === "manifest.age"
                ? root
                : catalog.read(name, lifetime.signal),
        },
        expected,
      );
      catalog.assertComplete();
      return {
        state: "recovered",
        ...recovered,
      };
    } finally {
      let cleanup: string = "pending";
      for (let n = 0; n < 8 && cleanup === "pending"; n++)
        cleanup = await catalog.dispose();
      check(cleanup === "complete", "selected file catalog cleanup");
      await absent(request.runId);
    }
  }
  const fixture = await createPortableExportFixture(
    await prepareExportFixtureKey(),
    request.large ? 254 : 2,
    true,
    request.slow === true,
  );
  const owned = await openBrowserPortableExport(
    environment,
    job(request.runId),
    fixture,
    lifetime.signal,
  );
  // The host generation lease ends before download. Only this user-session owner
  // and its read handle retain the independently verified encrypted archive.
  fixture.owner.abort();
  let result: string;
  try {
    const channel = new MessageChannel();
    const offer = { id: request.runId, bytes: owned.byteLength };
    const serving = serveArchiveDelivery({
      offer,
      source: request.slow
        ? {
            byteLength: owned.byteLength,
            async read(range, signal) {
              await new Promise((resolve) => setTimeout(resolve, 10));
              return owned.source.read(range, signal);
            },
          }
        : owned.source,
      port: channel.port1,
      signal: lifetime.signal,
    });
    self.postMessage({ state: "offered", offer }, [channel.port2]);
    result = await serving;
  } finally {
    let cleanup: string = "pending";
    for (let n = 0; n < 8 && cleanup === "pending"; n++)
      cleanup = await owned.dispose();
    check(cleanup === "complete", "download owner cleanup complete");
    await absent(request.runId);
  }
  return { state: result, cleanup: true };
}
self.addEventListener("message", (event) => {
  if (event.data === "cancel") {
    lifetime.abort();
    return;
  }
  if (started) return;
  started = true;
  void run(event.data).then(
    (result) => self.postMessage(result),
    (error: unknown) => {
      const known = platformErrorSchema.safeParse(error);
      self.postMessage({
        state: "failed",
        code: known.success ? known.data.code : "fixture_failed",
      });
    },
  );
});
