import { describe, expect, it } from "vitest";
import {
  backupExportRequestSchema,
  backupExportEntrySchema,
  requireBackupExportResult,
  requireBackupExportContext,
} from "../src/backup-export-metadata.js";
import { budgetPortableKinds } from "../src/portable-manifest.js";
import { id } from "./fixtures.js";
const hash = "a".repeat(64);
const identity = { downloadId: id(1), generationId: id(2) };
const contextRequest = { ...identity, operation: "context" };
const pageRequest = { ...identity, operation: "page", cursor: null, limit: 3 };
const key = {
  keyId: id(3),
  recipient: "age1" + "q".repeat(58),
  identitySha256: hash,
};
const contents = {
  ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
  budget: 1,
  "budget-guard": 1,
};
const context = {
  state: "export-context",
  downloadId: id(1),
  manifest: {
    format: "essential-budget-hosted-v1",
    contentVersion: 1,
    scope: "budget",
    generationId: id(2),
    sourceId: id(4),
    sourceRevision: 0,
    capturedAt: "2026-11-01T12:00:00.000Z",
    currencyLocked: true,
    key,
    firstPage: { id: id(5), ciphertextBytes: 512, ciphertextSha256: hash },
    pageCount: 1,
    dataPartCount: 2,
    imageCount: 0,
    rowCount: 2,
    byteCount: 200,
    contents,
  },
};
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const held = {
  state: "download-ready",
  ...identity,
  requestId: id(6),
  budgetId: id(4),
  capturedAt: context.manifest.capturedAt,
  expiresAt: "2026-11-01T12:02:00.000Z",
  rowCount: 2,
  byteCount: 200,
  imageCount: 0,
  material: {
    ...key,
    format: "essential-budget-recovery-key-v1",
    encryptedIdentity: btoa(header + "x".repeat(107)),
  },
  root: { id: id(7), ciphertextBytes: 512, ciphertextSha256: hash },
};
const ended = { state: "download-ended", downloadId: id(1), requestId: id(6) };
const data = (position: number) => ({
  kind: "data",
  position,
  id: id(20 + position),
  entity: "budget",
  offset: (position - 1) * 100,
  rows: 1,
  plaintextBytes: 100,
  plaintextSha256: hash,
  ciphertextBytes: 300,
  ciphertextSha256: hash,
});
const image = (n: number) => ({
  kind: "image-reference",
  objectId: id(n),
  metadata: {
    mimeType: "image/png",
    byteSize: 100,
    sha256: hash,
    width: 5,
    height: 5,
  },
});
const page = {
  state: "export-page",
  ...identity,
  cursor: null,
  entries: [image(12), data(2), data(1)],
  next: null,
};
describe("immutable bounded browser export metadata", () => {
  it("accepts captured context and explicit unavailable or ended holds", () => {
    expect(requireBackupExportResult(contextRequest, context)).toEqual(context);
    expect(requireBackupExportContext(held, context)).toEqual(context);
    expect(requireBackupExportResult(contextRequest, ended)).toEqual(ended);
    expect(
      requireBackupExportResult(pageRequest, { state: "download-unavailable" }),
    ).toEqual({ state: "download-unavailable" });
  });
  it("rejects malformed requests and replies, unexpected operation states and identity mismatches", () => {
    for (const request of [
      null,
      { ...pageRequest, limit: 0 },
      { ...pageRequest, limit: 257 },
      { ...contextRequest, actorId: id(9) },
      { ...pageRequest, cursor: { kind: "data", position: 0 } },
      { ...pageRequest, cursor: { kind: "image", objectId: "bad" } },
    ]) {
      expect(backupExportRequestSchema.safeParse(request).success).toBe(false);
      expect(() => requireBackupExportResult(request, context)).toThrow(
        "invalid_input",
      );
    }
    for (const reply of [
      null,
      { ...ended, downloadId: id(9) },
      { ...context, downloadId: id(9) },
      { ...context, manifest: { ...context.manifest, generationId: id(9) } },
      page,
    ])
      expect(() => requireBackupExportResult(contextRequest, reply)).toThrow(
        "invalid_input",
      );
    for (const reply of [
      context,
      { ...page, generationId: id(9) },
      { ...page, cursor: { kind: "image", objectId: id(13) } },
    ])
      expect(() => requireBackupExportResult(pageRequest, reply)).toThrow(
        "invalid_input",
      );
    expect(() =>
      requireBackupExportResult({ ...pageRequest, limit: 2 }, page),
    ).toThrow("invalid_input");
  });
  it("walks reverse image pages, crosses into data and terminates at position one", () => {
    const images = {
      ...page,
      entries: [image(12), image(11)],
      next: { kind: "image", objectId: id(11) },
    };
    expect(
      requireBackupExportResult({ ...pageRequest, limit: 2 }, images),
    ).toEqual(images);
    expect(requireBackupExportResult(pageRequest, page)).toEqual(page);
    const crossing = { ...page, cursor: { kind: "image", objectId: id(13) } };
    expect(
      requireBackupExportResult(
        { ...pageRequest, cursor: crossing.cursor },
        crossing,
      ),
    ).toEqual(crossing);
    const fragment = {
      ...page,
      entries: [{ ...data(3), rows: 0 }],
      next: { kind: "data", position: 3 },
    };
    expect(
      requireBackupExportResult({ ...pageRequest, limit: 1 }, fragment),
    ).toEqual(fragment);
    const tail = {
      ...page,
      cursor: { kind: "data", position: 3 },
      entries: [data(2), { ...data(1), entity: "budget-guard" }],
    };
    expect(
      requireBackupExportResult({ ...pageRequest, cursor: tail.cursor }, tail),
    ).toEqual(tail);
    const exhausted = {
      ...page,
      cursor: { kind: "data", position: 1 },
      entries: [],
    };
    expect(
      requireBackupExportResult(
        { ...pageRequest, cursor: exhausted.cursor },
        exhausted,
      ),
    ).toEqual(exhausted);
    expect(
      requireBackupExportResult(pageRequest, { ...page, entries: [data(1)] }),
    ).toEqual({ ...page, entries: [data(1)] });
  });
  it("rejects duplicate objects, reversed phases, gaps, noncontiguous offsets and early termination", () => {
    for (const entries of [
      [image(12), image(12)],
      [image(11), image(12)],
      [data(2), image(12)],
      [data(3), data(1)],
      [data(2), { ...data(1), offset: 1 }],
      [data(2)],
      [image(12)],
      [],
    ])
      expect(() =>
        requireBackupExportResult(pageRequest, { ...page, entries }),
      ).toThrow("invalid_input");
    const cursor = { kind: "data", position: 3 };
    expect(() =>
      requireBackupExportResult(
        { ...pageRequest, cursor },
        { ...page, cursor },
      ),
    ).toThrow("invalid_input");
    const imageCursor = { kind: "image", objectId: id(12) };
    expect(() =>
      requireBackupExportResult(
        { ...pageRequest, cursor: imageCursor },
        { ...page, cursor: imageCursor },
      ),
    ).toThrow("invalid_input");
    expect(
      backupExportEntrySchema.safeParse({ ...data(1), ciphertextBytes: 299 })
        .success,
    ).toBe(false);
  });
  it("requires exact full-page continuation and refuses continuation beyond the beginning", () => {
    for (const next of [
      { kind: "data", position: 2 },
      { kind: "data", position: 1 },
      { kind: "image", objectId: id(9) },
    ])
      expect(() =>
        requireBackupExportResult(pageRequest, { ...page, next }),
      ).toThrow("invalid_input");
    expect(() =>
      requireBackupExportResult(pageRequest, {
        ...page,
        entries: [data(3)],
        next: { kind: "data", position: 3 },
      }),
    ).toThrow("invalid_input");
  });
  it("binds every captured context identity, count and key field to the held generation", () => {
    for (const lease of [null, ended])
      expect(() => requireBackupExportContext(lease, context)).toThrow(
        "invalid_input",
      );
    expect(() => requireBackupExportContext(held, null)).toThrow(
      "invalid_input",
    );
    for (const patch of [
      { downloadId: id(9) },
      { generationId: id(9) },
      { budgetId: id(9) },
      { capturedAt: "2026-11-01T11:59:00.000Z" },
      { rowCount: 3 },
      { byteCount: 201 },
      { imageCount: 1 },
      { material: { ...held.material, keyId: id(9) } },
      { material: { ...held.material, recipient: "age1" + "p".repeat(58) } },
      { material: { ...held.material, identitySha256: "b".repeat(64) } },
    ])
      expect(() =>
        requireBackupExportContext({ ...held, ...patch }, context),
      ).toThrow("invalid_input");
  });
});
