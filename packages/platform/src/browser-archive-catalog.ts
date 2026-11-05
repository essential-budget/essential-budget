import { countSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  captureArchiveCatalogScan,
  requireArchiveCatalogConsumed,
} from "@essential-budget/core/archive-entry-index";
import { scanPortableZip, readPortableZipEntry } from "./portable-zip-read.js";
import type { openBrowserArchiveSelection } from "./browser-archive-selection.js";

/** Own the selected archive through a complete structural scan and consume-once
 * indexed reads. No complete entry list or ciphertext inventory is held in memory.
 * Authentication and row authorization still precede any financial restore write. */
export async function indexBrowserArchiveSelection(
  selected: Awaited<ReturnType<typeof openBrowserArchiveSelection>>,
) {
  const source = selected.source,
    owner = selected.signal,
    reserveEntry = selected.reserveEntry,
    takeEntry = selected.takeEntry,
    reserveImage = selected.reserveImage,
    release = selected.dispose;
  let closed = false,
    busy = false,
    consumed = 0;
  function active() {
    if (closed || owner.aborted) throw platformError("cancelled");
  }
  function dispose() {
    closed = true;
    return release();
  }
  async function admitted<T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    active();
    if (busy) throw platformError("retry_later");
    if (signal.aborted) throw platformError("cancelled");
    busy = true;
    const operation = new AbortController(),
      cancel = () => operation.abort();
    const signals = [owner, signal];
    for (const bound of signals) {
      bound.addEventListener("abort", cancel, { once: true });
      if (bound.aborted) cancel();
    }
    try {
      const result = await work(operation.signal);
      active();
      if (operation.signal.aborted) throw platformError("cancelled");
      return result;
    } catch (error) {
      const failure = signal.aborted
        ? platformError("cancelled")
        : archiveIndexFailure(error);
      await dispose();
      throw failure;
    } finally {
      for (const bound of signals) bound.removeEventListener("abort", cancel);
      operation.abort();
      busy = false;
    }
  }
  try {
    active();
    let entries = 0,
      key = false,
      manifest = false;
    const scanning = scanPortableZip({
      source,
      signal: owner,
      reserveName: (_name, signal, locator) => reserveEntry(locator, signal),
    });
    try {
      for await (const part of scanning) {
        active();
        entries = countSchema.parse(entries + 1);
        if (part.entry.name === "key.age") key = true;
        if (part.entry.name === "manifest.age") manifest = true;
      }
    } finally {
      await scanning.return();
    }
    const summary = captureArchiveCatalogScan({ entries, key, manifest });
    active();
    return Object.freeze({
      entries: summary.entries,
      byteLength: source.byteLength,
      signal: owner,
      dispose,
      read(name: string, signal: AbortSignal) {
        return admitted(signal, async (signal) => {
          const locator = await takeEntry(name, signal);
          const bytes = await readPortableZipEntry({ source, locator, signal });
          active();
          if (signal.aborted) throw platformError("cancelled");
          consumed = countSchema.parse(consumed + 1);
          return bytes;
        });
      },
      openImageSpool(generationId: string, signal: AbortSignal) {
        return admitted(signal, () => selected.openImageSpool(generationId));
      },
      reserveImage(objectId: string, signal: AbortSignal) {
        return admitted(signal, (signal) => reserveImage(objectId, signal));
      },
      assertComplete() {
        active();
        if (busy) throw platformError("retry_later");
        try {
          requireArchiveCatalogConsumed(summary.entries, consumed);
        } catch {
          throw platformError("recovery_invalid");
        }
      },
    });
  } catch (error) {
    const failure = archiveIndexFailure(error);
    await dispose();
    throw failure;
  }
}
