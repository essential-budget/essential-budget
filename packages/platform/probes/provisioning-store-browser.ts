/** Test-only wrappers retain actual browser transactions while controlling failure timing. */
import {
  openProvisioningProjectStore,
  provisioningProjectDatabaseName,
} from "../src/provisioning-project-store.js";
import type {
  ArchiveIndexFactory,
  ArchiveIndexDatabase,
  ArchiveIndexTransaction,
  ArchiveIndexRequest,
} from "../src/browser-archive-index-ports.js";
import { createProvisioningProjectCoordinator } from "../src/provisioning-project-coordinator.js";

export interface ProvisioningStoreFault {
  mode: "none" | "abort-write" | "fail-write" | "lose-commit" | "cancel-open";
  cancel(): void;
  durabilities: string[];
}
export function wrapFactory(
  factory: ArchiveIndexFactory,
  fault: ProvisioningStoreFault,
): ArchiveIndexFactory {
  function wrapDatabase(db: ArchiveIndexDatabase): ArchiveIndexDatabase {
    return {
      get onversionchange() {
        return db.onversionchange;
      },
      set onversionchange(value) {
        db.onversionchange = value;
      },
      get onclose() {
        return db.onclose;
      },
      set onclose(value) {
        db.onclose = value;
      },
      close: db.close.bind(db),
      createObjectStore: db.createObjectStore.bind(db),
      transaction(stores, mode, options) {
        fault.durabilities.push(options.durability);
        const tx = db.transaction(stores, mode, options);
        function wrapWrite(
          request: ArchiveIndexRequest<unknown>,
        ): ArchiveIndexRequest<unknown> {
          return {
            get result() {
              return request.result;
            },
            get error() {
              return request.error;
            },
            get onsuccess() {
              return request.onsuccess;
            },
            set onsuccess(callback) {
              request.onsuccess = (event) => {
                callback?.(event);
                if (fault.mode === "abort-write") tx.abort();
              };
            },
            get onerror() {
              return request.onerror;
            },
            set onerror(value) {
              request.onerror = value;
            },
          };
        }
        return {
          get error() {
            return tx.error;
          },
          get oncomplete() {
            return tx.oncomplete;
          },
          set oncomplete(callback) {
            tx.oncomplete = () => {
              if (mode === "readwrite" && fault.mode === "lose-commit")
                fault.cancel();
              callback?.();
            };
          },
          get onabort() {
            return tx.onabort;
          },
          set onabort(value) {
            tx.onabort = value;
          },
          abort: tx.abort.bind(tx),
          objectStore(name) {
            const store = tx.objectStore(name);
            return {
              get: store.get.bind(store),
              delete: store.delete.bind(store),
              openCursor: store.openCursor.bind(store),
              index: store.index.bind(store),
              createIndex: store.createIndex.bind(store),
              add(value) {
                if (fault.mode === "fail-write")
                  throw new Error("synthetic private storage diagnostics");
                return wrapWrite(store.add(value));
              },
              put(value) {
                if (fault.mode === "fail-write")
                  throw new Error("synthetic private storage diagnostics");
                return wrapWrite(store.put(value));
              },
            };
          },
        } satisfies ArchiveIndexTransaction;
      },
    };
  }
  return {
    open(name, version) {
      const request = factory.open(name, version);
      return {
        get result() {
          return wrapDatabase(request.result);
        },
        get error() {
          return request.error;
        },
        get transaction() {
          return request.transaction;
        },
        get onsuccess() {
          return request.onsuccess;
        },
        set onsuccess(value) {
          request.onsuccess = (event) => {
            value?.(event);
            if (fault.mode === "cancel-open") queueMicrotask(fault.cancel);
          };
        },
        get onerror() {
          return request.onerror;
        },
        set onerror(value) {
          request.onerror = value;
        },
        get onblocked() {
          return request.onblocked;
        },
        set onblocked(value) {
          request.onblocked = value;
        },
        get onupgradeneeded() {
          return request.onupgradeneeded;
        },
        set onupgradeneeded(value) {
          request.onupgradeneeded = value;
        },
      };
    },
  };
}
async function raw(
  factory: ArchiveIndexFactory,
  runId: string,
  value?: unknown,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = factory.open(provisioningProjectDatabaseName, 1);
    request.onerror = () => reject(new Error("fixture open failed"));
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction(
          ["projects"],
          value === undefined ? "readonly" : "readwrite",
          { durability: "strict" },
        );
      const operation =
        value === undefined
          ? tx.objectStore("projects").get(runId)
          : tx.objectStore("projects").put(value);
      let observed: unknown;
      operation.onsuccess = () => {
        observed = operation.result;
      };
      tx.onabort = () => {
        db.close();
        reject(new Error("fixture transaction failed"));
      };
      tx.oncomplete = () => {
        db.close();
        resolve(observed);
      };
    };
  });
}
const probe = {
  open: openProvisioningProjectStore,
  wrapFactory,
  raw,
  coordinate: createProvisioningProjectCoordinator,
};
export type ProvisioningStoreBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_PROVISIONING_STORE__", {
  value: probe,
});
