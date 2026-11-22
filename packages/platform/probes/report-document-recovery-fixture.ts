import { Decrypter, identityToRecipient } from "age-encryption";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import { decodeReportManifest } from "@essential-budget/core/report-archive";

/** Synthetic saved-file verification only. These full buffers never enter a
 * production export or recovery path. Callers clear returned document bytes. */
export async function recoverReportDocumentFixture(
  bytes: Uint8Array,
  passphrase: string,
) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), {
    useWebWorkers: false,
    checkSignature: true,
  });
  try {
    const entries = (await reader.getEntries()).map((entry) => {
      if (entry.directory) throw new Error("Unexpected report directory");
      return entry;
    });
    if (
      entries.map((entry) => entry.filename).join(",") !==
      "key.age,manifest.age,document.age"
    )
      throw new Error("Unexpected report inventory");
    const key = await entries[0]!.getData(new Uint8ArrayWriter());
    const unlock = new Decrypter();
    unlock.addPassphrase(passphrase);
    const identity = (await unlock.decrypt(key, "text")).trim();
    const decrypt = new Decrypter();
    decrypt.addIdentity(identity);
    const encodedManifest = await decrypt.decrypt(
      await entries[1]!.getData(new Uint8ArrayWriter()),
    );
    const manifest = decodeReportManifest(encodedManifest);
    encodedManifest.fill(0);
    const cipher = await entries[2]!.getData(new Uint8ArrayWriter());
    const document = await decrypt.decrypt(cipher);
    const digest = async (value: Uint8Array) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", new Uint8Array(value)),
        ),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
    if (
      (await identityToRecipient(identity)) !== manifest.key.recipient ||
      (await digest(key)) !== manifest.key.identitySha256 ||
      cipher.length !== manifest.document.ciphertextBytes ||
      (await digest(cipher)) !== manifest.document.ciphertextSha256 ||
      document.length !== manifest.document.plaintextBytes ||
      (await digest(document)) !== manifest.document.plaintextSha256
    ) {
      document.fill(0);
      throw new Error("Saved report integrity mismatch");
    }
    return { manifest, document };
  } finally {
    await reader.close();
  }
}
