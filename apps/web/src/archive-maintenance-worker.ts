import type { ArchiveMaintenanceWorkerPort } from "@essential-budget/platform/browser-archive-maintenance";
import MaintenanceWorker from "./archive-maintenance.worker?worker";
export function createArchiveMaintenanceWorker(): ArchiveMaintenanceWorkerPort {
  const worker = new MaintenanceWorker();
  return {
    post(command) {
      worker.postMessage(command);
    },
    listen(observer) {
      const message = (event: MessageEvent<unknown>) => {
        if (event.ports.length) {
          for (const port of event.ports) port.close();
          observer.error();
        } else observer.message(event.data);
      };
      const error = (event: Event) => {
        event.preventDefault();
        observer.error();
      };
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
      worker.terminate();
    },
  };
}
