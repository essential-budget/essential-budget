import {
  createBrowserPersonalExportWorker,
  type PersonalExportWorkerPort,
} from "../src/browser-personal-export-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createArchiveDeliveryStream } from "../src/archive-delivery-stream.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import { scanPortableZip } from "../src/portable-zip-read.js";
import { personalExportResultSchema } from "@essential-budget/core/personal-export";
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
export async function executePersonalWorkerProbe(
  operation: string,
  runId: string,
) {
  const large = operation === "personal-worker-many",
    cancel = operation === "personal-worker-cancel",
    signout = operation === "personal-worker-signout";
  const fixture = await createPersonalExportFixture(
    await prepareExportFixtureKey(),
    { images: !large, fragments: large ? 257 : 3 },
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
  const controller = createBrowserPersonalExportWorker({
    connection,
    scope,
    createId: () => (serial++ === 0 ? id(8000) : runId),
    now: Date.now,
    createChannel: () => new MessageChannel(),
    exports: {
      async execute(_context, request, options = {}) {
        if (request.operation === "read") {
          if (cancel) {
            owner.abort();
            return new Promise(() => {});
          }
          return personalExportResultSchema.parse(
            await fixture.read(request, options.signal ?? owner.signal),
          );
        }
        if (request.operation === "begin")
          return {
            operation: "begin",
            requestId: request.requestId,
            exportId: fixture.held.capture.exportId,
          };
        if (request.operation === "discard") {
          released = true;
          return {
            operation: "discard",
            exportId: fixture.held.capture.exportId,
            state: "absent",
            removed: 1,
          };
        }
        return personalExportResultSchema.parse({
          ...fixture.held.capture,
          operation: "renew",
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        });
      },
    },
    images: {
      async read(_context, image, options = {}) {
        const bytes = await fixture.download(
          image,
          options.signal ?? owner.signal,
        );
        check(
          bytes instanceof Uint8Array && bytes.buffer instanceof ArrayBuffer,
          "actual owned fixture image",
        );
        return new Uint8Array(bytes);
      },
    },
    createWorker(): PersonalExportWorkerPort {
      const worker = new Worker(
        new URL("./personal-export.worker.js", import.meta.url),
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
      { material: fixture.material, devicePreferences: null },
      async (offer, port, signal) => {
        check(released, "capture released before delivery begins");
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
  check(released, "bounded capture release attempted");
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
    check(
      outcome.value.captureRelease === "confirmed",
      "confirmed capture release",
    );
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
    const recovered = await recoverPersonalExportFixture(archive, fixture);
    check(
      recovered.parts === (large ? 257 : 9),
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
