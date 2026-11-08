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
  abortPut: boolean;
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
                          if (
                            (key !== "add" && key !== "put") ||
                            name !== "names"
                          )
                            return nativeMember(store, key);
                          return (value: unknown) => {
                            if (key === "add" && control.quotaAdd) {
                              control.quotaAdd = false;
                              throw new DOMException(
                                "Synthetic quota",
                                "QuotaExceededError",
                              );
                            }
                            const added = store[key](
                              value,
                            ) as ArchiveIndexRequest<unknown> & {
                              addEventListener(
                                name: "success",
                                callback: () => void,
                                options: { once: true },
                              ): void;
                            };
                            if (
                              key === "add"
                                ? control.abortAdd
                                : control.abortPut
                            ) {
                              if (key === "add") control.abortAdd = false;
                              else control.abortPut = false;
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
      abortPut: false,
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
    if (operation === "index-image-reservations") {
      const objectId = id(800);
      check(
        await index.reserve(current, objectId + ".age", signal()),
        "same UUID archive entry allowed",
      );
      check(
        await index.reserveImage(current, objectId, signal()),
        "separate image namespace",
      );
      check(
        !(await index.reserveImage(current, objectId, signal())),
        "global image duplicate refused",
      );
      check(await index.register(foreign, signal()), "foreign image job");
      check(
        await index.reserveImage(foreign, objectId, signal()),
        "same image ID in foreign job",
      );
      check(
        (await rejected(() =>
          index.reserveImage(
            { ...current, owner: foreign.owner },
            id(801),
            signal(),
          ),
        )) === "cancelled",
        "foreign owner cannot reserve image",
      );
      check(
        (await rejected(() =>
          index.reserveImage(current, "image:" + objectId, signal()),
        )) === "invalid_input",
        "technical prefix cannot enter UUID boundary",
      );
      const peer = await openBrowserArchiveIndex(indexedDB, signal());
      peers.push(peer);
      const winners = await Promise.all([
        index.reserveImage(current, id(801), signal()),
        peer.reserveImage(current, id(801), signal()),
      ]);
      check(
        winners.filter(Boolean).length === 1,
        "one image winner across connections",
      );
      control.abortAdd = true;
      check(
        (await rejected(() =>
          index.reserveImage(current, id(802), signal()),
        )) === "recovery_failed",
        "image request success before rollback",
      );
      check(control.successObserved, "native image request observed");
      check(
        await index.reserveImage(current, id(802), signal()),
        "image rollback permits retry",
      );
      control.quotaAdd = true;
      check(
        (await rejected(() =>
          index.reserveImage(current, id(803), signal()),
        )) === "recovery_storage",
        "image quota preserved",
      );
      check(
        await index.reserveImage(current, id(803), signal()),
        "image quota permits retry",
      );
      const cleanup = await index.purgeNames(current, signal());
      check(cleanup.done && cleanup.removed === 5, "mixed namespace cleanup");
      check(await index.finishCleanup(current, signal()), "image job removed");
      check(
        !(await index.reserveImage(foreign, objectId, signal())),
        "foreign image reservation retained",
      );
      return {
        state: "ok",
        separateNamespace: true,
        concurrentWinners: 1,
        rollback: true,
        cleanup: true,
        foreignPreserved: true,
      };
    }
    if (operation.startsWith("index-entry-")) {
      const locator = { name: "key.age", centralOffset: 500, centralBytes: 73 },
        manifest = {
          name: "manifest.age",
          centralOffset: 573,
          centralBytes: 78,
        };
      if (operation === "index-entry-basic") {
        check(
          await index.reserveEntry(current, locator, signal()),
          "entry reserved",
        );
        check(
          !(await index.reserve(current, locator.name, signal())),
          "plain reservation cannot replace entry",
        );
        check(
          !(await index.reserveEntry(
            current,
            { ...locator, centralOffset: 600 },
            signal(),
          )),
          "entry cannot overwrite locator",
        );
        check(
          (await rejected(() =>
            index.takeEntry(
              { ...current, owner: foreign.owner },
              locator.name,
              signal(),
            ),
          )) === "cancelled",
          "foreign owner cannot consume entry",
        );
        const taken = await index.takeEntry(current, locator.name, signal());
        check(
          taken.centralOffset === 500 &&
            taken.name === locator.name &&
            Object.isFrozen(taken),
          "committed immutable locator",
        );
        check(
          (await rejected(() =>
            index.takeEntry(current, locator.name, signal()),
          )) === "recovery_invalid",
          "reuse refused",
        );
        check(
          (await rejected(() =>
            index.takeEntry(current, manifest.name, signal()),
          )) === "recovery_invalid",
          "missing entry refused",
        );
        check(
          await index.reserve(current, manifest.name, signal()),
          "legacy name reservation",
        );
        check(
          !(await index.reserveEntry(current, manifest, signal())),
          "entry cannot replace legacy reservation",
        );
        check(
          (await rejected(() =>
            index.takeEntry(current, manifest.name, signal()),
          )) === "recovery_invalid",
          "plain reservation cannot supply locator",
        );
        check(
          (await rejected(() =>
            index.reserveEntry(
              current,
              { ...locator, centralOffset: -1 },
              signal(),
            ),
          )) === "invalid_input",
          "unsafe locator refused",
        );
        check(
          (await rejected(() =>
            index.takeEntry(current, "../key.age", signal()),
          )) === "invalid_input",
          "unsafe lookup refused",
        );
        return {
          state: "ok",
          entriesBound: true,
          immutable: true,
          reuseRefused: true,
        };
      }
      if (operation === "index-entry-concurrency") {
        const peer = await openBrowserArchiveIndex(indexedDB, signal());
        peers.push(peer);
        const reservations = await Promise.all([
          index.reserveEntry(current, locator, signal()),
          peer.reserveEntry(current, locator, signal()),
        ]);
        check(
          reservations.filter(Boolean).length === 1,
          "one entry reservation winner",
        );
        const consumption = await Promise.allSettled([
          index.takeEntry(current, locator.name, signal()),
          peer.takeEntry(current, locator.name, signal()),
        ]);
        check(
          consumption.filter((item) => item.status === "fulfilled").length ===
            1,
          "one committed entry consumption",
        );
        for (const item of consumption)
          if (item.status === "rejected")
            check(
              platformErrorSchema.parse(item.reason).code ===
                "recovery_invalid",
              "duplicate consumption refused",
            );
        return { state: "ok", reservationWinners: 1, consumptionWinners: 1 };
      }
      if (operation === "index-entry-rollback") {
        control.abortAdd = true;
        check(
          (await rejected(() =>
            index.reserveEntry(current, locator, signal()),
          )) === "recovery_failed",
          "entry reservation abort after success",
        );
        check(
          control.successObserved,
          "entry add request succeeded before abort",
        );
        check(
          await index.reserveEntry(current, locator, signal()),
          "entry add rolled back",
        );
        control.successObserved = false;
        control.abortPut = true;
        check(
          (await rejected(() =>
            index.takeEntry(current, locator.name, signal()),
          )) === "recovery_failed",
          "entry consumption abort after success",
        );
        check(
          control.successObserved,
          "entry put request succeeded before abort",
        );
        check(
          (await index.takeEntry(current, locator.name, signal()))
            .centralOffset === locator.centralOffset,
          "consumption rolled back",
        );
        control.quotaAdd = true;
        check(
          (await rejected(() =>
            index.reserveEntry(current, manifest, signal()),
          )) === "recovery_storage",
          "entry quota classified",
        );
        check(
          await index.reserveEntry(current, manifest, signal()),
          "quota did not reserve entry",
        );
        return {
          state: "ok",
          addRollback: true,
          consumeRollback: true,
          quotaRetry: true,
        };
      }
      if (operation === "index-entry-deadline") {
        check(
          await index.reserveEntry(current, locator, signal()),
          "entry prepared for lost commit",
        );
        control.dropComplete = true;
        check(
          (await rejected(() =>
            index.takeEntry(current, locator.name, signal()),
          )) === "retry_later",
          "lost entry commit delivery bounded",
        );
        check(control.completeObserved, "native entry commit observed");
        const peer = await openBrowserArchiveIndex(indexedDB, signal());
        peers.push(peer);
        check(
          (await rejected(() =>
            peer.takeEntry(current, locator.name, signal()),
          )) === "recovery_invalid",
          "lost acknowledgment does not undo consumption",
        );
        return { state: "ok", commitObserved: true, consumedPreserved: true };
      }
      if (operation === "index-entry-corrupt") {
        check(
          await index.reserveEntry(current, locator, signal()),
          "entry before native corruption",
        );
        const native = await nativeOpen(1);
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = native.transaction(["names"], "readwrite", {
              durability: "strict",
            });
            tx.oncomplete = resolve;
            tx.onabort = () =>
              reject(
                new Error("Index fixture: corrupt record transaction failed"),
              );
            tx.objectStore("names").put({
              jobId: current.id,
              name: locator.name,
              consumed: false,
              locator: { ...locator, centralOffset: Number.MAX_SAFE_INTEGER },
            });
          });
        } finally {
          native.close();
        }
        check(
          (await rejected(() =>
            index.takeEntry(current, locator.name, signal()),
          )) === "recovery_invalid",
          "corrupt native index row refused",
        );
        const cleaned = await index.purgeNames(current, signal());
        check(
          cleaned.removed === 1 && cleaned.done,
          "corrupt technical row cleanable",
        );
        check(
          await index.finishCleanup(current, signal()),
          "corrupt index job removed",
        );
        return { state: "ok", corruptRefused: true, cleanup: true };
      }
      if (operation === "index-entry-cleanup") {
        check(await index.register(foreign, signal()), "foreign entry job");
        check(
          await index.reserveEntry(foreign, locator, signal()),
          "foreign indexed entry",
        );
        for (let n = 0; n < 257; n++)
          check(
            await index.reserveEntry(
              current,
              {
                name: id(1000 + n) + ".age",
                centralOffset: 1000 + n * 106,
                centralBytes: 106,
              },
              signal(),
            ),
            "indexed cleanup entry",
          );
        const first = await index.purgeNames(current, signal());
        check(first.removed === 256 && !first.done, "bounded indexed cleanup");
        check(
          (await rejected(() =>
            index.takeEntry(current, id(1256) + ".age", signal()),
          )) === "cancelled",
          "cleanup prevents consumption",
        );
        check(
          !(await index.finishCleanup(current, signal())),
          "remaining indexed record protected",
        );
        const last = await index.purgeNames(current, signal());
        check(last.removed === 1 && last.done, "last indexed cleanup");
        check(
          await index.finishCleanup(current, signal()),
          "indexed job removed",
        );
        check(
          (await index.takeEntry(foreign, locator.name, signal()))
            .centralOffset === locator.centralOffset,
          "foreign indexed entry preserved",
        );
        return { state: "ok", batches: [256, 1], foreignPreserved: true };
      }
      throw new Error("Index fixture: unknown entry operation");
    }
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
