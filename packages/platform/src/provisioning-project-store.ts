import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import {
  parseProvisioningProjectRecord,
  markProvisioningProjectDispatched,
  mergeProvisioningProjectRecords,
  observeProvisioningProject,
  provisioningStorageFailure,
  type ProvisioningProjectRecord,
} from "@essential-budget/core/hosted-provisioning-recovery";
import type {
  ArchiveIndexFactory as ProvisioningIndexFactory,
  ArchiveIndexDatabase,
  ArchiveIndexRequest,
  ArchiveIndexTransaction,
  ArchiveIndexStore,
} from "./browser-archive-index-ports.js";

export const provisioningProjectDatabaseName =
  "essential-budget:provisioning:v1";
interface TransactionResult<T> {
  value(value: T): void;
  watch<R>(request: ArchiveIndexRequest<R>, success: (value: R) => void): void;
}

/** Reuses the platform's native IndexedDB ports with a separate setup namespace. */
export async function openProvisioningProjectStore(
  factory: ProvisioningIndexFactory,
  lifetime: AbortSignal,
) {
  if (lifetime.aborted) throw new DomainError("cancelled");
  const owner = new AbortController();
  let database: ArchiveIndexDatabase | undefined,
    disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    owner.abort();
    lifetime.removeEventListener("abort", dispose);
    database?.close();
  }
  lifetime.addEventListener("abort", dispose, { once: true });
  try {
    database = await new Promise<ArchiveIndexDatabase>((resolve, reject) => {
      const timeout = AbortSignal.timeout(10000),
        signal = AbortSignal.any([owner.signal, timeout]);
      let settled = false;
      function fail(error: unknown) {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", cancel);
        reject(provisioningStorageFailure(error));
      }
      function cancel() {
        fail(
          new DomainError(owner.signal.aborted ? "cancelled" : "retry_later"),
        );
      }
      signal.addEventListener("abort", cancel, { once: true });
      if (lifetime.aborted) dispose();
      if (signal.aborted) {
        cancel();
        return;
      }
      try {
        const request = factory.open(provisioningProjectDatabaseName, 1);
        request.onblocked = () => fail(new DomainError("retry_later"));
        request.onerror = () => fail(request.error);
        request.onupgradeneeded = () => {
          if (settled || signal.aborted) {
            request.transaction?.abort();
            return;
          }
          try {
            request.result.createObjectStore("projects", {
              keyPath: "intent.runId",
            });
          } catch (error) {
            request.transaction?.abort();
            fail(error);
          }
        };
        request.onsuccess = () => {
          const opened = request.result;
          if (settled || signal.aborted) {
            opened.close();
            return;
          }
          settled = true;
          signal.removeEventListener("abort", cancel);
          opened.onversionchange = dispose;
          opened.onclose = dispose;
          resolve(opened);
        };
      } catch (error) {
        fail(error);
      }
    });
  } catch (error) {
    dispose();
    throw provisioningStorageFailure(error);
  }
  if (owner.signal.aborted) {
    database.close();
    throw new DomainError("cancelled");
  }
  const db = database;

  function transaction<T>(
    mode: "readonly" | "readwrite",
    caller: AbortSignal,
    work: (store: ArchiveIndexStore, result: TransactionResult<T>) => void,
  ): Promise<T> {
    if (owner.signal.aborted || caller.aborted)
      return Promise.reject(new DomainError("cancelled"));
    return new Promise<T>((resolve, reject) => {
      const timeout = AbortSignal.timeout(10000),
        signal = AbortSignal.any([owner.signal, caller, timeout]);
      let tx: ArchiveIndexTransaction | undefined,
        settled = false,
        ready = false,
        value: T;
      function cleanup() {
        signal.removeEventListener("abort", cancel);
      }
      function fail(error: unknown) {
        if (settled) return;
        settled = true;
        try {
          tx?.abort();
        } catch {
          /* A committed marker must be recovered, never presumed rolled back. */
        }
        cleanup();
        reject(provisioningStorageFailure(error));
      }
      function cancel() {
        fail(
          new DomainError(
            owner.signal.aborted || caller.aborted
              ? "cancelled"
              : "retry_later",
          ),
        );
      }
      function guard(callback: () => void) {
        if (settled) return;
        if (signal.aborted) {
          cancel();
          return;
        }
        try {
          callback();
        } catch (error) {
          fail(error);
        }
      }
      signal.addEventListener("abort", cancel, { once: true });
      guard(() => {
        tx = db.transaction(["projects"], mode, { durability: "strict" });
        tx.onabort = () => fail(tx?.error);
        tx.oncomplete = () =>
          guard(() => {
            if (!ready) {
              fail(new DomainError("retry_later"));
              return;
            }
            settled = true;
            cleanup();
            resolve(value);
          });
        work(tx.objectStore("projects"), {
          value(result) {
            ready = true;
            value = result;
          },
          watch(request, success) {
            request.onsuccess = () => guard(() => success(request.result));
            request.onerror = () => guard(() => fail(request.error));
          },
        });
      });
    });
  }

  return Object.freeze({
    dispose,
    get signal(): AbortSignal {
      return owner.signal;
    },
    async prepare(
      intent: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord> {
      const record = parseProvisioningProjectRecord({
        format: 1,
        intent,
        dispatched: false,
        project: null,
      });
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(record.intent.runId), (previous) => {
          if (previous === undefined) {
            result.watch(store.add(record), () => result.value(record));
          } else {
            result.value(
              mergeProvisioningProjectRecords(
                record,
                parseProvisioningProjectRecord(previous, record.intent.runId),
              ),
            );
          }
        });
      });
    },
    async read(
      runId: string,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord | null> {
      const checked = uuidSchema.safeParse(runId);
      if (!checked.success) throw new DomainError("invalid_input");
      return transaction("readonly", signal, (store, result) => {
        result.watch(store.get(checked.data), (record) =>
          result.value(
            record === undefined
              ? null
              : parseProvisioningProjectRecord(record, checked.data),
          ),
        );
      });
    },
    async list(
      signal: AbortSignal,
    ): Promise<readonly ProvisioningProjectRecord[]> {
      return transaction("readonly", signal, (store, result) => {
        const records: ProvisioningProjectRecord[] = [];
        result.watch(store.openCursor(), (cursor) => {
          if (cursor === null) {
            result.value(Object.freeze(records));
            return;
          }
          const key = uuidSchema.safeParse(cursor.primaryKey);
          if (!key.success) throw new DomainError("invalid_input");
          records.push(parseProvisioningProjectRecord(cursor.value, key.data));
          cursor.continue();
        });
      });
    },
    /** A claim is usable only by this call after the read/write transaction completes. */
    async claim(
      intent: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord | null> {
      const expected = parseProvisioningProjectRecord({
        format: 1,
        intent,
        dispatched: false,
        project: null,
      });
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(expected.intent.runId), (previous) => {
          if (previous === undefined) throw new DomainError("not_found");
          const current = mergeProvisioningProjectRecords(
            expected,
            parseProvisioningProjectRecord(previous, expected.intent.runId),
          );
          if (current.dispatched) {
            result.value(null);
            return;
          }
          const claimed = markProvisioningProjectDispatched(current);
          result.watch(store.put(claimed), () => result.value(claimed));
        });
      });
    },
    async observe(
      intent: unknown,
      project: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord> {
      const observation = observeProvisioningProject(
        { format: 1, intent, dispatched: true, project: null },
        project,
      );
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(observation.intent.runId), (previous) => {
          if (previous === undefined) throw new DomainError("not_found");
          const current = parseProvisioningProjectRecord(
            previous,
            observation.intent.runId,
          );
          const updated = mergeProvisioningProjectRecords(
            observation,
            observeProvisioningProject(current, observation.project),
          );
          result.watch(store.put(updated), () => result.value(updated));
        });
      });
    },
  });
}
export type ProvisioningProjectStore = Awaited<
  ReturnType<typeof openProvisioningProjectStore>
>;
