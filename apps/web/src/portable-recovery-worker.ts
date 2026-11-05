import type { PortableRecoveryWorkerPort } from "@essential-budget/platform";
import PortableRecoveryWorker from "./portable-recovery.worker?worker";

export function createPortableRecoveryWorker(): PortableRecoveryWorkerPort {
  const worker = new PortableRecoveryWorker();
  return {
    post(command, file, ports) {
      worker.postMessage({ command, file }, [...ports]);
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
