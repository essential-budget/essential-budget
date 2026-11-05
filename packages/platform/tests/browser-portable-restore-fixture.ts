import { vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  portableManifestSchema,
  personalPortableKinds,
  portableEntityKindSchema,
  portablePartSchema,
} from "@essential-budget/core/portable-manifest";
import {
  restoreStageLeaseSchema,
  restoreStageResultSchema,
} from "@essential-budget/core/restore-staging";
import type {
  RestoreStagingCapability,
  RestoreImagesCapability,
  RestoreJobsCapability,
} from "../src/capability-contracts.js";
import type { createBrowserPortableRecoveryWorker } from "../src/browser-portable-recovery-worker.js";
import { createBrowserPortableRestore } from "../src/browser-portable-restore.js";
import {
  setup as setupScope,
  manifest as budget,
  id,
} from "./restore-stage-fixture.js";
export { id, deferred } from "./restore-stage-fixture.js";

const personal = portableManifestSchema.parse({
  format: budget.format,
  contentVersion: budget.contentVersion,
  key: budget.key,
  createdAt: budget.createdAt,
  generationId: id(90),
  sourceId: id(91),
  firstPage: budget.firstPage,
  scope: "personal-assets",
  pageCount: 1,
  partCount: 3,
  imageCount: 1,
  contents: {
    ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
    "user-settings": 1,
    "file-object": 1,
  },
});
const imagePart = portablePartSchema.parse({
  kind: "image",
  id: id(92),
  objectId: id(93),
  plaintextBytes: 3,
  ciphertextBytes: 100,
  plaintextSha256: "a".repeat(64),
  ciphertextSha256: "b".repeat(64),
  metadata: {
    mimeType: "image/png",
    byteSize: 3,
    sha256: "a".repeat(64),
    width: 1,
    height: 1,
  },
});
export function setup() {
  const base = setupScope(),
    files = [new File(["1"], "budget.zip"), new File(["2"], "personal.zip")],
    manifests = [budget, personal];
  const leases = new Map<
    string,
    ReturnType<typeof restoreStageLeaseSchema.parse>
  >();
  const events: string[] = [],
    held: AbortSignal[] = [];
  const hooks: {
    stageComplete?(index: number): void;
    image?(bytes: Uint8Array): void;
  } = {};
  let serial = 1000,
    requests = 100,
    workers = 0,
    peakWorkers = 0,
    submitted = false;
  const stage = vi.fn<RestoreStagingCapability["stage"]>(
    async (_context, request) => {
      base.scope.captureSession(base.context);
      events.push(request.operation);
      if (request.operation === "begin") {
        const stageId = id(serial++);
        leases.set(
          stageId,
          restoreStageLeaseSchema.parse({
            operation: "renew",
            stageId,
            state: "receiving",
            sourceId: request.manifest.sourceId,
            generationId: request.manifest.generationId,
            scope: request.manifest.scope,
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            selectedStageIds: null,
            projectionOffset: 0,
            streams: [],
          }),
        );
        return { operation: "begin", requestId: request.requestId, stageId };
      }
      const lease = leases.get(request.stageId);
      if (!lease) throw platformError("recovery_invalid");
      if (request.operation === "append") {
        const stream = {
          entity: request.entity,
          nextOffset: request.offset + atob(request.payload).length,
          rows: 1,
          pendingBytes: 0,
        };
        lease.streams.push(stream);
        return { ...stream, stageId: request.stageId, operation: "append" };
      }
      if (request.operation === "finish") {
        lease.state = "rows-ready";
        return { ...request, state: "rows-ready" };
      }
      if (request.operation === "select") {
        for (const id of request.selectedStageIds) {
          const peer = leases.get(id)!;
          if (peer.state !== "rows-ready")
            throw platformError("recovery_invalid");
          peer.selectedStageIds = [...request.selectedStageIds];
        }
        const rows = [...leases.values()].reduce(
          (total, peer) => total + peer.streams.length,
          0,
        );
        return {
          operation: "select",
          stageId: request.stageId,
          selectedStages: request.selectedStageIds.length,
          rows,
          allocated: rows,
        };
      }
      if (request.operation === "project") {
        const rows = lease.streams.length,
          processed = rows - request.offset;
        lease.projectionOffset = rows;
        return {
          ...request,
          nextOffset: rows,
          processed,
          rows,
          state: "projected",
        };
      }
      const all = [...leases.values()],
        personalStageId =
          all.find((peer) => peer.scope === "personal-assets")?.stageId ?? null;
      if (request.operation === "review")
        return restoreStageResultSchema.parse({
          ...request,
          state: "reviewed",
          validation: {
            stageId: request.stageId,
            state: "native-validated",
            selectedStages: all.length,
            sourceRows: all.reduce(
              (count, peer) => count + peer.streams.length,
              0,
            ),
            trialRows: 8,
            budgets: all.filter((peer) => peer.scope === "budget").length,
          },
          images: {
            stageId: request.stageId,
            state: "images-verified",
            selectedStages: all.length,
            images: personalStageId ? 1 : 0,
          },
          preferences: {
            stageId: request.stageId,
            personalStageId,
            sha256: "c".repeat(64),
            settingsVersion: "1",
            notificationsVersion: "1",
            notificationKindCount: 0,
          },
        });
      if (request.operation === "device-preferences")
        return {
          ...request,
          personalStageId,
          preferences: personalStageId
            ? {
                language: "es",
                formatLocale: "es-MX",
                theme: "dark",
                fontScale: 1.25,
              }
            : null,
        };
      if (request.operation === "discard") {
        if (submitted) throw platformError("version_conflict");
        leases.delete(request.stageId);
        return { ...request, state: "absent", removed: 1 };
      }
      lease.expiresAt = new Date(Date.now() + 3600000).toISOString();
      return { ...lease, operation: request.operation };
    },
  );
  const upload = vi.fn<RestoreImagesCapability["upload"]>(
    async (_context, request, image) => {
      if (
        [...leases.values()].some(
          (lease) => lease.projectionOffset !== lease.streams.length,
        )
      )
        throw new Error("Image preceded whole-group projection");
      hooks.image?.(image.bytes);
      events.push("upload");
      if (imagePart.kind !== "image") throw new Error("Expected fixture image");
      return {
        ...request,
        state: "image-verified",
        objectId: id(94),
        metadata: imagePart.metadata,
        leaseExpiresAt: new Date(Date.now() + 3600000).toISOString(),
      };
    },
  );
  const commit = vi.fn<RestoreJobsCapability["commit"]>(
    async (_context, request) => {
      events.push("commit");
      submitted = true;
      return { requestId: request.requestId, jobId: id(95) };
    },
  );
  const read = vi.fn<RestoreJobsCapability["read"]>(async () => {
    throw new Error("Submission must not claim durable completion");
  });
  const archive = vi.fn<
    ReturnType<typeof createBrowserPortableRecoveryWorker>["run"]
  >(async (_context, request, consumer, options = {}) => {
    const index = files.indexOf(request.file as File),
      manifest = manifests[index];
    if (!manifest) throw platformError("invalid_input");
    const signal = options.signal ?? new AbortController().signal;
    workers++;
    peakWorkers = Math.max(peakWorkers, workers);
    events.push(request.phase + "-start");
    try {
      const stage = await consumer.manifest(manifest, signal);
      held.push(stage.signal);
      if (request.phase === "stage") {
        for (const [entity, rows] of Object.entries(manifest.contents))
          if (rows > 0)
            await consumer.append(
              {
                operation: "append",
                stageId: stage.stageId,
                entity: portableEntityKindSchema.parse(entity),
                offset: 0,
                payload: btoa("{}\n"),
              },
              signal,
            );
      }
      await consumer.rowsReady(signal);
      if (request.phase === "stage") hooks.stageComplete?.(index);
      else {
        if (imagePart.kind !== "image")
          throw new Error("Expected fixture image");
        const bytes = new Uint8Array([1, 2, 3]);
        try {
          await consumer.image(
            {
              operation: "image",
              jobId: id(96),
              sequence: 3,
              part: imagePart,
              bytes,
            },
            signal,
          );
        } finally {
          bytes.fill(0);
        }
      }
      return {
        jobId: id(96),
        state: "complete",
        manifest,
        entries: 2 + manifest.pageCount + manifest.partCount,
        pages: manifest.pageCount,
        parts: manifest.partCount,
        images: manifest.imageCount,
        cleanup: "complete",
      };
    } finally {
      events.push(request.phase + "-end");
      workers--;
    }
  });
  const controller = createBrowserPortableRestore({
    connection: base.connection,
    scope: base.scope,
    staging: { stage },
    images: { upload },
    jobs: { commit, read },
    archive: { run: archive },
    createId: () => id(requests++),
    now: Date.now,
  });
  const input = { files, passphrase: "synthetic maple river lantern compass" };
  const choices = {
    settings: "keep-current",
    notifications: "keep-current",
    device: "use-backup",
  };
  return {
    ...base,
    files,
    manifests,
    input,
    choices,
    leases,
    events,
    held,
    hooks,
    stage,
    upload,
    commit,
    read,
    archive,
    controller,
    peakWorkers: () => peakWorkers,
    workers: () => workers,
  };
}
