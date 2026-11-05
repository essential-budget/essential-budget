import { openBrowserPartSpool } from "./browser-part-spool.js";
import {
  archiveSelectionReceiptBytes,
  nextArchiveSelectionRange,
} from "@essential-budget/core/archive-selection";
import { evaluateArchiveStorage } from "@essential-budget/core/archive-storage";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import { platformError } from "@essential-budget/core/errors";
import {
  createBrowserArchiveSelectionReader,
  type ArchiveSelectionReader,
} from "./browser-archive-selection-read.js";
import { openBrowserArchiveJob } from "./browser-archive-job.js";
import { interruptible } from "./async-request.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

export interface ArchiveSelectionEnvironment extends ArchiveJobEnvironment {
  storage: ArchiveJobEnvironment["storage"] & { estimate(): Promise<unknown> };
  createReader(): ArchiveSelectionReader;
}

async function bounded<T>(
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<T> {
  if (signal.aborted) throw platformError("cancelled");
  const operation = new AbortController(),
    cancel = () => operation.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, 10000);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) cancel();
    const result = await interruptible(
      Promise.resolve().then(() => {
        if (operation.signal.aborted) throw platformError("cancelled");
        return work();
      }),
      operation.signal,
    );
    if (operation.signal.aborted) throw platformError("cancelled");
    return result;
  } catch (error) {
    throw signal.aborted
      ? platformError("cancelled")
      : timedOut
        ? platformError("retry_later")
        : archiveIndexFailure(error);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

/** Copy a user-selected archive into immutable owned storage before parsing it.
 * Receipts prove exact staging IO only. ZIP validation, authentication and row
 * authorization remain mandatory before any restore write. Always terminate the
 * dedicated Worker after disposal; pending cleanup remains discoverable. */
export async function openBrowserArchiveSelection(
  environment: ArchiveSelectionEnvironment,
  jobInput: unknown,
  file: unknown,
  lifetime: AbortSignal,
  progress: (
    value: Readonly<{
      phase: "copying" | "verifying";
      bytes: number;
      total: number;
    }>,
  ) => void = () => {},
) {
  if (lifetime.aborted) throw platformError("cancelled");
  const selection = createBrowserArchiveSelectionReader(
    file,
    environment.createReader.bind(environment),
    lifetime,
  );
  const estimate = environment.storage.estimate.bind(environment.storage);
  const available = await bounded(lifetime, estimate);
  if (
    evaluateArchiveStorage(available, selection.plan.storageBytes) ===
    "insufficient"
  )
    throw platformError("recovery_storage");
  const job = await openBrowserArchiveJob(environment, jobInput, lifetime);
  function active() {
    if (lifetime.aborted || job.signal.aborted)
      throw platformError("cancelled");
  }
  async function digest(bytes: Uint8Array) {
    active();
    const value = await bounded(job.signal, () => portableBytesSha256(bytes));
    active();
    return new TextEncoder().encode(value);
  }
  try {
    const archive = await job.openWriter("archive.zip"),
      receipts = await job.openWriter("receipts.bin");
    let offset = 0;
    progress(
      Object.freeze({
        phase: "copying",
        bytes: 0,
        total: selection.plan.bytes,
      }),
    );
    for (;;) {
      active();
      const range = nextArchiveSelectionRange(selection.plan.bytes, offset);
      if (!range) break;
      const bytes = await selection.read(offset, job.signal);
      const receipt = await digest(bytes);
      await archive.append(bytes, job.signal);
      await receipts.append(receipt, job.signal);
      active();
      offset += range.length;
      progress(
        Object.freeze({
          phase: "copying",
          bytes: offset,
          total: selection.plan.bytes,
        }),
      );
    }
    if (
      (await archive.seal(job.signal)) !== selection.plan.bytes ||
      (await receipts.seal(job.signal)) !== selection.plan.receiptsBytes
    )
      throw platformError("recovery_failed");
    const source = await job.openSource("archive.zip"),
      expected = await job.openSource("receipts.bin");
    if (
      source.byteLength !== selection.plan.bytes ||
      expected.byteLength !== selection.plan.receiptsBytes
    )
      throw platformError("recovery_failed");
    offset = 0;
    progress(
      Object.freeze({
        phase: "verifying",
        bytes: 0,
        total: selection.plan.bytes,
      }),
    );
    for (;;) {
      active();
      const range = nextArchiveSelectionRange(selection.plan.bytes, offset);
      if (!range) break;
      const bytes = await source.read(
        { offset, length: range.length },
        job.signal,
      );
      if (!(bytes instanceof Uint8Array))
        throw platformError("recovery_failed");
      const actual = await digest(bytes);
      const receipt = await expected.read(
        { offset: range.receiptOffset, length: archiveSelectionReceiptBytes },
        job.signal,
      );
      if (
        !(receipt instanceof Uint8Array) ||
        receipt.length !== actual.length ||
        actual.some((value, n) => value !== receipt[n])
      )
        throw platformError("recovery_failed");
      offset += range.length;
      progress(
        Object.freeze({
          phase: "verifying",
          bytes: offset,
          total: selection.plan.bytes,
        }),
      );
    }
    if ((await expected.dispose()) !== "confirmed")
      throw platformError("recovery_failed");
    active();
    return Object.freeze({
      source,
      byteLength: selection.plan.bytes,
      reserve: job.reserve,
      reserveEntry: job.reserveEntry,
      takeEntry: job.takeEntry,
      reserveImage: job.reserveImage,
      openImageSpool(generationId: string) {
        active();
        return openBrowserPartSpool(job, generationId);
      },
      signal: job.signal,
      dispose: job.dispose,
    });
  } catch (error) {
    const failure = lifetime.aborted
      ? platformError("cancelled")
      : archiveIndexFailure(error);
    await job.dispose();
    throw failure;
  }
}
