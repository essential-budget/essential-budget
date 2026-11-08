import type { ArchiveFileAccessHandle } from "./browser-archive-access.js";
import type {
  ArchiveSourceFileHandle,
  ArchiveReadAccessHandle,
} from "./browser-archive-source.js";
import type { ArchiveIndexFactory } from "./browser-archive-index-ports.js";

export interface ArchiveJobFile extends ArchiveSourceFileHandle {
  createSyncAccessHandle(): Promise<
    ArchiveFileAccessHandle & ArchiveReadAccessHandle
  >;
  getFile(): Promise<unknown>;
}
export interface ArchiveJobDirectory {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<ArchiveJobDirectory>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<ArchiveJobFile>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterableIterator<[string, { readonly kind: string }]>;
}
interface ArchiveJobStorage {
  getDirectory(): Promise<ArchiveJobDirectory>;
}
export interface ArchiveJobLocks {
  request<T>(
    name: string,
    options: { ifAvailable: true },
    work: (lock: object | null) => Promise<T>,
  ): Promise<T>;
}
export interface ArchiveJobEnvironment {
  storage: ArchiveJobStorage;
  locks: ArchiveJobLocks;
  indexedDB: ArchiveIndexFactory;
}
