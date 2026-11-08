import { backupDownloadReferenceSchema } from "@essential-budget/core/backup-export-image";
import {
  createBrowserBudgetExportWorker,
  type BudgetExportWorkerPort,
} from "../src/browser-budget-export-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createArchiveDeliveryStream } from "../src/archive-delivery-stream.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { scanPortableZip } from "../src/portable-zip-read.js";
import { backupExportResultSchema } from "@essential-budget/core/backup-export-metadata";
import { platformErrorSchema } from "@essential-budget/core/errors";
import {
  createPortableExportFixture,
  recoverPortableExportFixture,
} from "./portable-export-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixtureId as id,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
import { assertExportJobAbsent } from "./portable-export-browser-fixture.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
declare const Worker: {
  new (
    url: URL,
    options: { type: "module" },
  ): {
    postMessage(value: unknown, ports: readonly ArchiveDeliveryPort[]): void;
    addEventListener(
      type: "message",
      callback: (event: {
        data: unknown;
        ports: readonly ArchiveDeliveryPort[];
      }) => void,
    ): void;
    addEventListener(
      type: "error" | "messageerror",
      callback: () => void,
    ): void;
    removeEventListener(
      type: "message",
      callback: (event: {
        data: unknown;
        ports: readonly ArchiveDeliveryPort[];
      }) => void,
    ): void;
    removeEventListener(
      type: "error" | "messageerror",
      callback: () => void,
    ): void;
    terminate(): void;
  };
};
export async function executeBudgetWorkerProbe(
  operation: string,
  runId: string,
) {
  const large = operation === "budget-worker-many",
    cancel = operation === "budget-worker-cancel",
    signout = operation === "budget-worker-signout";
  const fixture = await createPortableExportFixture(
    await prepareExportFixtureKey(),
    large ? 254 : 2,
  );
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(20), mode: "hosted" });
  const context = scope.bind(connection, {
    state: "ready",
    mode: "hosted",
    instanceId: id(21),
    user: { id: id(2), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  const owner = new AbortController();
  let released = false,
    serial = 0,
    terminated = 0,
    deliveryStarted = false;
  let delivered: Promise<Uint8Array<ArrayBuffer>> | undefined;
  const controller = createBrowserBudgetExportWorker({
    connection,
    scope,
    createId: () => (serial++ === 0 ? id(8000) : runId),
    now: Date.now,
    createChannel: () => new MessageChannel(),
    leases: {
      async lease(_context, request) {
        if (request.operation === "release") {
          released = true;
          return {
            state: "download-ended",
            downloadId: fixture.held.lease.downloadId,
            requestId: id(8000),
          };
        }
        return {
          ...fixture.held.lease,
          requestId: id(8000),
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        };
      },
    },
    metadata: {
      async read(_context, request) {
        if (request.operation === "page" && cancel) {
          owner.abort();
          return new Promise(() => {});
        }
        return backupExportResultSchema.parse(await fixture.metadata(request));
      },
    },
    download: {
      async read(_context, reference) {
        return fixture.download(backupDownloadReferenceSchema.parse(reference));
      },
    },
    createWorker(): BudgetExportWorkerPort {
      const worker = new Worker(
        new URL("./budget-export.worker.js", import.meta.url),
        { type: "module" },
      );
      return {
        post: (value, ports) => worker.postMessage(value, ports),
        listen(observer) {
          const message = (event: {
              data: unknown;
              ports: readonly ArchiveDeliveryPort[];
            }) => observer.message(event.data, event.ports),
            error = () => observer.error();
          worker.addEventListener("message", message);
          worker.addEventListener("error", error);
          worker.addEventListener("messageerror", error);
          return () => {
            worker.removeEventListener("message", message);
            worker.removeEventListener("error", error);
            worker.removeEventListener("messageerror", error);
          };
        },
        terminate() {
          terminated++;
          worker.terminate();
        },
      };
    },
  });
  const outcome = await controller
    .run(
      context,
      {
        budgetId: fixture.held.lease.budgetId,
        generationId: fixture.held.lease.generationId,
      },
      async (offer, port, signal) => {
        check(released, "hold released before delivery begins");
        deliveryStarted = true;
        const stream = createArchiveDeliveryStream({ offer, port, signal });
        delivered = (async () => {
          const reader = stream.stream.getReader();
          const chunks: Uint8Array[] = [];
          let count = 0;
          try {
            for (;;) {
              const result = await reader.read();
              if (result.done) break;
              chunks.push(result.value);
              count += result.value.length;
              check(count < 4 * 1024 * 1024, "bounded synthetic archive only");
              if (signout) scope.clear();
            }
          } finally {
            reader.releaseLock();
          }
          check(
            (await stream.finished) === "delivered",
            "complete bounded delivery",
          );
          const bytes = new Uint8Array(count);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          return bytes;
        })();
        void delivered.catch(() => {});
      },
      { signal: owner.signal },
    )
    .then(
      (value) => ({ state: "complete" as const, value }),
      (error) => ({
        state: "failed" as const,
        error: platformErrorSchema.parse(error),
      }),
    );
  check(terminated === 1, "one Worker terminated after receipt");
  check(released, "bounded hold release attempted");
  if (cancel || signout) {
    check(
      outcome.state === "failed" && outcome.error.code === "cancelled",
      "scoped cancellation",
    );
    check(deliveryStarted === signout, "cancellation at the intended boundary");
    await delivered?.catch(() => {});
  } else {
    check(
      outcome.state === "complete" && outcome.value.delivery === "delivered",
      "actual Worker delivery receipt",
    );
    check(outcome.value.holdRelease === "confirmed", "confirmed hold release");
    check(delivered !== undefined, "actual download source");
    const bytes = await delivered,
      archive = new Map<string, Uint8Array>();
    const source = {
      byteLength: bytes.length,
      async read(range: { offset: number; length: number }) {
        return bytes.slice(range.offset, range.offset + range.length);
      },
    };
    for await (const part of scanPortableZip({
      source,
      signal: new AbortController().signal,
      reserveName: async (name) => !archive.has(name),
    }))
      archive.set(part.entry.name, await part.read());
    const recovered = await recoverPortableExportFixture(archive, fixture);
    check(
      recovered.parts === (large ? 257 : 5),
      "independent source and image equality",
    );
  }
  // The final Worker receipt precedes parent termination; completed small cleanup
  // must be settled already. Larger cleanup remains explicitly resumable.
  if (!large) await assertExportJobAbsent(runId);
  else {
    const environment = {
      storage: navigator.storage,
      locks: navigator.locks,
      indexedDB,
    };
    for (let n = 0; n < 3; n++) {
      const state = await reclaimBrowserArchiveJob(
        environment,
        runId,
        new AbortController().signal,
      );
      if (state === "complete") break;
      check(state === "pending", "owned resumable cleanup");
    }
    await assertExportJobAbsent(runId);
  }
  return {
    state: "ok",
    recovered: !cancel && !signout,
    cancelled: cancel || signout,
    release: true,
    terminated: true,
    cleanup: true,
  };
}
