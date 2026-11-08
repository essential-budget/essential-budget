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
  | "entries"
  | "signal"
  | "read"
  | "reserveImage"
  | "openImageSpool"
  | "assertComplete"
  | "dispose"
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
  /** Each yield acknowledges bounded projection progress. No whole-restore timer. */
  rowsReady?(value: PortableManifest, signal: AbortSignal): AsyncIterable<void>;

  part(
    value: { part: PortablePart; plaintext: Uint8Array },
    signal: AbortSignal,
  ): Promise<void> | AsyncIterable<void>;
}) {
  let imageSpool: Awaited<ReturnType<Catalog["openImageSpool"]>> | undefined;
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
  async function consume(work: () => Promise<void> | AsyncIterable<void>) {
    active();
    const pending = work();
    if (!(Symbol.asyncIterator in pending)) {
      await effect(() => pending);
      return;
    }
    const preparing = pending[Symbol.asyncIterator]();
    let failure: { error: unknown } | undefined;
    try {
      while (!(await effect(() => preparing.next())).done) active();
    } catch (error) {
      failure = { error };
    }
    if (preparing.return) {
      const closing = new AbortController(),
        timer = setTimeout(() => closing.abort(), 1000);
      try {
        await interruptible(preparing.return(), closing.signal);
      } catch (error) {
        const known = platformErrorSchema.safeParse(error);
        // Cleanup cannot overwrite the original projection failure or turn failed closure into success.
        failure ??= {
          error: input.signal.aborted
            ? platformError("cancelled")
            : closing.signal.aborted
              ? platformError("retry_later")
              : known.success
                ? known.data
                : platformError("recovery_failed"),
        };
      } finally {
        clearTimeout(timer);
        closing.abort();
      }
    }
    if (failure) throw failure.error;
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
    async function deliverPart(part: PortablePart) {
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
        } else rows = advancePortableRows(rows, part, plaintext);
        await consume(() =>
          input.part({ part: structuredClone(part), plaintext }, owner.signal),
        );
      } finally {
        plaintext.fill(0);
      }
    }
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
      const images: PortablePart[] = [];
      for (const part of page.parts) {
        if (part.kind === "image") images.push(part);
        else await deliverPart(part);
      }
      if (images.length) {
        imageSpool ??= await effect(
          (signal) => catalog.openImageSpool(manifest.generationId, signal),
          10000,
          true,
        );
        const spool = imageSpool;
        await effect((signal) => spool.append(images, signal), 10000, true);
      }
      progress = next;
    }
    if (!isPortableProgressComplete(manifest, progress))
      throw platformError("recovery_invalid");
    requirePortableRowsComplete(manifest, rows);
    if (imageSpool) {
      const spool = imageSpool;
      await effect((signal) => spool.seal(signal), 10000, true);
    }
    // All authenticated data is complete before projection or any image bytes.
    if (input.rowsReady) {
      const rowsReady = input.rowsReady;
      await consume(() => rowsReady(structuredClone(manifest), owner.signal));
    }
    let images = 0;
    if (imageSpool) {
      const spool = imageSpool;
      for (;;) {
        const batch = await effect((signal) => spool.next(signal), 10000, true);
        if (batch === null) break;
        for (const part of batch.parts) {
          if (part.kind !== "image" || images >= progress.images)
            throw platformError("recovery_invalid");
          await deliverPart(part);
          images++;
        }
      }
    }
    if (images !== progress.images) throw platformError("recovery_invalid");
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
    try {
      await imageSpool?.dispose();
    } finally {
      await catalog.dispose();
    }
  }
}
