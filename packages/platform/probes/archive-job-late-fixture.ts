import type {
  ArchiveJobDirectory,
  ArchiveJobEnvironment,
  ArchiveJobFile,
} from "../src/browser-archive-job-ports.js";

/** Perform the real native mutation, then withhold only its acknowledgment.
 * These controls establish uncertain-result ownership, not actual OS stalls. */
export function delayedArchiveEnvironment(
  native: ArchiveJobEnvironment,
  kind: string,
) {
  let started: (() => void) | undefined;
  const observed = new Promise<void>((resolve) => {
    started = resolve;
  });
  function delay<T>(): Promise<T> {
    started?.();
    return new Promise(() => {
      /* Parent terminates this dedicated Worker. */
    });
  }
  function file(target: ArchiveJobFile, name: string): ArchiveJobFile {
    return {
      getFile: () => target.getFile(),
      async createSyncAccessHandle() {
        const handle = await target.createSyncAccessHandle();
        if (name === "archive.zip" && kind === "acquire") return delay();
        return {
          getSize: () => handle.getSize(),
          read: (bytes, options) => handle.read(bytes, options),
          async close() {
            await handle.close();
            if (name === "archive.zip" && kind === "close") await delay<void>();
          },
          async write(bytes, options) {
            const count = await handle.write(bytes, options);
            return name === "archive.zip" && kind === "write"
              ? delay<number>()
              : count;
          },
          async flush() {
            await handle.flush();
            if (name === "archive.zip" && kind === "flush") await delay<void>();
          },
        };
      },
    };
  }
  function directory(target: ArchiveJobDirectory): ArchiveJobDirectory {
    return {
      async getDirectoryHandle(name, options) {
        const value = await target.getDirectoryHandle(name, options);
        if (name.startsWith("job-") && options?.create && kind === "create")
          return delay();
        return directory(value);
      },
      async getFileHandle(name, options) {
        const value = await target.getFileHandle(name, options);
        if (name === "archive.zip" && options?.create && kind === "file")
          return delay();
        return file(value, name);
      },
      async removeEntry(name, options) {
        await target.removeEntry(name, options);
        if (name === "archive.zip" && kind === "remove") await delay<void>();
      },
      entries: () => target.entries(),
    };
  }
  return {
    started: observed,
    environment: {
      ...native,
      storage: {
        getDirectory: async () =>
          directory(await native.storage.getDirectory()),
      },
    } satisfies ArchiveJobEnvironment,
  };
}
