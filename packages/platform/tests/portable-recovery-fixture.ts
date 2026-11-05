import { createPortablePartSpool } from "../src/portable-part-spool.js";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Decrypter } from "age-encryption";
import { vi } from "vitest";
import { decodeRecoveryIdentity } from "@essential-budget/core/recovery-keys";
import { platformError } from "@essential-budget/core/errors";
import {
  portableManifestSchema,
  portablePageSchema,
  portableEntryName,
  type PortableManifest,
  type PortablePage,
} from "@essential-budget/core/portable-manifest";
import {
  initializeImageValidator,
  validateImageBytes,
} from "../src/server/image-validation.js";
import { writePortableBudgetExport } from "../src/portable-budget-export.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";
import {
  createPortableExportFixture,
  prepareExportFixtureKey,
  exportFixturePassphrase,
} from "../probes/portable-export-fixture.js";
const require = createRequire(import.meta.url);
export async function preparePortableRecoveryFixture() {
  await initializeImageValidator(
    readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm")),
  );
  const material = await prepareExportFixtureKey();
  const unlocking = new Decrypter();
  unlocking.addPassphrase(exportFixturePassphrase);
  const reader = new Decrypter();
  reader.addIdentity(
    (
      await unlocking.decrypt(
        decodeRecoveryIdentity(material.encryptedIdentity),
        "text",
      )
    ).trim(),
  );
  async function create(fragments: 2 | 254 = 2) {
    const source = await createPortableExportFixture(material, fragments);
    const archive = new Map<string, Uint8Array>();
    await writePortableBudgetExport({
      ...source,
      append: async (name, bytes) => {
        archive.set(name, bytes.slice());
      },
    });
    const manifest = portableManifestSchema.parse(
      JSON.parse(
        await reader.decrypt(archive.get("manifest.age")!, "text"),
      ) as unknown,
    );
    const pages: PortablePage[] = [];
    let link: PortableManifest["firstPage"] | null = manifest.firstPage;
    while (link) {
      const page: PortablePage = portablePageSchema.parse(
        JSON.parse(
          await reader.decrypt(
            archive.get(portableEntryName(link.id))!,
            "text",
          ),
        ) as unknown,
      );
      pages.push(page);
      link = page.nextPage;
    }
    return { source, archive, manifest, pages };
  }
  return { create, material };
}
export type RecoveryFixture = Awaited<
  ReturnType<
    Awaited<ReturnType<typeof preparePortableRecoveryFixture>>["create"]
  >
>;
/** Small synthetic archive mutation only, never runtime directory storage. */
export async function changeRecoveryFixture(
  fixture: RecoveryFixture,
  change: (
    manifest: PortableManifest,
    pages: PortablePage[],
    archive: Map<string, Uint8Array>,
  ) => void | Promise<void>,
) {
  const archive = new Map<string, Uint8Array>(
    [...fixture.archive].map(([name, bytes]) => [name, bytes.slice()]),
  );
  const manifest = structuredClone(fixture.manifest),
    pages = structuredClone(fixture.pages);
  await change(manifest, pages, archive);
  // Rebind only page ciphertext references. Structural page links remain mutable
  // so controls can construct authenticated invalid chains and declarations.
  for (const page of [...pages].reverse()) {
    const encrypted = await encryptPortableBytes({
      recipient: fixture.manifest.key.recipient,
      plaintext: new TextEncoder().encode(JSON.stringify(page)),
    });
    archive.set(portableEntryName(page.id), encrypted.ciphertext);
    const reference = {
      id: page.id,
      ciphertextBytes: encrypted.ciphertextBytes,
      ciphertextSha256: encrypted.ciphertextSha256,
    };
    if (manifest.firstPage.id === page.id) manifest.firstPage = reference;
    for (const prior of pages)
      if (prior.nextPage?.id === page.id) prior.nextPage = reference;
  }
  archive.set(
    "manifest.age",
    (
      await encryptPortableBytes({
        recipient: fixture.manifest.key.recipient,
        plaintext: new TextEncoder().encode(JSON.stringify(manifest)),
      })
    ).ciphertext,
  );
  return archive;
}
export function recoveryHarness(archive: Map<string, Uint8Array>) {
  const owner = new AbortController(),
    caller = new AbortController();
  const consumed = new Set<string>(),
    images = new Set<string>(),
    retained: Uint8Array[] = [];
  let scratch = new Uint8Array(0);
  let spool: Awaited<ReturnType<typeof createPortablePartSpool>> | undefined;
  const data = new Map<string, number[]>();
  const manifests: PortableManifest[] = [];
  const catalog = {
    entries: archive.size,
    signal: owner.signal,
    read: vi.fn(async (name: string) => {
      const value = archive.get(name);
      if (consumed.has(name) || !value) throw platformError("recovery_invalid");
      consumed.add(name);
      return value.slice();
    }),
    openImageSpool: vi.fn(async (generationId: string) => {
      if (spool) throw platformError("file_in_use");
      spool = await createPortablePartSpool({
        generationId,
        signal: owner.signal,
        storage: {
          async append(bytes) {
            const next = new Uint8Array(scratch.length + bytes.length);
            next.set(scratch);
            next.set(bytes, scratch.length);
            scratch = next;
          },
          async seal() {
            return {
              byteLength: scratch.length,
              async read(range) {
                return scratch.slice(range.offset, range.offset + range.length);
              },
            };
          },
        },
      });
      const opened = spool;
      return {
        ...opened,
        async dispose() {
          opened.dispose();
          scratch.fill(0);
        },
      };
    }),
    reserveImage: vi.fn(async (id: string) => {
      if (images.has(id)) return false;
      images.add(id);
      return true;
    }),
    assertComplete: vi.fn(() => {
      if (consumed.size !== archive.size)
        throw platformError("recovery_invalid");
    }),
    dispose: vi.fn(async () => {
      owner.abort();
      return "complete" as const;
    }),
  };
  const input = {
    catalog,
    passphrase: exportFixturePassphrase,
    signal: caller.signal,
    validateImage: vi.fn(
      async (bytes: Uint8Array, mime: string) =>
        (await validateImageBytes(bytes, mime)).metadata,
    ),
    manifest: vi.fn(async (value: PortableManifest) => {
      manifests.push(value);
    }),
    rowsReady: vi.fn<
      (value: PortableManifest, signal: AbortSignal) => AsyncIterable<void>
    >(async function* () {
      yield;
    }),
    part: vi.fn(
      async (value: {
        part: PortablePage["parts"][number];
        plaintext: Uint8Array;
      }) => {
        retained.push(value.plaintext);
        if (value.part.kind === "data")
          data.set(value.part.entity, [
            ...(data.get(value.part.entity) ?? []),
            ...value.plaintext,
          ]);
      },
    ),
  };
  return { input, owner, caller, consumed, images, data, retained };
}
