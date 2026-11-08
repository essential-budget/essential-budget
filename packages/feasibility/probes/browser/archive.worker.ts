import {
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import {
  ZipWriter,
  ZipReader,
  BlobReader,
  Uint8ArrayReader,
  ERR_INVALID_CRC32,
} from "@zip.js/zip.js";
import { z } from "zod";
import { evaluateArchiveCapacity } from "../../src/archive-capacity.js";

const request = z.object({
  run: z.string().uuid(),
  bytes: z.number().int().min(1).max(1_000_000_000),
  corruptReadback: z.boolean().default(false),
});
const cancellation = z.object({ cancel: z.literal(true) }).strict();
const abort = new AbortController();
self.addEventListener("message", async (event: MessageEvent<unknown>) => {
  if (cancellation.safeParse(event.data).success) {
    abort.abort(new DOMException("Synthetic archive canceled", "AbortError"));
    return;
  }
  const parsed = request.safeParse(event.data);
  if (!parsed.success) return self.postMessage({ status: "invalid-request" });
  const { run, bytes, corruptReadback } = parsed.data;
  let access: FileSystemSyncAccessHandle | undefined;
  try {
    const estimate =
      typeof navigator.storage.estimate === "function"
        ? await navigator.storage.estimate()
        : null;
    // Estimates cannot guarantee writable space. Older OPFS browsers lack this
    // advisory API; retain bounded streaming and actual write/size checks there.
    if (evaluateArchiveCapacity(estimate, bytes) === "insufficient") {
      return self.postMessage({ status: "insufficient-storage" });
    }
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("eb-recovery-fixture", {
      create: true,
    });
    const owned = await directory.getDirectoryHandle(run, { create: true });
    const handle = await owned.getFileHandle("archive.zip", { create: true });
    access = await handle.createSyncAccessHandle();
    const destination = access;
    const identity = await generateX25519Identity();
    const recipient = await identityToRecipient(identity);
    const key = new Encrypter();
    key.setPassphrase(
      "synthetic fixture recovery phrase with no application data",
    );
    const encryptedIdentity = await key.encrypt(identity + "\n");
    let written = 0;
    const output = new WritableStream<Uint8Array>({
      async write(chunk) {
        let offset = 0;
        while (offset < chunk.byteLength) {
          const length = destination.write(chunk.subarray(offset), {
            at: written,
          });
          if (length === 0) throw new Error("Incomplete fixture write");
          offset += length;
          written += length;
          if ((await destination.getSize()) !== written)
            throw new Error("Incomplete fixture write");
        }
      },
    });
    const zip = new ZipWriter(output, { level: 0, useWebWorkers: false });
    await zip.add("key.age", new Uint8ArrayReader(encryptedIdentity));
    self.postMessage({ status: "streaming", bytes: 0 });
    let remaining = bytes;
    let reported = 0;
    const plaintext = new ReadableStream<Uint8Array>({
      async pull(controller) {
        abort.signal.throwIfAborted();
        if (remaining === 0) return controller.close();
        const chunk = new Uint8Array(Math.min(65536, remaining)).fill(90);
        remaining -= chunk.byteLength;
        controller.enqueue(chunk);
        if (bytes - remaining - reported >= 4 * 1024 * 1024) {
          reported = bytes - remaining;
          self.postMessage({ status: "streaming", bytes: reported });
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      },
    });
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    await zip.add("00000001.age", await encrypter.encrypt(plaintext), {
      signal: abort.signal,
    });
    await zip.close();
    if (corruptReadback) {
      // Explicit test-only negative control changes ciphertext in the real OPFS file.
      const damaged = new Uint8Array(1);
      if (destination.read(damaged, { at: 1024 }) !== 1)
        throw new Error("Corruption control could not read its target");
      damaged[0] = (damaged[0] ?? 0) ^ 255;
      if (destination.write(damaged, { at: 1024 }) !== 1)
        throw new Error("Corruption control could not write its target");
    }
    await destination.flush();
    await destination.close();
    access = undefined;
    self.postMessage({ status: "verifying", bytes: written });
    const reader = new ZipReader(new BlobReader(await handle.getFile()), {
      checkSignature: true,
      useWebWorkers: false,
    });
    try {
      const entries = await reader.getEntries();
      if (
        entries.length !== 2 ||
        entries[0]?.filename !== "key.age" ||
        entries[1]?.filename !== "00000001.age"
      )
        throw new Error("Unexpected archive entries");
      for (const entry of entries) {
        if (entry.directory) throw new Error("Unexpected archive directory");
        await entry.getData(new WritableStream<Uint8Array>(), {
          checkSignature: true,
          signal: abort.signal,
        });
      }
    } catch (cause) {
      const failure = new Error("Stored archive readback failed", { cause });
      failure.name =
        cause instanceof Error && cause.message === ERR_INVALID_CRC32
          ? "ArchiveCrcError"
          : "ArchiveReadbackError";
      throw failure;
    } finally {
      await reader.close();
    }
    self.postMessage({ status: "ready", bytes: written });
  } catch (error) {
    await access?.close();
    access = undefined;
    const quota =
      error instanceof DOMException && error.name === "QuotaExceededError";
    self.postMessage({
      status: abort.signal.aborted
        ? "canceled"
        : error instanceof Error && error.message === "Incomplete fixture write"
          ? "storage-write-failed"
          : quota
            ? "insufficient-storage"
            : "archive-failed",
      errorKind:
        error instanceof Error && error.message === "Incomplete fixture write"
          ? "IncompleteWrite"
          : error instanceof Error
            ? error.name
            : "unknown",
    });
  } finally {
    await access?.close();
  }
});
