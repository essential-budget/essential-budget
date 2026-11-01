import type { RecoveryWorkerPort } from "@essential-budget/platform/browser-recovery-crypto";
import RecoveryWorker from "./recovery.worker?worker";

export function createRecoveryWorker(): RecoveryWorkerPort {
  const worker = new RecoveryWorker();
  return {
    post(request) {
      worker.postMessage(request);
    },
    listen(observer) {
      const message = (event: MessageEvent<unknown>) =>
        observer.message(event.data);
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
