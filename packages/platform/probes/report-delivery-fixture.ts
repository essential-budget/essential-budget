import { verifyWorkbookDeliveryFixture } from "./report-workbook-fixture.js";
import { verifyCsvDeliveryFixture } from "./report-csv-fixture.js";
import { Decrypter, identityToRecipient } from "age-encryption";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import { decodeReportManifest } from "@essential-budget/core/report-archive";
import { openBrowserReportArchive } from "../src/browser-report-archive.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import {
  prepareExportFixtureKey,
  exportFixturePassphrase,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";

export async function createReportDeliveryFixture(
  environment: ArchiveJobEnvironment,
  job: unknown,
  large: boolean,
  lifetime: AbortSignal,
) {
  const key = await prepareExportFixtureKey();
  const size = large ? 16777217 : 65537;
  let offset = 0;
  return openBrowserReportArchive(
    environment,
    job,
    {
      key,
      createdAt: "2026-01-01T12:00:00.000Z",
      document: { kind: "csv", title: "Synthetic saved report" },
      async read() {
        if (offset === size) return null;
        const bytes = Uint8Array.from(
          { length: Math.min(65536, size - offset) },
          (_, index) => (offset + index) % 251,
        );
        offset += bytes.length;
        return bytes;
      },
    },
    lifetime,
  );
}

/** Fresh fixture Worker only: deliberately bounded saved synthetic files. The
 * original identity and original archive owner are unavailable to recovery. */
export async function recoverReportDeliveryFixture(
  file: File,
  large: boolean,
  format: "binary" | "xlsx" | "csv" = "binary",
) {
  check(
    file.size > 0 && file.size < 32 * 1024 * 1024,
    "bounded saved report fixture",
  );
  const reader = new ZipReader(
    new Uint8ArrayReader(new Uint8Array(await file.arrayBuffer())),
    { useWebWorkers: false, checkSignature: true },
  );
  try {
    const entries = (await reader.getEntries()).map((entry) => {
      check(!entry.directory, "report entry is a file");
      return entry;
    });
    check(
      entries.length === 3 &&
        entries.map((entry) => entry.filename).join(",") ===
          "key.age,manifest.age,document.age",
      "exact report inventory",
    );
    const protectedIdentity = await entries[0]!.getData(new Uint8ArrayWriter());
    const unlock = new Decrypter();
    unlock.addPassphrase(exportFixturePassphrase);
    const identity = (await unlock.decrypt(protectedIdentity, "text")).trim();
    const decrypt = new Decrypter();
    decrypt.addIdentity(identity);
    const manifest = decodeReportManifest(
      await decrypt.decrypt(await entries[1]!.getData(new Uint8ArrayWriter())),
    );
    check(
      (await identityToRecipient(identity)) === manifest.key.recipient,
      "saved key recipient binding",
    );
    const plaintext = await decrypt.decrypt(
      await entries[2]!.getData(new Uint8ArrayWriter()),
    );
    const size = large ? 16777217 : 65537;
    check(
      manifest.document.kind === (format === "xlsx" ? "xlsx" : "csv") &&
        manifest.document.title === "Synthetic saved report" &&
        plaintext.length === manifest.document.plaintextBytes &&
        (format !== "binary" ||
          (plaintext.length === size &&
            plaintext.every((byte, index) => byte === index % 251))),
      "complete saved report",
    );
    for (const [bytes, expected] of [
      [protectedIdentity, manifest.key.identitySha256],
      [plaintext, manifest.document.plaintextSha256],
    ] as const) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new Uint8Array(bytes),
      );
      const actual = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      check(actual === expected, "independent saved digest");
    }
    if (format !== "binary") {
      try {
        return format === "xlsx"
          ? await verifyWorkbookDeliveryFixture(plaintext, large)
          : verifyCsvDeliveryFixture(plaintext, large);
      } finally {
        plaintext.fill(0);
      }
    }
    plaintext.fill(0);
    return {
      state: "report-recovered",
      plaintextBytes: size,
      exact: true,
      protectedIdentity: true,
    };
  } finally {
    await reader.close();
  }
}
