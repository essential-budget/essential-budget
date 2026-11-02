import {
  archiveJobEntrySchema,
  archiveOwnerFile,
  archiveOwnerMaxBytes,
  decodeArchiveJobOwner,
} from "@essential-budget/core/archive-job-files";
import { DomainError } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import type { ArchiveJob } from "@essential-budget/core/archive-staging";
import type { ArchiveJobDirectory } from "./browser-archive-job-ports.js";
import type { createBrowserArchiveResources } from "./browser-archive-resources.js";
import { openBrowserArchiveSource } from "./browser-archive-source.js";
import { interruptible } from "./async-request.js";
type Resources = ReturnType<typeof createBrowserArchiveResources>;

export async function findArchiveDirectory(
  resources: Resources,
  parent: ArchiveJobDirectory,
  name: string,
): Promise<ArchiveJobDirectory | null> {
  try {
    return await resources.effect(() => parent.getDirectoryHandle(name));
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      return null;
    throw error;
  }
}

/** Read at most the fixed files plus one disqualifying entry. */
export async function readArchiveChildren(
  resources: Resources,
  directory: ArchiveJobDirectory,
): Promise<string[] | null> {
  const iterator = directory.entries(),
    maximum = archiveJobEntrySchema.shape.name.options.length,
    names: string[] = [];
  let foreign = false,
    failed = false,
    error: unknown;
  try {
    for (let i = 0; i <= maximum; i++) {
      const next = await resources.effect(() => iterator.next());
      if (next.done) break;
      const [name, entry] = next.value,
        parsed = archiveJobEntrySchema.safeParse({ name, kind: entry.kind });
      if (!parsed.success || names.includes(name) || i === maximum) {
        foreign = true;
        break;
      }
      names.push(parsed.data.name);
    }
  } catch (caught) {
    failed = true;
    error = caught;
  }
  if (iterator.return) {
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 1000);
    try {
      await interruptible(iterator.return(), controller.signal);
    } catch (caught) {
      if (!failed) {
        failed = true;
        error = caught;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  if (failed) throw error;
  return foreign ? null : names;
}

export async function readArchiveOwner(
  resources: Resources,
  directory: ArchiveJobDirectory,
  name: string,
): Promise<
  | { state: "valid"; job: Readonly<ArchiveJob> }
  | { state: "missing" | "invalid" | "foreign" }
> {
  let native;
  try {
    native = await resources.effect(() =>
      directory.getFileHandle(archiveOwnerFile),
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError")
      return { state: "missing" };
    throw error;
  }
  const source = await openBrowserArchiveSource(
    resources.file(archiveOwnerFile, native),
    resources.signal,
  );
  let result: Awaited<ReturnType<typeof readArchiveOwner>>, closed: boolean;
  try {
    if (source.byteLength > archiveOwnerMaxBytes) result = { state: "foreign" };
    else {
      const bytes = await source.read(
        { offset: 0, length: source.byteLength },
        resources.signal,
      );
      try {
        result = { state: "valid", job: decodeArchiveJobOwner(bytes, name) };
      } catch (error) {
        result = {
          state:
            error instanceof DomainError && error.code === "cancelled"
              ? "foreign"
              : "invalid",
        };
      }
    }
  } finally {
    closed = (await source.dispose()) === "confirmed";
  }
  if (!closed) throw platformError("retry_later");
  return result;
}

/** Preserve unknown files. Delete the ownership marker last and never recurse. */
export async function removeArchiveDirectory(
  resources: Resources,
  parent: ArchiveJobDirectory,
  name: string,
  directory: ArchiveJobDirectory,
  children: string[],
): Promise<void> {
  for (const child of [
    ...children.filter((child) => child !== archiveOwnerFile),
    ...children.filter((child) => child === archiveOwnerFile),
  ]) {
    try {
      await resources.effect(() => directory.removeEntry(child), true);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError"))
        throw error;
    }
  }
  try {
    await resources.effect(() => parent.removeEntry(name), true);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError"))
      throw error;
  }
  if (await findArchiveDirectory(resources, parent, name))
    throw platformError("retry_later");
}
