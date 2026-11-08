import { countSchema, uuidSchema } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  encodePartSpoolBatch,
  decodePartSpoolBatch,
  partSpoolIv,
  partSpoolAad,
  encodePartSpoolLength,
  locatePartSpoolRecord,
  type PartSpoolBatch,
} from "@essential-budget/core/portable-part-spool";
import { requirePortableZipRange } from "@essential-budget/core/portable-zip-read";
import { interruptible } from "./async-request.js";
import type { PortableZipSource } from "./portable-zip-read.js";

export interface PartSpoolStorage {
  append(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<void>;
  seal(signal: AbortSignal): Promise<PortableZipSource>;
}
export interface PortablePartSpool {
  readonly signal: AbortSignal;
  append(parts: unknown, signal?: AbortSignal): Promise<void>;
  seal(signal?: AbortSignal): Promise<number>;
  next(signal?: AbortSignal): Promise<PartSpoolBatch | null>;
  dispose(): void;
}

/** Disposable-Worker-only encrypted temporary descriptors. One fresh nonextractable
 * key owns one file and one nonce sequence. The caller owns and must discard the
 * underlying archive job after failure or final delivery; no key is persisted. */
export async function createPortablePartSpool(input: {
  generationId: string;
  storage: PartSpoolStorage;
  signal: AbortSignal;
}): Promise<PortablePartSpool> {
  const identity = uuidSchema.safeParse(input.generationId);
  if (!identity.success) throw platformError("invalid_input");
  const generationId = identity.data,
    owner = new AbortController();
  let key: Awaited<ReturnType<typeof crypto.subtle.importKey>> | undefined;
  const prefix = crypto.getRandomValues(new Uint8Array(4));
  let busy = false,
    sealed = false,
    count = 0,
    bytes = 0,
    cursor = 0,
    remaining = 0;
  let source: PortableZipSource | undefined;
  function dispose() {
    owner.abort();
    key = undefined;
    prefix.fill(0);
    input.signal.removeEventListener("abort", dispose);
  }
  input.signal.addEventListener("abort", dispose, { once: true });
  if (input.signal.aborted) dispose();
  function active(signal: AbortSignal) {
    if (owner.signal.aborted || signal.aborted)
      throw platformError("cancelled");
  }
  function failure(error: unknown) {
    const known = platformErrorSchema.safeParse(error);
    return known.success
      ? known.data
      : platformError(
          error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
        );
  }
  async function effect<T>(
    work: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
    erase?: (value: T) => void,
    nativeStorage = false,
  ): Promise<T> {
    active(signal);
    const operation = new AbortController(),
      settlement = new AbortController(),
      stop = () => operation.abort();
    const signals = [owner.signal, signal];
    for (const value of signals)
      value.addEventListener("abort", stop, { once: true });
    const deadline = performance.now() + 10000;
    let expired = false;
    let received: { value: T } | undefined;
    const timer = setTimeout(() => {
      expired = true;
      operation.abort();
      settlement.abort();
    }, 10000);
    try {
      const pending = Promise.resolve()
        .then(() => {
          active(signal);
          return work(operation.signal);
        })
        .then((value) => {
          if (operation.signal.aborted || performance.now() >= deadline) {
            erase?.(value);
            active(signal);
            throw platformError("retry_later");
          }
          received = { value };
          return value;
        });
      // Native IO can invalidate its owner before rejecting with a specific
      // storage failure. Let it settle under the same deadline; its operation
      // signal still receives cancellation immediately. Never admit late success.
      const value = await interruptible(
        pending,
        nativeStorage ? settlement.signal : operation.signal,
      );
      active(signal);
      return value;
    } catch (error) {
      if (received) erase?.(received.value);
      const known = platformErrorSchema.safeParse(error);
      if (nativeStorage && known.success && known.data.code !== "cancelled")
        throw known.data;
      if (owner.signal.aborted || signal.aborted)
        throw platformError("cancelled");
      if (expired) throw platformError("retry_later");
      throw failure(error);
    } finally {
      clearTimeout(timer);
      for (const value of signals) value.removeEventListener("abort", stop);
      operation.abort();
      settlement.abort();
    }
  }
  async function admitted<T>(
    signal: AbortSignal,
    work: () => Promise<T>,
  ): Promise<T> {
    active(signal);
    if (busy) throw platformError("retry_later");
    busy = true;
    try {
      const value = await work();
      active(signal);
      return value;
    } catch (error) {
      const result = failure(error);
      dispose();
      throw result;
    } finally {
      busy = false;
    }
  }
  function parameters(position: number) {
    return {
      name: "AES-GCM",
      iv: partSpoolIv(prefix, position),
      additionalData: partSpoolAad(generationId, position),
      tagLength: 128,
    };
  }
  const eraseBuffer = (buffer: ArrayBuffer) => new Uint8Array(buffer).fill(0);
  try {
    const generated = await effect(
      () =>
        crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
          "encrypt",
          "decrypt",
        ]),
      input.signal,
    );
    active(input.signal);
    key = generated;
  } catch (error) {
    dispose();
    throw failure(error);
  }
  return Object.freeze({
    dispose,
    get signal() {
      return owner.signal;
    },
    append(parts: unknown, signal: AbortSignal = input.signal): Promise<void> {
      return admitted(signal, async () => {
        if (sealed) throw platformError("file_in_use");
        const position = countSchema.parse(count + 1);
        const plaintext = encodePartSpoolBatch({
          generationId,
          position,
          parts,
        });
        let encrypted: ArrayBuffer | undefined,
          record: Uint8Array<ArrayBuffer> | undefined;
        try {
          const capturedKey = key;
          if (!capturedKey) throw platformError("cancelled");
          encrypted = await effect(
            () =>
              crypto.subtle.encrypt(
                parameters(position),
                capturedKey,
                plaintext,
              ),
            signal,
            eraseBuffer,
          );
          const trailer = encodePartSpoolLength(encrypted.byteLength);
          record = new Uint8Array(encrypted.byteLength + trailer.byteLength);
          record.set(new Uint8Array(encrypted));
          record.set(trailer, encrypted.byteLength);
          const end = countSchema.parse(bytes + record.byteLength),
            capturedRecord = record;
          await effect(
            (signal) => input.storage.append(capturedRecord, signal),
            signal,
            undefined,
            true,
          );
          bytes = end;
          count = position;
        } finally {
          plaintext.fill(0);
          if (encrypted) eraseBuffer(encrypted);
          record?.fill(0);
        }
      });
    },
    seal(signal: AbortSignal = input.signal): Promise<number> {
      return admitted(signal, async () => {
        if (sealed) throw platformError("file_in_use");
        const opened = await effect(
          (signal) => input.storage.seal(signal),
          signal,
          undefined,
          true,
        );
        if (opened.byteLength !== bytes)
          throw platformError("recovery_invalid");
        source = Object.freeze({
          byteLength: opened.byteLength,
          read: opened.read.bind(opened),
        });
        sealed = true;
        cursor = bytes;
        remaining = count;
        return count;
      });
    },
    next(signal: AbortSignal = input.signal): Promise<PartSpoolBatch | null> {
      return admitted(signal, async () => {
        if (!sealed || !source) throw platformError("file_in_use");
        const capturedSource = source;
        if (remaining === 0) {
          if (cursor !== 0) throw platformError("recovery_invalid");
          return null;
        }
        async function read(offset: number, length: number) {
          const range = requirePortableZipRange(
            { offset, length },
            capturedSource.byteLength,
          );
          const value = await effect(
            (signal) => capturedSource.read(range, signal),
            signal,
            undefined,
            true,
          );
          if (
            !(value instanceof Uint8Array) ||
            !(value.buffer instanceof ArrayBuffer) ||
            value.byteLength !== length
          )
            throw platformError("recovery_invalid");
          return new Uint8Array(value);
        }
        const trailer = await read(cursor - 4, 4),
          location = locatePartSpoolRecord(cursor, trailer);
        const encrypted = await read(location.offset, location.ciphertextBytes);
        let plaintext: ArrayBuffer | undefined;
        try {
          const capturedKey = key;
          if (!capturedKey) throw platformError("cancelled");
          plaintext = await effect(
            () =>
              crypto.subtle.decrypt(
                parameters(remaining),
                capturedKey,
                encrypted,
              ),
            signal,
            eraseBuffer,
          );
          const batch = decodePartSpoolBatch(new Uint8Array(plaintext), {
            generationId,
            position: remaining,
          });
          if (remaining === 1 && location.offset !== 0)
            throw platformError("recovery_invalid");
          remaining--;
          cursor = location.offset;
          return batch;
        } finally {
          encrypted.fill(0);
          if (plaintext) eraseBuffer(plaintext);
        }
      });
    },
  });
}
