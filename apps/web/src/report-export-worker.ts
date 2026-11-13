import type { ReportExportWorkerPort } from "@essential-budget/platform/browser-report-export-worker";
import ReportExportWorker from "./report-export.worker?worker";

export function createReportExportWorker(): ReportExportWorkerPort {
  const worker = new ReportExportWorker();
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
