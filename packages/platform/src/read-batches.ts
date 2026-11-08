import { platformError } from "@essential-budget/core/errors";

export interface ReadBatches {
  run<T>(
    read: () => Promise<T>,
    signal: AbortSignal,
    options?: { interruptRunning: boolean },
  ): Promise<T>;
}

/** Coordinate session reconciliation batches without changing transport admission.
 * Each batch still starts its independent reads concurrently. Six waiting slots
 * cover personal state, four financial owners and a replacement budget entry. */
export function createReadBatches(): ReadBatches {
  const waiting: Array<() => Promise<void>> = [];
  let running = false;
  function pump() {
    if (running) return;
    const next = waiting.shift();
    if (!next) return;
    running = true;
    void next().finally(() => {
      running = false;
      pump();
    });
  }
  return {
    run<T>(
      read: () => Promise<T>,
      signal: AbortSignal,
      options: { interruptRunning: boolean } = { interruptRunning: true },
    ): Promise<T> {
      if (signal.aborted) return Promise.reject(platformError("cancelled"));
      if (waiting.length >= 6)
        return Promise.reject(platformError("retry_later"));
      return new Promise<T>((resolve, reject) => {
        const abort = () => {
          const index = waiting.indexOf(start);
          if (index >= 0) {
            waiting.splice(index, 1);
            signal.removeEventListener("abort", abort);
          }
          // Collections interrupt their own effects and retain the authority
          // failure that triggered teardown; generic effects reject immediately.
          if (index >= 0 || options.interruptRunning)
            reject(platformError("cancelled"));
        };
        const start = async () => {
          try {
            if (signal.aborted) throw platformError("cancelled");
            const value = await read();
            if (signal.aborted) throw platformError("cancelled");
            resolve(value);
          } catch (error) {
            reject(error);
          } finally {
            signal.removeEventListener("abort", abort);
          }
        };
        signal.addEventListener("abort", abort, { once: true });
        waiting.push(start);
        pump();
      });
    },
  };
}
