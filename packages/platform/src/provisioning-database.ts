import { DomainError } from "@essential-budget/core/primitives";
import { provisioningStorageFailure } from "@essential-budget/core/hosted-provisioning-recovery";
import type {
  ArchiveIndexFactory as ProvisioningIndexFactory,
  ArchiveIndexDatabase,
  ArchiveIndexRequest,
  ArchiveIndexTransaction,
  ArchiveIndexStore,
} from "./browser-archive-index-ports.js";

interface TransactionResult<T> {
  value(value: T): void;
  watch<R>(request: ArchiveIndexRequest<R>, success: (value: R) => void): void;
}

/** Shared setup transaction lifetime; results publish only after the native commit event. */
export async function openProvisioningDatabase(
  factory: ProvisioningIndexFactory,
  lifetime: AbortSignal,
  configuration: { databaseName: string; storeName: string; keyPath: string },
) {
  const { databaseName, storeName, keyPath } = configuration;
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
        const request = factory.open(databaseName, 1);
        request.onblocked = () => fail(new DomainError("retry_later"));
        request.onerror = () => fail(request.error);
        request.onupgradeneeded = () => {
          if (settled || signal.aborted) {
            request.transaction?.abort();
            return;
          }
          try {
            request.result.createObjectStore(storeName, { keyPath });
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
        tx = db.transaction([storeName], mode, { durability: "strict" });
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
        work(tx.objectStore(storeName), {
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
    transaction,
    get signal(): AbortSignal {
      return owner.signal;
    },
  });
}
