import { Decrypter, identityToRecipient } from "age-encryption";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import { decodeReportManifest } from "@essential-budget/core/report-archive";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { capturePortableZipRange } from "@essential-budget/core/portable-zip-read";
import { openBrowserReportArchive } from "../src/browser-report-archive.js";
import { controlledSpoolEnvironment } from "./part-spool-fixture.js";
import { assertExportJobAbsent } from "./portable-export-browser-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixturePassphrase,
  exportFixtureId as id,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
declare function postMessage(value: unknown): void;

/** Synthetic fixture only: full buffers below independently decrypt the real
 * staged file. Production packaging and readback never assemble these buffers. */
export async function executeReportArchiveProbe(
  operation: string,
  runId: string,
) {
  const quota = operation.endsWith("quota");
  const tampered = operation === "report-archive-readback-tamper";
  const lateClose = operation.startsWith("report-archive-late-close");
  const environment = controlledSpoolEnvironment(
    quota
      ? "spool-quota"
      : tampered
        ? "spool-tamper"
        : lateClose
          ? operation.endsWith("tamper")
            ? "spool-late-reader-close-tamper"
            : "spool-late-reader-close"
          : "spool-roundtrip",
    operation === "report-archive-zip-quota" || tampered
      ? "archive.zip"
      : "parts.bin",
  );
  const key = await prepareExportFixtureKey();
  const owner = new AbortController();
  const size = operation === "report-archive-roundtrip" ? 16777217 : 65537;
  let offset = 0;
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = openBrowserReportArchive(
    environment,
    {
      id: runId,
      owner: {
        connectionId: id(20),
        mode: "hosted",
        instanceId: id(21),
        userId: id(2),
        generation: 1,
      },
      createdAt: 1000,
      state: "active",
    },
    {
      key,
      createdAt: "2026-01-01T12:00:00.000Z",
      document: { kind: "csv", title: "Synthetic January" },
      async read(signal) {
        if (operation === "report-archive-cancel") {
          entered();
          await held;
          check(signal.aborted, "source signal canceled");
        }
        if (offset === size) return null;
        const bytes = Uint8Array.from(
          { length: Math.min(65536, size - offset) },
          (_, index) => (offset + index) % 251,
        );
        offset += bytes.length;
        return bytes;
      },
    },
    owner.signal,
  );
  if (quota || tampered || lateClose || operation === "report-archive-cancel") {
    const rejected = pending.then(
      async (owned) => {
        await owned.dispose();
        throw new Error("Synthetic report must fail");
      },
      (error: unknown) => platformErrorSchema.parse(error).code,
    );
    if (!quota && !tampered && !lateClose) {
      await ready;
      owner.abort();
    }
    const code = await rejected;
    release();
    if (lateClose) {
      check(
        code ===
          (operation.endsWith("tamper") ? "recovery_invalid" : "retry_later"),
        "unconfirmed source close preserves the original outcome: " + code,
      );
      postMessage({ state: "held", pending: true, actualEffect: true });
      return new Promise<never>(() => {});
    }
    check(
      code ===
        (quota
          ? "recovery_storage"
          : tampered
            ? "recovery_invalid"
            : "cancelled"),
      "exact report refusal: " + code,
    );
    await assertExportJobAbsent(runId);
    return { state: "ok", refused: true, cleanup: true };
  }
  const owned = await pending;
  try {
    const bytes = new Uint8Array(owned.byteLength);
    for (let at = 0; at < bytes.length; at += 65536) {
      const length = Math.min(65536, bytes.length - at);
      bytes.set(
        capturePortableZipRange(
          await owned.source.read({ offset: at, length }, owner.signal),
          length,
        ),
        at,
      );
    }
    const reader = new ZipReader(new Uint8ArrayReader(bytes), {
      useWebWorkers: false,
      checkSignature: true,
    });
    try {
      const entries = (await reader.getEntries()).map((entry) => {
        if (entry.directory) throw new Error("Synthetic report directory");
        return entry;
      });
      check(entries.length === 3, "exact report inventory");
      const identityFile = await entries[0]!.getData(new Uint8ArrayWriter());
      const unlock = new Decrypter();
      unlock.addPassphrase(exportFixturePassphrase);
      const identity = (await unlock.decrypt(identityFile, "text")).trim();
      check(
        (await identityToRecipient(identity)) === key.recipient,
        "protected copied identity",
      );
      const decrypt = new Decrypter();
      decrypt.addIdentity(identity);
      const manifest = decodeReportManifest(
        await decrypt.decrypt(
          await entries[1]!.getData(new Uint8ArrayWriter()),
        ),
      );
      const plain = await decrypt.decrypt(
        await entries[2]!.getData(new Uint8ArrayWriter()),
      );
      check(
        plain.length === size &&
          plain.every((byte, index) => byte === index % 251),
        "exact recovered document",
      );
      const hash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", new Uint8Array(plain)),
        ),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      check(
        hash === manifest.document.plaintextSha256,
        "independent full plaintext hash",
      );
      plain.fill(0);
    } finally {
      await reader.close();
    }
    owner.abort();
    let refused = false;
    try {
      await owned.source.read(
        { offset: 0, length: 1 },
        new AbortController().signal,
      );
    } catch (error) {
      refused = platformErrorSchema.parse(error).code === "cancelled";
    }
    check(refused, "session invalidates retained archive");
    check((await owned.dispose()) === "complete", "owned archive removed");
    await assertExportJobAbsent(runId);
    return {
      state: "ok",
      plaintextBytes: size,
      exact: true,
      protectedIdentity: true,
      invalidated: true,
      cleanup: true,
    };
  } finally {
    await owned.dispose();
  }
}
