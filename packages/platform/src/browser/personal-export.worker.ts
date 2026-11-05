import { personalWorkerStartSchema } from "@essential-budget/core/personal-export-worker";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { runPersonalExportWorker } from "../personal-export-worker.js";
import type { ArchiveDeliveryPort } from "../archive-delivery-ports.js";
import type { ArchiveJobEnvironment } from "../browser-archive-job-ports.js";

declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
declare const self: {
  addEventListener(
    type: "message",
    listener: (event: {
      data: unknown;
      ports: readonly ArchiveDeliveryPort[];
    }) => void,
    options: { once: true },
  ): void;
  postMessage(value: unknown, transfer?: readonly object[]): void;
  close(): void;
};
self.addEventListener(
  "message",
  (event) => {
    void (async () => {
      const parsed = personalWorkerStartSchema.safeParse(event.data);
      try {
        if (!parsed.success || event.ports.length !== 1) return;
        await runPersonalExportWorker({
          command: parsed.data,
          environment: {
            storage: navigator.storage,
            locks: navigator.locks,
            indexedDB,
          },
          rpc: event.ports[0]!,
          signal: new AbortController().signal,
          createChannel: () => new MessageChannel(),
          createId: () => crypto.randomUUID(),
          now: () => performance.now(),
          post: (notice, ports) => self.postMessage(notice, ports),
        });
      } catch (error) {
        if (parsed.success) {
          try {
            self.postMessage({
              jobId: parsed.data.job.id,
              state: "failed",
              error: archiveIndexFailure(error),
            });
          } catch {
            /* Parent idle deadline also covers a failed message allocation. */
          }
        }
      } finally {
        for (const port of event.ports) port.close();
        self.close();
      }
    })();
  },
  { once: true },
);
