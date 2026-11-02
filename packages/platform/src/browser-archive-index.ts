import {
  archiveCleanupBatchSize,
  archiveIndexFailure,
  archiveJobPageSize,
  archiveNameReservationSchema,
  captureArchiveJob,
  requireArchiveJob,
  type ArchiveJob,
} from "@essential-budget/core/archive-staging";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import {
  captureArchiveEntryReservation,
  captureArchiveImageReservation,
  requireAvailableArchiveEntry,
} from "@essential-budget/core/archive-entry-index";
import type { PortableZipLocator } from "@essential-budget/core/portable-zip-read";
import { nextDataSlotCount } from "./data-policy.js";
import type {
  ArchiveIndexDatabase,
  ArchiveIndexEvent,
  ArchiveIndexFactory,
  ArchiveIndexRequest,
  ArchiveIndexTransaction,
} from "./browser-archive-index-ports.js";

export const archiveIndexDatabaseName = "essential-budget:archive-staging:v1";
interface TransactionResult<T> {
  value(value: T): void;
  watch<R>(
    request: ArchiveIndexRequest<R>,
    success: (value: R) => void,
    failure?: (event: ArchiveIndexEvent) => boolean,
  ): void;
}

/** Only technical job ownership and opaque names are persisted. The coordinator
 * must hold the job's exclusive Web Lock before any cleanup mutation. */
export async function openBrowserArchiveIndex(
  factory: ArchiveIndexFactory,
  lifetime: AbortSignal,
) {
  if (lifetime.aborted) throw platformError("cancelled");
  const owner = new AbortController();
  let database: ArchiveIndexDatabase | undefined;
  function dispose() {
    owner.abort();
    lifetime.removeEventListener("abort", dispose);
    database?.close();
  }
  lifetime.addEventListener("abort", dispose, { once: true });
  try {
    database = await new Promise<ArchiveIndexDatabase>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(
        () => finish(platformError("retry_later")),
        10000,
      );
      function cancel() {
        finish(platformError("cancelled"));
      }
      function finish(error: unknown, value?: ArchiveIndexDatabase) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        owner.signal.removeEventListener("abort", cancel);
        if (value) resolve(value);
        else reject(archiveIndexFailure(error));
      }
      owner.signal.addEventListener("abort", cancel, { once: true });
      if (lifetime.aborted) dispose();
      if (owner.signal.aborted) {
        cancel();
        return;
      }
      try {
        const request = factory.open(archiveIndexDatabaseName, 1);
        request.onblocked = () => finish(platformError("retry_later"));
        request.onerror = () => finish(request.error);
        request.onupgradeneeded = () => {
          if (settled || owner.signal.aborted) {
            request.transaction?.abort();
            return;
          }
          try {
            request.result.createObjectStore("jobs", { keyPath: "id" });
            request.result
              .createObjectStore("names", { keyPath: ["jobId", "name"] })
              .createIndex("byJob", "jobId");
          } catch (error) {
            request.transaction?.abort();
            finish(error);
          }
        };
        request.onsuccess = () => {
          const opened = request.result;
          if (settled || owner.signal.aborted) {
            opened.close();
            return;
          }
          opened.onversionchange = dispose;
          opened.onclose = dispose;
          // Bind before resolving so a synchronous invalidation closes this connection.
          database = opened;
          finish(undefined, opened);
        };
      } catch (error) {
        finish(error);
      }
    });
  } catch (error) {
    dispose();
    throw error;
  }
  if (owner.signal.aborted) {
    dispose();
    throw platformError("cancelled");
  }
  function captureInput<T>(parse: () => T): T {
    try {
      return parse();
    } catch {
      throw platformError("invalid_input");
    }
  }
  const db = database;
  let active = 0;
  function transaction<T>(
    mode: "readonly" | "readwrite",
    signal: AbortSignal,
    work: (
      transaction: ArchiveIndexTransaction,
      result: TransactionResult<T>,
    ) => void,
  ): Promise<T> {
    if (owner.signal.aborted || signal.aborted)
      return Promise.reject(platformError("cancelled"));
    try {
      active = nextDataSlotCount(active);
    } catch (error) {
      return Promise.reject(error);
    }
    return new Promise<T>((resolve, reject) => {
      let tx: ArchiveIndexTransaction | undefined,
        settled = false;
      let ready = false,
        value: T;
      const timer = setTimeout(() => fail(platformError("retry_later")), 10000);
      function cleanup() {
        clearTimeout(timer);
        active--;
        owner.signal.removeEventListener("abort", cancel);
        signal.removeEventListener("abort", cancel);
      }
      function fail(error: unknown) {
        if (settled) return;
        settled = true;
        try {
          tx?.abort();
        } catch {
          /* Already committed/aborted; never claim rollback. */
        }
        cleanup();
        reject(archiveIndexFailure(error));
      }
      function cancel() {
        fail(platformError("cancelled"));
      }
      function guard(callback: () => void) {
        if (settled) return;
        if (owner.signal.aborted || signal.aborted) {
          cancel();
          return;
        }
        try {
          callback();
        } catch (error) {
          fail(error);
        }
      }
      owner.signal.addEventListener("abort", cancel, { once: true });
      signal.addEventListener("abort", cancel, { once: true });
      guard(() => {
        tx = db.transaction(["jobs", "names"], mode, { durability: "strict" });
        tx.onabort = () => fail(tx?.error);
        tx.oncomplete = () =>
          guard(() => {
            if (!ready) {
              fail(platformError("recovery_failed"));
              return;
            }
            settled = true;
            cleanup();
            resolve(value);
          });
        work(tx, {
          value(result) {
            ready = true;
            value = result;
          },
          watch(request, success, handled) {
            request.onsuccess = () => guard(() => success(request.result));
            request.onerror = (event) =>
              guard(() => {
                if (!handled?.(event)) fail(request.error);
              });
          },
        });
      });
    });
  }
  function unique(
    request: ArchiveIndexRequest<unknown>,
    result: TransactionResult<boolean>,
  ) {
    result.watch(
      request,
      () => result.value(true),
      (event) => {
        if (request.error?.name !== "ConstraintError") return false;
        event.preventDefault();
        event.stopPropagation();
        result.value(false);
        return true;
      },
    );
  }
  return Object.freeze({
    get signal(): AbortSignal {
      return owner.signal;
    },
    dispose,
    async register(input: unknown, signal: AbortSignal): Promise<boolean> {
      const job = captureInput(() => captureArchiveJob(input));
      if (job.state !== "active") throw platformError("invalid_input");
      return transaction("readwrite", signal, (tx, result) =>
        unique(tx.objectStore("jobs").add(job), result),
      );
    },
    async read(
      id: string,
      signal: AbortSignal,
    ): Promise<Readonly<ArchiveJob> | null> {
      const key = captureInput(() => uuidSchema.parse(id));
      return transaction("readonly", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(key), (value) =>
          result.value(value === undefined ? null : captureArchiveJob(value)),
        ),
      );
    },
    async reserve(
      input: unknown,
      name: string,
      signal: AbortSignal,
    ): Promise<boolean> {
      const job = captureInput(() => captureArchiveJob(input)),
        reservation = captureInput(() =>
          archiveNameReservationSchema.parse({ jobId: job.id, name }),
        );
      return transaction("readwrite", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(job.id), (actual) => {
          requireArchiveJob(actual, job, "reserve");
          unique(tx.objectStore("names").add(reservation), result);
        }),
      );
    },
    async reserveEntry(
      input: unknown,
      value: unknown,
      signal: AbortSignal,
    ): Promise<boolean> {
      const job = captureInput(() => captureArchiveJob(input)),
        entry = captureInput(() =>
          captureArchiveEntryReservation(job.id, value),
        );
      return transaction("readwrite", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(job.id), (actual) => {
          requireArchiveJob(actual, job, "reserve");
          unique(tx.objectStore("names").add(entry), result);
        }),
      );
    },
    async reserveImage(
      input: unknown,
      objectId: string,
      signal: AbortSignal,
    ): Promise<boolean> {
      const job = captureInput(() => captureArchiveJob(input)),
        reservation = captureInput(() =>
          captureArchiveImageReservation(job.id, objectId),
        );
      return transaction("readwrite", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(job.id), (actual) => {
          requireArchiveJob(actual, job, "reserve");
          unique(tx.objectStore("names").add(reservation), result);
        }),
      );
    },
    async takeEntry(
      input: unknown,
      name: string,
      signal: AbortSignal,
    ): Promise<Readonly<PortableZipLocator>> {
      const job = captureInput(() => captureArchiveJob(input)),
        key = captureInput(() =>
          archiveNameReservationSchema.parse({ jobId: job.id, name }),
        );
      return transaction("readwrite", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(job.id), (actual) => {
          requireArchiveJob(actual, job, "reserve");
          const entries = tx.objectStore("names");
          result.watch(entries.get([key.jobId, key.name]), (value) => {
            const locator = requireAvailableArchiveEntry(
              value,
              key.jobId,
              key.name,
            );
            result.watch(entries.put({ ...key, locator, consumed: true }), () =>
              result.value(locator),
            );
          });
        }),
      );
    },
    async list(
      after: string | null,
      signal: AbortSignal,
    ): Promise<{ jobs: Readonly<ArchiveJob>[]; next: string | null }> {
      const cursor =
        after === null ? null : captureInput(() => uuidSchema.parse(after));
      return transaction("readonly", signal, (tx, result) => {
        const jobs: Readonly<ArchiveJob>[] = [],
          request = tx.objectStore("jobs").openCursor();
        result.watch(request, (current) => {
          if (!current) {
            result.value({ jobs, next: null });
            return;
          }
          const key = uuidSchema.parse(current.primaryKey);
          if (cursor !== null && key <= cursor) {
            current.continue(key < cursor ? cursor : undefined);
            return;
          }
          if (jobs.length === archiveJobPageSize) {
            result.value({ jobs, next: jobs.at(-1)!.id });
            return;
          }
          jobs.push(captureArchiveJob(current.value));
          current.continue();
        });
      });
    },
    async purgeNames(
      input: unknown,
      signal: AbortSignal,
    ): Promise<{ removed: number; done: boolean }> {
      const job = captureInput(() => captureArchiveJob(input));
      return transaction("readwrite", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(job.id), (actual) => {
          const current = requireArchiveJob(actual, job, "cleanup");
          tx.objectStore("jobs").put({ ...current, state: "cleanup" });
          let removed = 0;
          result.watch(
            tx.objectStore("names").index("byJob").openCursor(job.id),
            (cursor) => {
              if (!cursor || removed === archiveCleanupBatchSize) {
                result.value({ removed, done: cursor === null });
                return;
              }
              cursor.delete();
              removed++;
              cursor.continue();
            },
          );
        }),
      );
    },
    async finishCleanup(input: unknown, signal: AbortSignal): Promise<boolean> {
      const job = captureInput(() => captureArchiveJob(input));
      return transaction("readwrite", signal, (tx, result) =>
        result.watch(tx.objectStore("jobs").get(job.id), (actual) => {
          requireArchiveJob(actual, job, "finish");
          result.watch(
            tx.objectStore("names").index("byJob").openCursor(job.id),
            (cursor) => {
              if (cursor) {
                result.value(false);
                return;
              }
              result.watch(tx.objectStore("jobs").delete(job.id), () =>
                result.value(true),
              );
            },
          );
        }),
      );
    },
  });
}
