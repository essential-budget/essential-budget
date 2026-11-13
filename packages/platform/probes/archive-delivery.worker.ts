import { createWorkbookDeliveryFixture } from "./report-workbook-fixture.js";
import { createCsvDeliveryFixture } from "./report-csv-fixture.js";
import { z } from "zod";
import {
  createReportDeliveryFixture,
  recoverReportDeliveryFixture,
} from "./report-delivery-fixture.js";
import { uuidSchema } from "@essential-budget/core/primitives";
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
import { recoverPortableArchive } from "../src/portable-recovery.js";
import {
  initializeImageValidator,
  validateImageBytes,
} from "../src/server/image-validation.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { openBrowserArchiveIndex } from "../src/browser-archive-index.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import {
  createPortableExportFixture,
  prepareExportFixtureKey,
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
  operation: z.enum([
    "export",
    "recover",
    "reclaim",
    "report-export",
    "report-recover",
    "workbook-export",
    "workbook-recover",
    "csv-export",
    "csv-recover",
  ]),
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
  if (
    request.operation === "report-recover" ||
    request.operation === "workbook-recover" ||
    request.operation === "csv-recover"
  ) {
    check(request.file !== undefined, "saved report file required");
    return recoverReportDeliveryFixture(
      request.file,
      request.large,
      request.operation === "workbook-recover"
        ? "xlsx"
        : request.operation === "csv-recover"
          ? "csv"
          : "binary",
    );
  }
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
      const wasm = await fetch("/image-validator.wasm");
      check(wasm.ok, "bundled image validator available");
      await initializeImageValidator(new Uint8Array(await wasm.arrayBuffer()));
      let key: Uint8Array | undefined;
      let expected:
        Awaited<ReturnType<typeof createPortableExportFixture>> | undefined;
      const recoveredData = new Map<string, number[]>();
      let images = 0;
      self.postMessage({ state: "progress", stage: "saved-key-recovery" });
      const result = await recoverPortableArchive({
        catalog: {
          ...catalog,
          async read(name, signal) {
            const bytes = await catalog.read(name, signal);
            if (name === "key.age") key = bytes;
            return bytes;
          },
        },
        passphrase: exportFixturePassphrase,
        signal: lifetime.signal,
        validateImage: async (bytes, mime) =>
          (await validateImageBytes(bytes, mime)).metadata,
        async manifest(manifest) {
          check(key !== undefined, "saved encrypted key captured");
          self.postMessage({
            state: "progress",
            stage: "synthetic-comparison-preparation",
          });
          const material = recoveryKeyMaterialSchema.parse({
            format: "essential-budget-recovery-key-v1",
            ...manifest.key,
            encryptedIdentity: encodeRecoveryIdentity(key),
          });
          expected = await createPortableExportFixture(
            material,
            request.large ? 254 : 2,
          );
          check(
            manifest.scope === "budget" &&
              manifest.currencyLocked &&
              manifest.sourceId === expected.manifest.sourceId &&
              manifest.generationId === expected.manifest.generationId &&
              manifest.createdAt === expected.manifest.capturedAt,
            "saved captured root values",
          );
          self.postMessage({
            state: "progress",
            stage: "complete-saved-recovery",
          });
        },
        async *rowsReady() {
          check(expected !== undefined, "manifest precedes row projection");
          for (const [entity, bytes] of expected.plain) {
            const actual = recoveredData.get(entity);
            check(
              actual !== undefined &&
                actual.length === bytes.length &&
                bytes.every((byte, at) => byte === actual[at]),
              "all saved rows precede image recovery",
            );
          }
          check(images === 0, "no image before row projection");
          self.postMessage({
            state: "progress",
            stage: "saved-row-projection",
          });
          yield;
        },
        async part({ part, plaintext }) {
          check(
            expected !== undefined,
            "manifest received before provisional parts",
          );
          const captured = expected;
          if (part.kind === "image") {
            check(
              part.objectId === id(5) &&
                plaintext.length === captured.image.length &&
                plaintext.every((byte, n) => byte === captured.image[n]),
              "exact saved image",
            );
            images++;
          } else {
            const prior = recoveredData.get(part.entity) ?? [];
            check(part.offset === prior.length, "saved fragment sequence");
            recoveredData.set(part.entity, prior.concat(Array.from(plaintext)));
          }
        },
      });
      check(
        expected !== undefined &&
          result.images === images &&
          images === expected.manifest.imageCount,
        "complete saved image inventory",
      );
      for (const [entity, bytes] of expected.plain) {
        const recovered = recoveredData.get(entity);
        check(
          recovered !== undefined &&
            recovered.length === bytes.length &&
            bytes.every((byte, n) => byte === recovered[n]),
          "exact saved logical rows",
        );
      }
      return {
        state: "recovered",
        entries: result.entries,
        pages: result.pages,
        parts: result.parts,
        images: result.images,
      };
    } finally {
      let cleanup: string = "pending";
      for (let n = 0; n < 8 && cleanup === "pending"; n++)
        cleanup = await catalog.dispose();
      check(cleanup === "complete", "selected file catalog cleanup");
      await absent(request.runId);
    }
  }
  async function prepare() {
    if (request.operation === "csv-export")
      return createCsvDeliveryFixture(
        environment,
        job(request.runId),
        request.large,
        lifetime.signal,
      );
    if (request.operation === "workbook-export")
      return createWorkbookDeliveryFixture(
        environment,
        job(request.runId),
        request.large,
        lifetime.signal,
      );
    if (request.operation === "report-export")
      return createReportDeliveryFixture(
        environment,
        job(request.runId),
        request.large,
        lifetime.signal,
      );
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
    // The host generation lease ends before download; the user-session owner
    // retains the independently verified encrypted archive.
    fixture.owner.abort();
    return owned;
  }
  const owned = await prepare();
  let result: string;
  try {
    const channel = new MessageChannel();
    const offer = {
      id: request.runId,
      bytes: owned.byteLength,
      ...(request.operation === "report-export" ||
      request.operation === "workbook-export" ||
      request.operation === "csv-export"
        ? { kind: "report" as const }
        : {}),
    };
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
