import { Decrypter, identityToRecipient } from "age-encryption";
import { platformError } from "@essential-budget/core/errors";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import {
  personalExportContextSchema,
  personalExportRequestSchema,
  type PersonalExportRequest,
  type PersonalExportPart,
} from "@essential-budget/core/personal-export";
import {
  personalPortableKinds,
  portableManifestSchema,
  portablePageSchema,
  portableEntryName,
} from "@essential-budget/core/portable-manifest";
import {
  startPortableProgress,
  advancePortableProgress,
  isPortableProgressComplete,
} from "@essential-budget/core/portable-progress";
import type { RecoveryKeyMaterial } from "@essential-budget/core/recovery-keys";
import type { HeldPersonalExport } from "../src/personal-export-session.js";
import type { PersonalArchiveImage } from "@essential-budget/core/personal-archive-images";
import {
  exportFixtureId as id,
  exportFixturePassphrase,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";

/** Synthetic bounded source only. Production capture/read remains in SQL. */
export async function createPersonalExportFixture(
  material: RecoveryKeyMaterial,
  options: {
    images?: boolean;
    fragments?: number;
    imageFragments?: number;
  } = {},
) {
  const withImages = options.images ?? true,
    fragments = options.fragments ?? 3;
  const image = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGPUqr7EAAZMEGre2moAHaEDQSXYbkQAAAAASUVORK5CYII=",
    ),
    (char) => char.charCodeAt(0),
  );
  const metadata = {
    mimeType: "image/png" as const,
    byteSize: image.length,
    width: 3,
    height: 2,
    sha256: await portableBytesSha256(image),
  };
  const plain = new Map<
    PersonalExportPart["entity"],
    Uint8Array<ArrayBuffer>
  >();
  const encode = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value) + "\n");
  if (withImages)
    plain.set(
      "file-object",
      encode({
        id: id(5),
        owner_user_id: id(2),
        budget_id: null,
        kind: "image",
        state: "confirmed",
        mime_type: metadata.mimeType,
        byte_size: String(metadata.byteSize),
        sha256: metadata.sha256,
        width: metadata.width,
        height: metadata.height,
        confirmed_at: "2026-01-01T00:00:00.123456Z",
        created_at: "2026-01-01T00:00:00.000001Z",
      }),
    );
  plain.set(
    "user-settings",
    encode({
      user_id: id(2),
      interface_language: "es",
      format_locale: "es-ES",
      timezone: "UTC",
      appearance: "dark",
      search_language: "es",
      last_selected_budget_id: null,
      date_format: "yyyy-MM-dd",
      single_tap_edit: false,
      theme_id: null,
      icon_set_id: null,
      planner_preferences: JSON.stringify({
        label: "Presupuesto 🌎",
        exact: "9223372036854775807",
      }),
      chart_preferences: "{}",
      provider_preferences: "{}",
      planner_header_type: "month",
      max_events_per_day: 5,
      ai_enabled: false,
      ai_reasoning_level: null,
      welcome_complete: true,
      updated_at: "2026-01-01T00:00:00.123456Z",
      version: "9223372036854775807",
      display_preferences: JSON.stringify({ fontScale: 1.1 }),
    }),
  );
  const capture = personalExportContextSchema.parse({
    exportId: id(1),
    sourceId: id(2),
    scope: "personal-assets",
    capturedAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T01:00:00.000Z",
    rowCount: plain.size,
    byteCount: [...plain.values()].reduce(
      (sum, bytes) => sum + bytes.length,
      0,
    ),
    imageCount: withImages ? 1 : 0,
    contents: Object.fromEntries(
      personalPortableKinds.map((kind) => [kind, plain.has(kind) ? 1 : 0]),
    ),
  });
  const parts: PersonalExportPart[] = [],
    requests: PersonalExportRequest[] = [];
  let row = 1;
  for (const [entity, bytes] of plain) {
    const count =
      entity === "user-settings" ? fragments : (options.imageFragments ?? 5);
    check(count <= bytes.length && count > 0, "synthetic fragment bounds");
    for (let index = 0; index < count; index++) {
      const start = Math.floor((index * bytes.length) / count),
        end = Math.floor(((index + 1) * bytes.length) / count),
        chunk = bytes.slice(start, end),
        final = index + 1 === count;
      requests.push({
        operation: "read",
        exportId: capture.exportId,
        cursor: { row, byte: start },
        limitBytes: 4194304,
      });
      parts.push({
        operation: "read",
        exportId: capture.exportId,
        entity,
        offset: start,
        rows: final ? 1 : 0,
        byteCount: chunk.length,
        bytes: btoa(String.fromCharCode(...chunk)),
        sha256: await portableBytesSha256(chunk),
        next: final
          ? row === capture.rowCount
            ? null
            : { row: row + 1, byte: 0 }
          : { row, byte: end },
      });
    }
    row++;
  }
  const owner = new AbortController();
  const held: HeldPersonalExport = {
    capture,
    signal: owner.signal,
    assertActive() {
      if (owner.signal.aborted) throw platformError("cancelled");
    },
  };
  let readAt = 0,
    serial = 100;
  return {
    held,
    material,
    owner,
    plain,
    image,
    metadata,
    parts,
    requests,
    createId: () => id(serial++),
    async read(
      request: PersonalExportRequest,
      signal: AbortSignal,
    ): Promise<unknown> {
      check(!signal.aborted, "live captured source read");
      check(
        JSON.stringify(personalExportRequestSchema.parse(request)) ===
          JSON.stringify(personalExportRequestSchema.parse(requests[readAt])),
        "exact source cursor",
      );
      return structuredClone(parts[readAt++]);
    },
    async download(
      reference: PersonalArchiveImage,
      signal: AbortSignal,
    ): Promise<unknown> {
      check(
        !signal.aborted && reference.objectId === id(5),
        "captured image identity",
      );
      check(
        reference.metadata.mimeType === metadata.mimeType &&
          reference.metadata.byteSize === metadata.byteSize &&
          reference.metadata.width === metadata.width &&
          reference.metadata.height === metadata.height &&
          reference.metadata.sha256 === metadata.sha256,
        "captured image metadata",
      );
      return image.slice();
    },
  };
}

/** Independent passphrase recovery verifies every actual encrypted entry and exact
 * synthetic source bytes. Bounded in-memory inventories belong only to this fixture. */
export async function recoverPersonalExportFixture(
  archive: Map<string, Uint8Array>,
  expected: Pick<
    Awaited<ReturnType<typeof createPersonalExportFixture>>,
    "held" | "plain" | "image"
  > & { imageObjectId?: string },
) {
  const key = archive.get("key.age"),
    root = archive.get("manifest.age");
  check(
    key !== undefined && root !== undefined && archive.size < 300,
    "bounded complete archive",
  );
  const keys = new Decrypter();
  keys.addPassphrase(exportFixturePassphrase);
  const identity = (await keys.decrypt(key, "text")).trim(),
    reader = new Decrypter();
  reader.addIdentity(identity);
  const manifest = portableManifestSchema.parse(
    JSON.parse(await reader.decrypt(root, "text")),
  );
  check(
    manifest.scope === "personal-assets" &&
      manifest.generationId === expected.held.capture.exportId &&
      manifest.sourceId === expected.held.capture.sourceId &&
      manifest.createdAt === expected.held.capture.capturedAt,
    "exact personal root",
  );
  check(
    (await identityToRecipient(identity)) === manifest.key.recipient &&
      (await portableBytesSha256(key)) === manifest.key.identitySha256,
    "independent recovered key",
  );
  let progress = startPortableProgress(manifest),
    images = 0;
  const used = new Set(["key.age", "manifest.age"]),
    data = new Map<string, number[]>();
  while (progress.nextPage !== null) {
    const link = progress.nextPage,
      name = portableEntryName(link.id),
      bytes = archive.get(name);
    check(bytes !== undefined && !used.has(name), "unique page");
    used.add(name);
    check(
      bytes.length === link.ciphertextBytes &&
        (await portableBytesSha256(bytes)) === link.ciphertextSha256,
      "exact page cipher",
    );
    const page = portablePageSchema.parse(
      JSON.parse(await reader.decrypt(bytes, "text")),
    );
    const next = advancePortableProgress(manifest, progress, page);
    for (const part of page.parts) {
      const name = portableEntryName(part.id),
        bytes = archive.get(name);
      check(bytes !== undefined && !used.has(name), "unique part");
      used.add(name);
      check(
        bytes.length === part.ciphertextBytes &&
          (await portableBytesSha256(bytes)) === part.ciphertextSha256,
        "exact part cipher",
      );
      const plain = await reader.decrypt(bytes);
      check(
        plain.length === part.plaintextBytes &&
          (await portableBytesSha256(plain)) === part.plaintextSha256,
        "exact decrypted bytes",
      );
      if (part.kind === "image") {
        check(
          part.objectId === (expected.imageObjectId ?? id(5)) &&
            plain.length === expected.image.length &&
            plain.every((byte, at) => byte === expected.image[at]),
          "captured image equality",
        );
        images++;
      } else {
        const prior = data.get(part.entity) ?? [];
        check(part.offset === prior.length, "ordered source offsets");
        data.set(part.entity, prior.concat([...plain]));
      }
      plain.fill(0);
    }
    progress = next;
  }
  check(
    isPortableProgressComplete(manifest, progress) &&
      used.size === archive.size &&
      images === expected.held.capture.imageCount,
    "complete archive inventory",
  );
  for (const [entity, bytes] of expected.plain) {
    const actual = data.get(entity);
    check(
      actual !== undefined &&
        actual.length === bytes.length &&
        bytes.every((byte, at) => byte === actual[at]),
      "exact source row equality",
    );
  }
  return {
    entries: archive.size,
    pages: progress.pages,
    parts: progress.parts,
    images,
  };
}
