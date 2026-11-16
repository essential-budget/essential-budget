import { platformError } from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Share one scoped read while each consumer retains its own cancellation boundary. */
export function createSharedSessionRead<T>(
  lifetime: AbortSignal,
  read: (signal: AbortSignal) => Promise<T>,
) {
  type Reading = {
    controller: AbortController;
    promise: Promise<T>;
    consumers: number;
  };
  let reading: Reading | undefined;
  return (signal?: AbortSignal): Promise<T> => {
    if (lifetime.aborted || signal?.aborted)
      return Promise.reject(platformError("cancelled"));
    if (!reading) {
      const controller = new AbortController();
      const abort = () => controller.abort();
      lifetime.addEventListener("abort", abort, { once: true });
      const promise = Promise.resolve()
        .then(() => {
          if (controller.signal.aborted) throw platformError("cancelled");
          return interruptible(read(controller.signal), controller.signal);
        })
        .finally(() => {
          lifetime.removeEventListener("abort", abort);
          controller.abort();
          if (reading === entry) reading = undefined;
        });
      const entry: Reading = { controller, promise, consumers: 0 };
      reading = entry;
    }
    const current = reading;
    current.consumers++;
    return interruptible(current.promise, signal ?? lifetime)
      .catch((failure: unknown) => {
        if (lifetime.aborted || signal?.aborted)
          throw platformError("cancelled");
        throw failure;
      })
      .finally(() => {
        current.consumers--;
        if (current.consumers === 0) {
          current.controller.abort();
          if (reading === current) reading = undefined;
        }
      });
  };
}
