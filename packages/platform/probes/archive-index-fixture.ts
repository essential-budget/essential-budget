import { captureArchiveJob } from "@essential-budget/core/archive-staging";
import { platformErrorSchema } from "@essential-budget/core/errors";
import {
  archiveIndexDatabaseName,
  openBrowserArchiveIndex,
} from "../src/browser-archive-index.js";
import type {
  ArchiveIndexDatabase,
  ArchiveIndexFactory,
  ArchiveIndexRequest,
  ArchiveIndexStore,
  ArchiveIndexTransaction,
} from "../src/browser-archive-index-ports.js";
declare const indexedDB: ArchiveIndexFactory;
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const signal = () => new AbortController().signal;
const job = (jobId: string, userId = id(4)) =>
  captureArchiveJob({
    id: jobId,
    owner: {
      connectionId: id(2),
      generation: 1,
      mode: "hosted",
      instanceId: id(3),
      userId,
    },
    createdAt: 1000,
    state: "active",
  });
function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error("Index fixture: " + message);
}
async function rejected(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    return platformErrorSchema.parse(error).code;
  }
  throw new Error("Index fixture: expected failure");
}
function nativeMember(target: object, key: string | symbol): unknown {
  const value: unknown = Reflect.get(target, key, target);
  return typeof value === "function" ? value.bind(target) : value;
}
/** Wrap real native requests only to abort after success or inject native quota. */
function controlledFactory(control: {
  abortAdd: boolean;
  quotaAdd: boolean;
  successObserved: boolean;
  dropComplete: boolean;
  completeObserved: boolean;
}): ArchiveIndexFactory {
  return {
    open(name, version) {
      const request = indexedDB.open(name, version);
      let wrapped: ArchiveIndexDatabase | undefined;
      return new Proxy(request, {
        get(target, key) {
          if (key !== "result") return nativeMember(target, key);
          if (wrapped) return wrapped;
          wrapped = new Proxy(target.result, {
            get(db, key) {
              if (key !== "transaction") return nativeMember(db, key);
              return (
                stores: string[],
                mode: "readonly" | "readwrite",
                options: { durability: "strict" },
              ) => {
                const tx = db.transaction(stores, mode, options);
                return new Proxy(tx, {
                  get(tx, key) {
                    if (key !== "objectStore") return nativeMember(tx, key);
                    return (name: string): ArchiveIndexStore =>
                      new Proxy(tx.objectStore(name), {
                        get(store, key) {
                          if (key !== "add" || name !== "names")
                            return nativeMember(store, key);
                          return (value: unknown) => {
                            if (control.quotaAdd) {
                              control.quotaAdd = false;
                              throw new DOMException(
                                "Synthetic quota",
                                "QuotaExceededError",
                              );
                            }
                            const added = store.add(
                              value,
                            ) as ArchiveIndexRequest<unknown> & {
                              addEventListener(
                                name: "success",
                                callback: () => void,
                                options: { once: true },
                              ): void;
                            };
                            if (control.abortAdd) {
                              control.abortAdd = false;
                              added.addEventListener(
                                "success",
                                () => {
                                  control.successObserved = true;
                                  tx.abort();
                                },
                                { once: true },
                              );
                            }
                            return added;
                          };
                        },
                        set: (target, key, value) =>
                          Reflect.set(target, key, value, target),
                      });
                  },
                  set: (target, key, value) => {
                    if (key === "oncomplete" && control.dropComplete) {
                      control.dropComplete = false;
                      target.oncomplete = () => {
                        control.completeObserved = true;
                      };
                      return true;
                    }
                    return Reflect.set(target, key, value, target);
                  },
                }) satisfies ArchiveIndexTransaction;
              };
            },
            set: (target, key, value) =>
              Reflect.set(target, key, value, target),
          });
          return wrapped;
        },
        set: (target, key, value) => Reflect.set(target, key, value, target),
      });
    },
  };
}
function nativeOpen(version: number): Promise<ArchiveIndexDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(archiveIndexDatabaseName, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error("Index fixture: native open failed"));
  });
}
export async function executeArchiveIndexProbe(
  operation: string,
  runId: string,
): Promise<Record<string, unknown>> {
  const owner = new AbortController(),
    control = {
      abortAdd: false,
      quotaAdd: false,
      successObserved: false,
      dropComplete: false,
      completeObserved: false,
    };
  const index = await openBrowserArchiveIndex(
      controlledFactory(control),
      owner.signal,
    ),
    current = job(runId),
    foreign = job(id(900), id(901));
  const peers: { dispose(): void }[] = [];
  try {
    check(await index.register(current, signal()), "initial registration");
    if (operation === "index-basic") {
      check(
        !(await index.register({ ...current, owner: foreign.owner }, signal())),
        "duplicate job overwrite",
      );
      check(
        (await index.read(runId, signal()))?.owner.userId ===
          current.owner.userId,
        "owner preserved",
      );
      check(
        await index.reserve(current, "key.age", signal()),
        "first reservation",
      );
      check(
        !(await index.reserve(current, "key.age", signal())),
        "duplicate reservation",
      );
      check(
        (await rejected(() =>
          index.reserve(
            { ...current, owner: foreign.owner },
            "manifest.age",
            signal(),
          ),
        )) === "cancelled",
        "foreign owner refused",
      );
      check(
        (await rejected(() =>
          index.reserve(job(id(999)), "key.age", signal()),
        )) === "cancelled",
        "missing job refused",
      );
      check(
        (await rejected(() =>
          index.reserve(current, "../key.age", signal()),
        )) === "invalid_input",
        "path refused",
      );
      check(
        (await rejected(() => index.read("foreign", signal()))) ===
          "invalid_input",
        "identifier refused",
      );
      check(
        (await rejected(() =>
          index.register({ ...current, passphrase: "forbidden" }, signal()),
        )) === "invalid_input",
        "metadata refused",
      );
      check(
        (await rejected(() => index.finishCleanup(current, signal()))) ===
          "cancelled",
        "active job protected",
      );
      return {
        state: "ok",
        duplicatesRefused: true,
        ownerPreserved: true,
        invalidRefused: true,
      };
    }
    if (operation === "index-rollback") {
      control.abortAdd = true;
      check(
        (await rejected(() => index.reserve(current, "key.age", signal()))) ===
          "recovery_failed",
        "success before abort must reject",
      );
      check(control.successObserved, "native request success observed");
      check(
        await index.reserve(current, "key.age", signal()),
        "aborted reservation rolled back",
      );
      check(
        !(await index.reserve(current, "key.age", signal())),
        "committed reservation remains",
      );
      control.quotaAdd = true;
      check(
        (await rejected(() =>
          index.reserve(current, "manifest.age", signal()),
        )) === "recovery_storage",
        "quota classified",
      );
      check(
        await index.reserve(current, "manifest.age", signal()),
        "quota failure rolled back",
      );
      return {
        state: "ok",
        successBeforeAbort: true,
        rollback: true,
        quotaRetry: true,
      };
    }
    if (operation === "index-concurrency") {
      const peer = await openBrowserArchiveIndex(indexedDB, signal());
      peers.push(peer);
      const values = await Promise.all([
        index.reserve(current, "key.age", signal()),
        peer.reserve(current, "key.age", signal()),
      ]);
      check(values.filter(Boolean).length === 1, "one concurrent reservation");
      check(
        !(await peer.reserve(current, "key.age", signal())),
        "durable duplicate",
      );
      return { state: "ok", winners: 1 };
    }
    if (operation === "index-cleanup") {
      check(await index.register(foreign, signal()), "foreign job registered");
      check(
        await index.reserve(foreign, "key.age", signal()),
        "foreign name reserved",
      );
      check(
        await index.reserve(foreign, id(1000) + ".age", signal()),
        "same entry name in another job",
      );
      for (let offset = 0; offset < 257; offset += 4) {
        const results = await Promise.all(
          Array.from({ length: Math.min(4, 257 - offset) }, (_, n) =>
            index.reserve(current, id(1000 + offset + n) + ".age", signal()),
          ),
        );
        check(results.every(Boolean), "cleanup names reserved");
      }
      const first = await index.purgeNames(current, signal());
      check(first.removed === 256 && !first.done, "first cleanup bound");
      check(
        (await index.read(runId, signal()))?.state === "cleanup",
        "cleanup committed",
      );
      check(
        (await rejected(() => index.reserve(current, "key.age", signal()))) ===
          "cancelled",
        "no reservation during cleanup",
      );
      check(
        !(await index.finishCleanup(current, signal())),
        "remaining names protected",
      );
      const second = await index.purgeNames(current, signal());
      check(second.removed === 1 && second.done, "last cleanup bound");
      check(await index.finishCleanup(current, signal()), "final job removed");
      check(
        (await index.read(runId, signal())) === null,
        "owned metadata absent",
      );
      check(
        (await index.read(foreign.id, signal()))?.state === "active",
        "foreign metadata preserved",
      );
      check(
        !(await index.reserve(foreign, "key.age", signal())),
        "foreign names preserved",
      );
      check(
        !(await index.reserve(foreign, id(1000) + ".age", signal())),
        "same-name foreign reservation preserved",
      );
      const empty = job(id(902));
      check(await index.register(empty, signal()), "empty job created");
      const emptyBatch = await index.purgeNames(empty, signal());
      check(
        emptyBatch.removed === 0 && emptyBatch.done,
        "empty job cleanup commits",
      );
      check(
        await index.finishCleanup(empty, signal()),
        "empty metadata removed",
      );
      check(
        (await index.read(empty.id, signal())) === null,
        "empty metadata absent",
      );
      return {
        state: "ok",
        emptyRemoved: true,
        batches: [256, 1],
        ownedAbsent: true,
        foreignPreserved: true,
      };
    }
    if (operation === "index-pagination") {
      // Together with the initial job, this crosses one complete 64-job page.
      for (let n = 100; n < 164; n++)
        check(await index.register(job(id(n)), signal()), "page registration");
      const first = await index.list(null, signal());
      check(
        first.jobs.length === 64 && first.next !== null,
        "first page bounded",
      );
      const second = await index.list(first.next, signal());
      check(
        second.jobs.length === 1 && second.next === null,
        "last page bounded",
      );
      check(
        new Set([...first.jobs, ...second.jobs].map((job) => job.id)).size ===
          65,
        "page identities unique",
      );
      const none = await index.list(
        "ffffffff-ffff-4fff-8fff-ffffffffffff",
        signal(),
      );
      check(
        none.jobs.length === 0 && none.next === null,
        "cursor beyond final job",
      );
      return { state: "ok", pages: [64, 1], unique: 65 };
    }
    if (operation === "index-lifetime") {
      const reads = Array.from({ length: 4 }, () =>
        index.read(runId, signal()),
      );
      check(
        (await rejected(() => index.read(runId, signal()))) === "retry_later",
        "bounded transaction admission",
      );
      await Promise.all(reads);
      const request = new AbortController(),
        pending = index.reserve(current, "key.age", request.signal);
      request.abort();
      check(
        (await rejected(() => pending)) === "cancelled",
        "transaction cancelled",
      );
      check(
        await index.reserve(current, "key.age", signal()),
        "cancelled transaction rolled back",
      );
      owner.abort();
      check(index.signal.aborted, "owner invalidation signal");
      check(
        (await rejected(() => index.read(runId, signal()))) === "cancelled",
        "owner invalidated",
      );
      const fresh = await openBrowserArchiveIndex(indexedDB, signal());
      peers.push(fresh);
      check(
        !(await fresh.reserve(current, "key.age", signal())),
        "committed index survives close",
      );
      return { state: "ok", cancelled: true, durable: true };
    }
    if (operation === "index-deadline") {
      control.dropComplete = true;
      check(
        (await rejected(() => index.reserve(current, "key.age", signal()))) ===
          "retry_later",
        "missing commit delivery bounded",
      );
      check(control.completeObserved, "actual commit observed independently");
      check(
        !(await index.reserve(current, "key.age", signal())),
        "timeout does not claim rollback",
      );
      return {
        state: "ok",
        commitObserved: true,
        deadlineRefused: true,
        committedDataPreserved: true,
      };
    }
    if (operation === "index-version") {
      const openingOwner = new AbortController();
      const opening = openBrowserArchiveIndex(indexedDB, openingOwner.signal);
      openingOwner.abort();
      check(
        (await rejected(() => opening)) === "cancelled",
        "pending open cancelled",
      );
      // The upgrade cannot finish if the cancelled open leaks its late connection.
      const newer = await nativeOpen(2);
      try {
        check(index.signal.aborted, "version change invalidation signal");
        check(
          (await rejected(() => index.read(runId, signal()))) === "cancelled",
          "version change invalidated owner",
        );
      } finally {
        newer.close();
      }
      check(
        (await rejected(() => openBrowserArchiveIndex(indexedDB, signal()))) ===
          "recovery_failed",
        "unsupported later version refused",
      );
      return {
        state: "ok",
        versionChangeClosed: true,
        laterVersionRefused: true,
        cancelledOpenClosed: true,
      };
    }
    if (operation === "index-blocked") {
      index.dispose();
      const blocker = await nativeOpen(1);
      blocker.onversionchange = () => {
        /* Hold the fixture connection until blocked is observed. */
      };
      try {
        check(
          (await rejected(() =>
            openBrowserArchiveIndex(
              { open: (name) => indexedDB.open(name, 2) },
              signal(),
            ),
          )) === "retry_later",
          "blocked upgrade bounded",
        );
      } finally {
        blocker.close();
      }
      const fresh = await openBrowserArchiveIndex(indexedDB, signal());
      peers.push(fresh);
      check(
        (await fresh.read(runId, signal()))?.id === runId,
        "abandoned upgrade did not replace schema",
      );
      return { state: "ok", blockedRefused: true, lateUpgradeAborted: true };
    }
    throw new Error("Index fixture: unknown operation");
  } finally {
    index.dispose();
    for (const peer of peers) peer.dispose();
  }
}
