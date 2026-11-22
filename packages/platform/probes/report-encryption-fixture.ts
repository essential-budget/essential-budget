import {
  Decrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { encryptReportDocument } from "../src/report-encryption.js";

function check(value: boolean): asserts value {
  if (!value) throw new Error("Synthetic report encryption check failed");
}

/** Runs in the existing disposable fixture Worker; no private key leaves it. */
export async function executeReportEncryptionProbe(operation: string) {
  const identity = await generateX25519Identity();
  const recipient = await identityToRecipient(identity);
  if (operation === "report-stream-roundtrip") {
    const sizes = [1, 65536, 65537, 4194305, 16777217];
    let maxWrite = 0;
    for (const size of sizes) {
      const chunks: Uint8Array[] = [];
      let offset = 0;
      const receipt = await encryptReportDocument({
        recipient,
        signal: new AbortController().signal,
        async read() {
          if (offset === size) return null;
          const bytes = Uint8Array.from(
            { length: Math.min(65536, size - offset) },
            (_, index) => (offset + index) % 251,
          );
          offset += bytes.byteLength;
          return bytes;
        },
        async emit(bytes) {
          maxWrite = Math.max(maxWrite, bytes.byteLength);
          chunks.push(bytes.slice());
        },
      });
      check(receipt.plaintextBytes === size);
      const encrypted = new Uint8Array(receipt.ciphertextBytes);
      offset = 0;
      for (const chunk of chunks) {
        encrypted.set(chunk, offset);
        offset += chunk.length;
      }
      check(offset === receipt.ciphertextBytes);
      const decrypt = new Decrypter();
      decrypt.addIdentity(identity);
      const plaintext = await decrypt.decrypt(encrypted);
      check(plaintext.byteLength === size);
      check(plaintext.every((byte, index) => byte === index % 251));
      for (const [bytes, expected] of [
        [plaintext, receipt.plaintextSha256],
        [encrypted, receipt.ciphertextSha256],
      ] as const) {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new Uint8Array(bytes),
        );
        const actual = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        check(actual === expected);
      }
      plaintext.fill(0);
      encrypted[encrypted.length - 1] = encrypted[encrypted.length - 1]! ^ 1;
      let rejected = false;
      try {
        await decrypt.decrypt(encrypted);
      } catch {
        rejected = true;
      }
      check(rejected);
    }
    check(maxWrite <= 65536);
    return {
      state: "ok",
      sizes,
      maxWrite,
      exact: true,
      tamperingRejected: true,
    };
  }
  check(operation === "report-stream-cancel");
  let maxReadAhead = 0;
  for (const boundary of ["read", "emit"] as const) {
    const owner = new AbortController();
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const signals: AbortSignal[] = [],
      loans: Uint8Array[] = [];
    let reads = 0;
    const running = encryptReportDocument({
      recipient,
      signal: owner.signal,
      async read(signal) {
        reads++;
        signals.push(signal);
        if (boundary === "read") {
          entered();
          await held;
        }
        return new Uint8Array(65536);
      },
      async emit(bytes, signal) {
        signals.push(signal);
        loans.push(bytes);
        if (boundary === "emit") {
          entered();
          await held;
        }
      },
    }).then(
      () => "unexpected",
      (error: unknown) => platformErrorSchema.parse(error).code,
    );
    await started;
    await new Promise((resolve) => setTimeout(resolve, 30));
    maxReadAhead = Math.max(maxReadAhead, reads);
    owner.abort();
    check((await running) === "cancelled");
    check(signals.every((signal) => signal.aborted));
    check(loans.every((bytes) => bytes.every((byte) => byte === 0)));
    release();
  }
  check(maxReadAhead <= 4);
  return { state: "ok", boundaries: 2, maxReadAhead, cleared: true };
}
