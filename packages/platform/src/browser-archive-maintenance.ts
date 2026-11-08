import {
  archiveMaintenanceCommandSchema,
  requireArchiveMaintenanceNotice,
  type ArchiveMaintenanceCommand,
} from "@essential-budget/core/archive-maintenance";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";

export interface ArchiveMaintenanceWorkerPort {
  post(command: ArchiveMaintenanceCommand): void;
  listen(observer: {
    message(value: unknown): void;
    error(): void;
  }): () => void;
  terminate(): void;
}
interface MaintenanceState {
  phase: "idle" | "running" | "complete" | "pending" | "failed" | "closed";
  busy: boolean;
  foreign: boolean;
  dismissed: boolean;
  error: PlatformError | null;
}
/** Page-owned cleanup of abandoned encrypted scratch work. Existing exclusive
 * job locks and canonical ownership markers determine what may be reclaimed.
 * No credentials, financial reads, job IDs or user data reach this controller. */
export function createBrowserArchiveMaintenance(input: {
  createWorker(): ArchiveMaintenanceWorkerPort;
  createId(): string;
}) {
  let state: Readonly<MaintenanceState> = Object.freeze({
    phase: "idle",
    busy: false,
    foreign: false,
    dismissed: false,
    error: null,
  });
  const listeners = new Set<() => void>();
  let active: { promise: Promise<void>; stop(): void } | undefined;
  let closed = false;
  function publish(change: Partial<MaintenanceState>) {
    if (closed) return;
    state = Object.freeze({ ...state, ...change });
    for (const listener of listeners) listener();
  }
  function start(): Promise<void> {
    if (closed) return Promise.resolve();
    if (active) return active.promise;
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    let worker: ArchiveMaintenanceWorkerPort | undefined,
      remove: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      remove?.();
      worker?.terminate();
      active = undefined;
      resolve();
    }
    function fail(error: unknown) {
      if (stopped) return;
      publish({
        phase: "failed",
        error: archiveIndexFailure(error),
        dismissed: false,
      });
      stop();
    }
    active = { promise, stop };
    publish({
      phase: "running",
      busy: false,
      foreign: false,
      error: null,
      dismissed: false,
    });
    try {
      let command = archiveMaintenanceCommandSchema.parse({
        requestId: input.createId(),
        sequence: 1,
      });
      worker = input.createWorker();
      function next() {
        clearTimeout(timer);
        // One discovery step can include indexed reads, lock acquisition and a
        // 15-second cleanup attempt. This is an effect bound, not an archive quota.
        timer = setTimeout(() => fail(platformError("retry_later")), 60000);
        worker!.post(command);
      }
      remove = worker.listen({
        message(value) {
          if (stopped) return;
          try {
            const notice = requireArchiveMaintenanceNotice(command, value);
            if (notice.state === "failed") {
              fail(notice.error);
              return;
            }
            if (notice.state === "complete") {
              publish({ phase: state.foreign ? "pending" : "complete" });
              stop();
              return;
            }
            if (notice.outcome === "pending") {
              publish({ phase: "pending" });
              stop();
              return;
            }
            publish({
              busy: state.busy || notice.outcome === "busy",
              foreign: state.foreign || notice.outcome === "foreign",
            });
            command = archiveMaintenanceCommandSchema.parse({
              ...command,
              sequence: command.sequence + 1,
            });
            next();
          } catch (error) {
            fail(error);
          }
        },
        error: () => fail(platformError("recovery_failed")),
      });
      next();
    } catch (error) {
      fail(error);
    }
    return promise;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    dismiss() {
      publish({ dismissed: true });
    },
    cancel() {
      active?.stop();
      publish({ phase: "idle", error: null });
    },
    dispose() {
      active?.stop();
      publish({ phase: "closed", error: null });
      closed = true;
      listeners.clear();
    },
  };
}
export type BrowserArchiveMaintenance = ReturnType<
  typeof createBrowserArchiveMaintenance
>;
