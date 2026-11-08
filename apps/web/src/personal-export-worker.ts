import type { PersonalExportWorkerPort } from "@essential-budget/platform/browser-personal-export-worker";
import PersonalExportWorker from "./personal-export.worker?worker";

export function createPersonalExportWorker(): PersonalExportWorkerPort {
  const worker = new PersonalExportWorker();
  return {
    post(command, ports) {
      worker.postMessage(command, [...ports]);
    },
    listen(observer) {
      const message = (event: MessageEvent<unknown>) =>
        observer.message(event.data, event.ports);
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
