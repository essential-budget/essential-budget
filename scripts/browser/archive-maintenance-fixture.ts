import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  archiveJobDirectory,
  archiveJobLockName,
  archiveOwnerFile,
  archiveStagingDirectory,
  encodeArchiveJobOwner,
} from "../../packages/core/src/archive-job-files.js";
import type { ArchiveIndexFactory } from "../../packages/platform/src/browser-archive-index-ports.js";
import { archiveIndexDatabaseName } from "../../packages/platform/src/browser-archive-index.js";

declare const indexedDB: ArchiveIndexFactory;
declare const Worker: {
  new (url: string): {
    postMessage(value: unknown): void;
    terminate(): void;
    onmessage: ((event: { data: unknown }) => void) | null;
    onerror: (() => void) | null;
  };
};
interface Directory {
  getDirectoryHandle(name: string): Promise<Directory>;
  getFileHandle(
    name: string,
  ): Promise<{ getFile(): Promise<{ text(): Promise<string> }> }>;
  removeEntry(name: string): Promise<void>;
}
declare const navigator: { storage: { getDirectory(): Promise<Directory> } };

export async function loadWithCleanup(
  page: Page,
  load: () => Promise<unknown>,
) {
  await Promise.all([
    page.waitForEvent("worker", {
      predicate: (worker) =>
        worker.url().includes("archive-maintenance.worker"),
      timeout: 10000,
    }),
    load(),
  ]);
  await expect
    .poll(
      () =>
        page
          .workers()
          .filter((worker) =>
            worker.url().includes("archive-maintenance.worker"),
          ).length,
    )
    .toBe(0);
}
/** Test-only native seed. It writes canonical ownership and synthetic scratch
 * bytes under the same lock used by production; no application cleanup is mocked. */
export async function seedArchive(
  page: Page,
  options: {
    held?: boolean;
    foreign?: boolean;
    indexed?: boolean;
    names?: number;
  } = {},
) {
  const job = {
    id: randomUUID(),
    owner: {
      connectionId: randomUUID(),
      generation: 1,
      mode: "hosted",
      instanceId: randomUUID(),
      userId: randomUUID(),
    },
    createdAt: 1000,
    state: "active",
  } as const;
  const input = {
    job,
    namespace: archiveStagingDirectory,
    directory: archiveJobDirectory(job.id),
    lock: archiveJobLockName(job.id),
    ownerFile: archiveOwnerFile,
    marker: Array.from(encodeArchiveJobOwner(job)),
    database: archiveIndexDatabaseName,
    ...options,
  };
  await page.evaluate(async (input) => {
    const source = `onmessage = async event => {
      const input = event.data;
      try {
        await navigator.locks.request(input.lock, {ifAvailable:true}, async lock => {
          if (!lock) throw new Error('Fixture lock unavailable');
          const root = await navigator.storage.getDirectory();
          const namespace = await root.getDirectoryHandle(input.namespace,{create:true});
          const directory = await namespace.getDirectoryHandle(input.directory,{create:true});
          for (const [name,bytes] of [[input.ownerFile,new Uint8Array(input.marker)],['archive.zip',new TextEncoder().encode('synthetic encrypted scratch')],...(input.foreign ? [['unverified.txt',new TextEncoder().encode('preserve synthetic foreign bytes')]]:[])]) {
            const file=await directory.getFileHandle(name,{create:true});
            const handle=await file.createSyncAccessHandle();
            try { if(handle.write(bytes)!==bytes.length) throw new Error('Incomplete fixture write'); handle.flush(); } finally {handle.close();}
          }
          if(input.indexed) {
            const database=await new Promise((resolve,reject)=>{const request=indexedDB.open(input.database,1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
            try { await new Promise((resolve,reject)=>{ const tx=database.transaction(['jobs','names'],'readwrite');tx.objectStore('jobs').add(input.job);for(let n=0;n<(input.names??0);n++)tx.objectStore('names').add({jobId:input.job.id,name:'00000000-0000-4000-8000-'+String(n+1).padStart(12,'0')+'.age'});tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error); }); } finally {database.close();}
          }
          postMessage({state:'ready'});
          if(input.held) await new Promise(()=>{});
        });
      } catch { postMessage({state:'failed'}); }
      close();
    };`;
    const url = URL.createObjectURL(
      new Blob([source], { type: "text/javascript" }),
    );
    const worker = new Worker(url);
    (
      globalThis as unknown as { archiveSeedWorker: { terminate(): void } }
    ).archiveSeedWorker = worker;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          worker.terminate();
          reject(new Error("Fixture seed timed out"));
        }, 10000);
        worker.onmessage = (event) => {
          clearTimeout(timer);
          if (JSON.stringify(event.data) === JSON.stringify({ state: "ready" }))
            resolve();
          else {
            worker.terminate();
            reject(new Error("Fixture seed failed"));
          }
        };
        worker.onerror = () => {
          clearTimeout(timer);
          worker.terminate();
          reject(new Error("Fixture seed Worker failed"));
        };
        worker.postMessage(input);
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }, input);
  return input;
}
export function stopArchiveSeed(page: Page) {
  return page.evaluate(() =>
    (
      globalThis as unknown as { archiveSeedWorker: { terminate(): void } }
    ).archiveSeedWorker.terminate(),
  );
}
export function archiveExists(page: Page, directory: string) {
  return page.evaluate(
    async ({ namespace, directory }) => {
      try {
        await (
          await (
            await navigator.storage.getDirectory()
          ).getDirectoryHandle(namespace)
        ).getDirectoryHandle(directory);
        return true;
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError")
          return false;
        throw error;
      }
    },
    { namespace: archiveStagingDirectory, directory },
  );
}
export function foreignBytes(page: Page, directory: string) {
  return page.evaluate(
    async ({ namespace, directory }) =>
      (
        await (
          await (
            await (
              await (
                await navigator.storage.getDirectory()
              ).getDirectoryHandle(namespace)
            ).getDirectoryHandle(directory)
          ).getFileHandle("unverified.txt")
        ).getFile()
      ).text(),
    { namespace: archiveStagingDirectory, directory },
  );
}
export function removeSyntheticForeignFile(page: Page, directory: string) {
  return page.evaluate(
    async ({ namespace, directory }) =>
      (
        await (
          await (
            await navigator.storage.getDirectory()
          ).getDirectoryHandle(namespace)
        ).getDirectoryHandle(directory)
      ).removeEntry("unverified.txt"),
    { namespace: archiveStagingDirectory, directory },
  );
}

export function readArchiveIndex(page: Page, jobId: string) {
  return page.evaluate(
    async ({ databaseName, jobId }) => {
      const database = await new Promise<
        ReturnType<ArchiveIndexFactory["open"]>["result"]
      >((resolve, reject) => {
        const opening = indexedDB.open(databaseName, 1);
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(new Error("Fixture index read failed"));
      });
      try {
        return await new Promise<{ job: unknown; name: unknown }>(
          (resolve, reject) => {
            const tx = database.transaction(["jobs", "names"], "readonly", {
              durability: "strict",
            });
            const job = tx.objectStore("jobs").get(jobId),
              names = tx.objectStore("names").index("byJob").openCursor(jobId);
            tx.oncomplete = () =>
              resolve({
                job: job.result ?? null,
                name: names.result?.value ?? null,
              });
            tx.onabort = () =>
              reject(new Error("Fixture index transaction failed"));
          },
        );
      } finally {
        database.close();
      }
    },
    { databaseName: archiveIndexDatabaseName, jobId },
  );
}
