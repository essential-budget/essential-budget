/** Minimal native IndexedDB ports. Production callers supply the browser factory;
 * effect tests may wrap actual requests without adding hooks to the storage API. */
export interface ArchiveIndexEvent {
  preventDefault(): void;
  stopPropagation(): void;
}
export interface ArchiveIndexRequest<T> {
  readonly result: T;
  readonly error: { readonly name: string } | null;
  onsuccess: ((event: ArchiveIndexEvent) => void) | null;
  onerror: ((event: ArchiveIndexEvent) => void) | null;
}
interface ArchiveIndexCursor {
  readonly value: unknown;
  readonly primaryKey: unknown;
  continue(key?: string): void;
  delete(): ArchiveIndexRequest<unknown>;
}
export interface ArchiveIndexStore {
  add(value: unknown): ArchiveIndexRequest<unknown>;
  put(value: unknown): ArchiveIndexRequest<unknown>;
  get(key: string | string[]): ArchiveIndexRequest<unknown>;
  delete(key: string): ArchiveIndexRequest<unknown>;
  openCursor(): ArchiveIndexRequest<ArchiveIndexCursor | null>;
  index(name: string): {
    openCursor(key: string): ArchiveIndexRequest<ArchiveIndexCursor | null>;
  };
  createIndex(name: string, keyPath: string): unknown;
}
export interface ArchiveIndexTransaction {
  readonly error: { readonly name: string } | null;
  oncomplete: (() => void) | null;
  onabort: (() => void) | null;
  objectStore(name: string): ArchiveIndexStore;
  abort(): void;
}
export interface ArchiveIndexDatabase {
  onversionchange: (() => void) | null;
  onclose: (() => void) | null;
  close(): void;
  createObjectStore(
    name: string,
    options: { keyPath: string | string[] },
  ): ArchiveIndexStore;
  transaction(
    stores: string[],
    mode: "readonly" | "readwrite",
    options: { durability: "strict" },
  ): ArchiveIndexTransaction;
}
export interface ArchiveIndexFactory {
  open(
    name: string,
    version: number,
  ): ArchiveIndexRequest<ArchiveIndexDatabase> & {
    readonly transaction: ArchiveIndexTransaction | null;
    onupgradeneeded: (() => void) | null;
    onblocked: (() => void) | null;
  };
}
