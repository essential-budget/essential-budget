import { Decrypter, identityToRecipient } from "age-encryption";
import {
  isRecoveryIdentityFile,
  parseRecoveryPrivateIdentity,
  recoveryPassphraseSchema,
} from "@essential-budget/core/recovery-keys";
import {
  inspectPortableCiphertext,
  portableBytesSha256,
} from "@essential-budget/core/portable-cipher";
import {
  portableEntryName,
  portablePageSchema,
  type PortableManifest,
  type PortablePart,
} from "@essential-budget/core/portable-manifest";
import {
  startPortableProgress,
  advancePortableProgress,
  isPortableProgressComplete,
} from "@essential-budget/core/portable-progress";
import {
  parsePortableJson,
  requirePortableRecoveryRoot,
  requirePortableRecoveryImage,
} from "@essential-budget/core/portable-recovery";
import {
  advancePortableRows,
  requirePortableRowsComplete,
  type PortableRows,
} from "@essential-budget/core/portable-rows";
import { imageContainerFormat } from "@essential-budget/core/images";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { indexBrowserArchiveSelection } from "./browser-archive-catalog.js";
import { interruptible } from "./async-request.js";

type Catalog = Pick<
  Awaited<ReturnType<typeof indexBrowserArchiveSelection>>,
  "entries" | "signal" | "read" | "reserveImage" | "assertComplete" | "dispose"
>;

/** Dedicated disposable Worker only. All callback output is provisional until
 * this function returns successfully AND domain row/dependency checks pass.
 * Callbacks must persist/copy their one bounded unit before resolving; plaintext
 * is erased afterward. Failure requires discarding provisional output. The owner
 * must terminate the Worker after cleanup, including to preempt synchronous scrypt.
 * A wrong-passphrase retry opens a fresh selected-file catalog from the original
 * user file; consumed entries are never reset or reused. */
export async function recoverPortableArchive(input: {
  catalog: Catalog;
  passphrase: unknown;
  signal: AbortSignal;
  validateImage(bytes: Uint8Array, mime: string): Promise<unknown>;
  manifest(value: PortableManifest, signal: AbortSignal): Promise<void>;
  part(
    value: { part: PortablePart; plaintext: Uint8Array },
    signal: AbortSignal,
  ): Promise<void>;
}) {
  const catalog = input.catalog,
    owner = new AbortController();
  const signals = [catalog.signal, input.signal],
    cancel = () => owner.abort();
  for (const signal of signals) {
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  }
  function active() {
    if (owner.signal.aborted) throw platformError("cancelled");
  }
  async function effect<T>(
    work: (signal: AbortSignal) => Promise<T>,
    milliseconds = 10000,
    nativeCatalog = false,
  ): Promise<T> {
    active();
    let expired = false;
    // Native catalog failure may invalidate its owner before rejecting. Its
    // concrete bounded result must survive; caller/deadline cancellation still wins.
    const cancellation = nativeCatalog ? input.signal : owner.signal;
    const operation = new AbortController(),
      interrupt = () => operation.abort();
    cancellation.addEventListener("abort", interrupt, { once: true });
    if (cancellation.aborted) interrupt();
    const deadline = performance.now() + milliseconds;
    const timer = setTimeout(() => {
      expired = true;
      operation.abort();
      owner.abort();
    }, milliseconds);
    try {
      const value = await interruptible(
        Promise.resolve().then(() => {
          active();
          return work(operation.signal);
        }),
        operation.signal,
      );
      if (performance.now() >= deadline) {
        expired = true;
        owner.abort();
        throw platformError("retry_later");
      }
      active();
      return value;
    } catch (error) {
      if (input.signal.aborted) throw platformError("cancelled");
      if (expired) throw platformError("retry_later");
      const known = platformErrorSchema.safeParse(error);
      if (known.success) throw known.data;
      active();
      throw error;
    } finally {
      clearTimeout(timer);
      cancellation.removeEventListener("abort", interrupt);
      operation.abort();
    }
  }
  async function sensitive(
    work: () => Promise<Uint8Array>,
    milliseconds = 10000,
  ) {
    let received: Uint8Array | undefined;
    try {
      return await effect(async () => {
        const bytes = await work();
        received = bytes;
        if (owner.signal.aborted) bytes.fill(0);
        active();
        return bytes;
      }, milliseconds);
    } catch (error) {
      received?.fill(0);
      throw error;
    }
  }
  try {
    active();
    const passphrase = recoveryPassphraseSchema.parse(input.passphrase);
    const key = await effect(
      (signal) => catalog.read("key.age", signal),
      10000,
      true,
    );
    if (!isRecoveryIdentityFile(key)) throw platformError("recovery_invalid");
    const identitySha256 = await effect(() => portableBytesSha256(key));
    const unlock = new Decrypter();
    unlock.addPassphrase(passphrase);
    const identityBytes = await sensitive(() => unlock.decrypt(key), 120000);
    let recipient: string;
    const reader = new Decrypter();
    try {
      const identity = parseRecoveryPrivateIdentity(identityBytes);
      recipient = await effect(() => identityToRecipient(identity));
      reader.addIdentity(identity);
    } finally {
      identityBytes.fill(0);
    }
    async function decrypt(
      name: string,
      expected?: { ciphertextBytes: number; ciphertextSha256: string },
    ) {
      const ciphertext = await effect(
        (signal) => catalog.read(name, signal),
        10000,
        true,
      );
      const inspected = inspectPortableCiphertext(ciphertext);
      if (
        expected &&
        (ciphertext.byteLength !== expected.ciphertextBytes ||
          (await effect(() => portableBytesSha256(ciphertext))) !==
            expected.ciphertextSha256)
      )
        throw platformError("recovery_invalid");
      const plaintext = await sensitive(() => reader.decrypt(ciphertext));
      if (plaintext.byteLength !== inspected.plaintextBytes) {
        plaintext.fill(0);
        throw platformError("recovery_invalid");
      }
      return plaintext;
    }
    const root = await decrypt("manifest.age");
    let manifest: PortableManifest;
    try {
      manifest = requirePortableRecoveryRoot(
        parsePortableJson(root),
        recipient,
        identitySha256,
        catalog.entries,
      );
    } finally {
      root.fill(0);
    }
    await effect(() => input.manifest(structuredClone(manifest), owner.signal));
    let progress = startPortableProgress(manifest);
    let rows: PortableRows = {};
    while (progress.nextPage !== null) {
      const link = progress.nextPage;
      const pageBytes = await decrypt(portableEntryName(link.id), link);
      let page;
      try {
        page = portablePageSchema.parse(parsePortableJson(pageBytes));
      } finally {
        pageBytes.fill(0);
      }
      const next = advancePortableProgress(manifest, progress, page);
      for (const part of page.parts) {
        const plaintext = await decrypt(portableEntryName(part.id), part);
        try {
          if (
            plaintext.byteLength !== part.plaintextBytes ||
            (await effect(() => portableBytesSha256(plaintext))) !==
              part.plaintextSha256
          )
            throw platformError("recovery_invalid");
          if (part.kind === "image") {
            imageContainerFormat(plaintext, part.metadata.mimeType);
            if (
              !(await effect(
                (signal) => catalog.reserveImage(part.objectId, signal),
                10000,
                true,
              ))
            )
              throw platformError("recovery_invalid");
            const decoding = plaintext.slice();
            try {
              requirePortableRecoveryImage(
                part,
                await effect(() =>
                  input.validateImage(decoding, part.metadata.mimeType),
                ),
              );
            } finally {
              decoding.fill(0);
            }
          }
          if (part.kind === "data")
            rows = advancePortableRows(rows, part, plaintext);
          await effect(() =>
            input.part(
              { part: structuredClone(part), plaintext },
              owner.signal,
            ),
          );
        } finally {
          plaintext.fill(0);
        }
      }
      progress = next;
    }
    if (!isPortableProgressComplete(manifest, progress))
      throw platformError("recovery_invalid");
    requirePortableRowsComplete(manifest, rows);
    active();
    catalog.assertComplete();
    return {
      manifest,
      entries: catalog.entries,
      pages: progress.pages,
      parts: progress.parts,
      images: progress.images,
    };
  } catch (error) {
    if (input.signal.aborted) throw platformError("cancelled");
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    active();
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
    );
  } finally {
    owner.abort();
    for (const signal of signals) signal.removeEventListener("abort", cancel);
    await catalog.dispose();
  }
}
