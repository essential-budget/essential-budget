import { Encrypter } from "age-encryption";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  ageStreamChunkBytes,
  ageX25519HeaderBytes,
  ageX25519CiphertextSize,
  ageStreamConsumedPlaintext,
  captureAgePlaintextChunk,
  requireAgeX25519Header,
} from "@essential-budget/core/age-stream";
import { countSchema } from "@essential-budget/core/primitives";
import { recoveryRecipientSchema } from "@essential-budget/core/recovery-keys";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Dedicated disposable Worker only. All emitted ciphertext is provisional until
 * successful completion and verified archive readback. Callers must discard it on
 * failure and terminate the Worker after cleanup, including library-owned buffers.
 * read yields <=64 KiB or null; emit must copy/persist its <=64 KiB before resolving.
 * Neither callback may publish a file or persist plaintext. */
export async function encryptReportDocument(input: {
  recipient: unknown;
  signal: AbortSignal;
  read(signal: AbortSignal): Promise<unknown>;
  emit(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<void>;
}) {
  const recipient = recoveryRecipientSchema.safeParse(input.recipient);
  if (!recipient.success) throw platformError("invalid_input");
  if (input.signal.aborted) throw platformError("cancelled");
  const owner = new AbortController(),
    cancel = () => owner.abort();
  input.signal.addEventListener("abort", cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined,
    expired = false;
  function active() {
    if (owner.signal.aborted) throw platformError("cancelled");
  }
  function progress() {
    active();
    clearTimeout(timer);
    // Bound absence of progress, not total document size or total execution time.
    timer = setTimeout(() => {
      expired = true;
      owner.abort();
    }, 10000);
  }
  const bridge = new TransformStream<Uint8Array>();
  const writer = bridge.writable.getWriter();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let plaintextBytes = 0,
    ciphertextBytes = 0;
  const header = new Uint8Array(ageX25519HeaderBytes);
  let headerBytes = 0;
  let sourceEnded = false;
  const loans = new Map<number, Uint8Array<ArrayBuffer>>();
  const plaintextHash = sha256.create(),
    ciphertextHash = sha256.create();
  try {
    progress();
    const encrypt = new Encrypter();
    encrypt.addRecipient(recipient.data);
    const stream = await interruptible(
      encrypt.encrypt(bridge.readable).then((value) => {
        if (owner.signal.aborted) void value.cancel().catch(() => {});
        return value;
      }),
      owner.signal,
    );
    active();
    progress();
    reader = stream.getReader();
    const output = reader;
    async function produce() {
      for (;;) {
        active();
        const raw = await interruptible(input.read(owner.signal), owner.signal);
        active();
        if (raw === null) {
          if (plaintextBytes === 0) throw platformError("invalid_input");
          sourceEnded = true;
          await interruptible(writer.close(), owner.signal);
          progress();
          return;
        }
        let bytes: Uint8Array<ArrayBuffer>;
        try {
          bytes = captureAgePlaintextChunk(raw);
        } catch {
          throw platformError("invalid_input");
        }
        try {
          plaintextBytes = countSchema.parse(plaintextBytes + bytes.byteLength);
          loans.set(plaintextBytes, bytes);
          plaintextHash.update(bytes);
          progress();
          await interruptible(writer.write(bytes), owner.signal);
          progress();
        } catch (error) {
          bytes.fill(0);
          throw error;
        }
      }
    }
    async function consume() {
      for (;;) {
        const result = await interruptible(output.read(), owner.signal);
        active();
        if (result.done) {
          if (!sourceEnded) throw platformError("recovery_failed");
          return;
        }
        const bytes = result.value;
        if (
          !(bytes instanceof Uint8Array) ||
          !(bytes.buffer instanceof ArrayBuffer) ||
          bytes.byteLength === 0 ||
          bytes.byteLength > ageStreamChunkBytes + 16
        )
          throw platformError("recovery_failed");
        progress();
        ciphertextBytes = countSchema.parse(ciphertextBytes + bytes.byteLength);
        ciphertextHash.update(bytes);
        // A bridge write only enqueues its reference. Retain plaintext until the
        // library has produced a complete corresponding encrypted frame.
        const consumed = ageStreamConsumedPlaintext(ciphertextBytes);
        for (const [end, loan] of loans) {
          if (end > consumed) break;
          loan.fill(0);
          loans.delete(end);
        }
        if (headerBytes < header.length) {
          const length = Math.min(
            header.length - headerBytes,
            bytes.byteLength,
          );
          header.set(bytes.subarray(0, length), headerBytes);
          headerBytes += length;
          if (headerBytes === header.length) requireAgeX25519Header(header);
        }
        for (
          let offset = 0;
          offset < bytes.byteLength;
          offset += ageStreamChunkBytes
        ) {
          const chunk = new Uint8Array(
            bytes.subarray(offset, offset + ageStreamChunkBytes),
          );
          try {
            active();
            await interruptible(input.emit(chunk, owner.signal), owner.signal);
            progress();
          } finally {
            chunk.fill(0);
          }
        }
      }
    }
    await Promise.all([produce(), consume()]);
    active();
    if (
      headerBytes !== header.length ||
      ciphertextBytes !== ageX25519CiphertextSize(plaintextBytes)
    )
      throw platformError("recovery_failed");
    return {
      plaintextBytes,
      ciphertextBytes,
      plaintextSha256: bytesToHex(plaintextHash.digest()),
      ciphertextSha256: bytesToHex(ciphertextHash.digest()),
    };
  } catch (error) {
    if (input.signal.aborted) throw platformError("cancelled");
    if (expired) throw platformError("recovery_failed");
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_failed",
    );
  } finally {
    owner.abort();
    for (const loan of loans.values()) loan.fill(0);
    loans.clear();
    plaintextHash.destroy();
    ciphertextHash.destroy();
    clearTimeout(timer);
    input.signal.removeEventListener("abort", cancel);
    void writer.abort().catch(() => {});
    void reader?.cancel().catch(() => {});
    void bridge.readable.cancel().catch(() => {});
    writer.releaseLock();
    reader?.releaseLock();
  }
}
