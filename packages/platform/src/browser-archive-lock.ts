import { archiveJobLockName } from "@essential-budget/core/archive-job-files";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import type { ArchiveJobLocks } from "./browser-archive-job-ports.js";

export interface ArchiveJobLock {
  readonly signal: AbortSignal;
  readonly lost: AbortSignal;
  readonly held: boolean;
  release(): void;
}

/** Cancellation invalidates work but does not release an acquired lock. The owner
 * keeps it through cleanup, or the enclosing dedicated Worker is terminated. */
export function acquireBrowserArchiveLock(
  locks: ArchiveJobLocks,
  jobId: string,
  signal: AbortSignal,
): Promise<ArchiveJobLock | null> {
  let name: string;
  try {
    name = archiveJobLockName(jobId);
  } catch {
    return Promise.reject(platformError("invalid_input"));
  }
  if (signal.aborted) return Promise.reject(platformError("cancelled"));
  return new Promise((resolve, reject) => {
    const owner = new AbortController(),
      loss = new AbortController();
    let settled = false,
      held = false,
      releaseHold: (() => void) | undefined;
    const timer = setTimeout(() => fail(platformError("retry_later")), 10000);
    function fail(error: unknown) {
      owner.abort();
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(archiveIndexFailure(error));
    }
    function cancel() {
      fail(platformError("cancelled"));
    }
    function release() {
      held = false;
      loss.abort();
      owner.abort();
      signal.removeEventListener("abort", cancel);
      releaseHold?.();
    }
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) {
      cancel();
      return;
    }
    try {
      void locks
        .request(name, { ifAvailable: true }, async (lock) => {
          if (settled || owner.signal.aborted || signal.aborted) return;
          settled = true;
          clearTimeout(timer);
          if (!lock) {
            signal.removeEventListener("abort", cancel);
            resolve(null);
            return;
          }
          const holding = new Promise<void>((done) => {
            releaseHold = done;
          });
          held = true;
          resolve(
            Object.freeze({
              signal: owner.signal,
              lost: loss.signal,
              get held() {
                return held;
              },
              release,
            }),
          );
          await holding;
        })
        .then(() => {
          held = false;
          loss.abort();
          owner.abort();
          signal.removeEventListener("abort", cancel);
        })
        .catch((error) => {
          held = false;
          loss.abort();
          signal.removeEventListener("abort", cancel);
          fail(error);
        });
    } catch (error) {
      fail(error);
    }
  });
}
