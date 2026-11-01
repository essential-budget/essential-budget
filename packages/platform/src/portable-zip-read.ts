import { Reader, ZipReader, Uint8ArrayWriter } from "@zip.js/zip.js";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  encodePortableZipEnd,
  inspectPortableZipEnd,
  inspectPortableZipCentral,
  inspectPortableZipLocal,
  portableZipCentralBytes,
  portableZipLocalBytes,
  rebasePortableZipCentral,
  type PortableZipEntry,
} from "@essential-budget/core/portable-zip";
import {
  advancePortableZipCursor,
  completePortableZipCursor,
  capturePortableZipRange,
  requirePortableZipRange,
  planPortableZipView,
  type PortableZipRange,
} from "@essential-budget/core/portable-zip-read";
import { interruptible } from "./async-request.js";

/** The owner must supply one immutable file snapshot and keep it alive while
 * reading. The reader never closes or replaces caller-owned source storage. */
export interface PortableZipSource {
  byteLength: number;
  read(
    range: Readonly<PortableZipRange>,
    signal: AbortSignal,
  ): Promise<unknown>;
}
export interface PortableZipReadEntry {
  entry: Readonly<PortableZipEntry>;
  read(): Promise<Uint8Array<ArrayBuffer>>;
}

/** Entries are provisional until the iterator is exhausted and manifest/content
 * validation passes. reserveName must atomically reserve a name in owned staging;
 * false means duplicate. The owner discards staging on any error or early return. */
export async function* scanPortableZip(input: {
  source: PortableZipSource;
  reserveName(name: string, signal: AbortSignal): Promise<boolean>;
  signal: AbortSignal;
}): AsyncGenerator<PortableZipReadEntry, void> {
  const { signal } = input;
  const size = input.source.byteLength;
  const request = input.source.read.bind(input.source);
  const reserveName = input.reserveName.bind(input);
  let extracting = false;
  function assertActive(): void {
    if (signal.aborted) throw platformError("cancelled");
  }
  function failure(error: unknown) {
    if (signal.aborted) return platformError("cancelled");
    const known = platformErrorSchema.safeParse(error);
    return known.success
      ? known.data
      : platformError(
          error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
        );
  }
  async function read(
    range: PortableZipRange,
  ): Promise<Uint8Array<ArrayBuffer>> {
    assertActive();
    const checked = Object.freeze(requirePortableZipRange(range, size));
    let result: unknown;
    try {
      result = await interruptible(request(checked, signal), signal);
    } catch {
      throw platformError(signal.aborted ? "cancelled" : "recovery_failed");
    }
    assertActive();
    return capturePortableZipRange(result, checked.length);
  }
  async function local(entry: PortableZipEntry) {
    const bytes = portableZipLocalBytes(entry);
    const [header, descriptor] = await Promise.all([
      read({ offset: entry.offset, length: 50 + entry.name.length }),
      read({ offset: entry.offset + bytes - 24, length: 24 }),
    ]);
    inspectPortableZipLocal(header, descriptor, entry);
  }
  async function extract(
    entry: PortableZipEntry,
    central: Uint8Array,
  ): Promise<Uint8Array<ArrayBuffer>> {
    assertActive();
    if (extracting) throw platformError("retry_later");
    extracting = true;
    let reader: ZipReader<undefined> | undefined;
    try {
      assertActive();
      await local(entry);
      const rebased = rebasePortableZipCentral(central),
        localBytes = portableZipLocalBytes(entry);
      const end = encodePortableZipEnd({
        entries: 1,
        offset: localBytes,
        bytes: rebased.length,
      });
      const tail = new Uint8Array(rebased.length + end.length);
      tail.set(rebased);
      tail.set(end, rebased.length);
      class EntryReader extends Reader<undefined> {
        constructor() {
          super(undefined);
          this.size = localBytes + tail.length;
        }
        override async readUint8Array(offset: number, length: number) {
          assertActive();
          const plan = planPortableZipView(entry, tail.length, {
              offset,
              length,
            }),
            output = new Uint8Array(plan.length);
          if (plan.source.length) output.set(await read(plan.source));
          output.set(
            tail.subarray(
              plan.tail.offset,
              plan.tail.offset + plan.tail.length,
            ),
            plan.tail.destination,
          );
          return output;
        }
      }
      reader = new ZipReader(new EntryReader(), {
        strictness: "strict",
        checkSignature: true,
        useWebWorkers: false,
      });
      const entries = await interruptible(reader.getEntries(), signal);
      const item = entries[0];
      if (
        entries.length !== 1 ||
        !item ||
        item.directory ||
        item.filename !== entry.name
      )
        throw platformError("recovery_invalid");
      const bytes = await interruptible(
        item.getData(new Uint8ArrayWriter(), { checkSignature: true, signal }),
        signal,
      );
      assertActive();
      return capturePortableZipRange(bytes, entry.bytes);
    } catch (error) {
      throw failure(error);
    } finally {
      try {
        await reader?.close();
      } finally {
        extracting = false;
      }
    }
  }
  try {
    assertActive();
    const directory = inspectPortableZipEnd(
      await read({ offset: size - 98, length: 98 }),
      size,
    );
    let cursor = { entries: 0, local: 0, central: directory.offset };
    while (cursor.central < directory.offset + directory.bytes) {
      const prefix = await read({ offset: cursor.central, length: 46 });
      const length = portableZipCentralBytes(prefix);
      if (cursor.central + length > directory.offset + directory.bytes)
        throw platformError("recovery_invalid");
      const central = await read({ offset: cursor.central, length });
      const entry = Object.freeze(inspectPortableZipCentral(central));
      const next = advancePortableZipCursor(cursor, directory, entry, length);
      await local(entry);
      let reserved: boolean;
      try {
        reserved = await interruptible(reserveName(entry.name, signal), signal);
      } catch {
        throw platformError(signal.aborted ? "cancelled" : "recovery_failed");
      }
      assertActive();
      if (reserved !== true) throw platformError("recovery_invalid");
      yield { entry, read: () => extract(entry, central) };
      cursor = next;
    }
    assertActive();
    completePortableZipCursor(cursor, directory);
  } catch (error) {
    throw failure(error);
  }
}
