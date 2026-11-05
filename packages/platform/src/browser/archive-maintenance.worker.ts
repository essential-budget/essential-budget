import { createArchiveMaintenanceWorker } from "../archive-maintenance-worker.js";
import { sweepBrowserArchiveJobs } from "../browser-archive-sweep.js";
import type { ArchiveJobEnvironment } from "../browser-archive-job-ports.js";
declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
declare const self: {
  addEventListener(
    type: "message",
    listener: (event: {
      data: unknown;
      ports: readonly { close(): void }[];
    }) => void,
  ): void;
  postMessage(value: unknown): void;
  close(): void;
};
const owner = createArchiveMaintenanceWorker({
  sweep: (signal) =>
    sweepBrowserArchiveJobs(
      { storage: navigator.storage, locks: navigator.locks, indexedDB },
      signal,
      true,
    ),
  post: (value) => self.postMessage(value),
  close: () => self.close(),
});
self.addEventListener("message", (event) => {
  if (event.ports.length) {
    for (const port of event.ports) port.close();
    owner.dispose();
    return;
  }
  void owner.receive(event.data);
});
