import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  personalExportContextSchema,
  personalExportPartSchema,
  personalExportRequestSchema,
  personalExportResultSchema,
  requirePersonalExportResult,
  requirePersonalExportRenewal,
  decodePersonalExportPart,
  type PersonalExportPart,
} from "../src/personal-export.js";
import { personalPortableKinds } from "../src/portable-manifest.js";
import { decodeSnapshotFragment } from "../src/snapshot-fragment.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context = personalExportContextSchema.parse({
  exportId: id(1),
  sourceId: id(2),
  scope: "personal-assets",
  capturedAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2026-01-01T01:00:00.000Z",
  rowCount: 2,
  byteCount: 4,
  imageCount: 0,
  contents: Object.fromEntries(
    personalPortableKinds.map((kind) => [
      kind,
      kind === "user-settings" || kind === "notification" ? 1 : 0,
    ]),
  ),
});
const begin = { operation: "begin", requestId: id(3), devicePreferences: null };
const admission = { operation: "begin", requestId: id(3), exportId: id(1) };
const part = (
  body = "a\n",
  patch: Partial<PersonalExportPart> = {},
): PersonalExportPart => ({
  operation: "read",
  exportId: id(1),
  entity: "notification",
  offset: 0,
  rows: 1,
  byteCount: Buffer.byteLength(body),
  bytes: Buffer.from(body).toString("base64"),
  sha256: createHash("sha256").update(body).digest("hex"),
  next: { row: 2, byte: 0 },
  ...patch,
});
const read = {
  operation: "read",
  exportId: id(1),
  cursor: { row: 1, byte: 0 },
  limitBytes: 137,
};
const expectation = {
  context,
  cursor: read.cursor,
  limitBytes: 137,
  offsets: {},
};
describe("personal export wire and immutable content boundaries", () => {
  it("preserves every captured field across renewal and rejects a shorter lease", () => {
    const next = { ...context, expiresAt: "2026-01-01T02:00:00.000Z" };
    expect(requirePersonalExportRenewal(context, next)).toEqual(next);
    expect(requirePersonalExportRenewal(context, context)).toEqual(context);
    for (const change of [
      { exportId: id(4) },
      { sourceId: id(4) },
      { capturedAt: "2026-01-01T00:00:00.001Z" },
      { rowCount: 3, contents: { ...context.contents, notification: 2 } },
      { byteCount: 5 },
      {
        imageCount: 1,
        contents: { ...context.contents, notification: 0, "file-object": 1 },
      },
      { expiresAt: "2026-01-01T00:30:00.000Z" },
      { contents: { ...context.contents, notification: 0, "product-name": 1 } },
    ])
      expect(() =>
        requirePersonalExportRenewal(context, { ...context, ...change }),
      ).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => requirePersonalExportRenewal(null, next)).toThrow();
    expect(() => requirePersonalExportRenewal(context, null)).toThrow();
  });
  it("accepts strict capture choices and every correlated operation", () => {
    expect(personalExportRequestSchema.parse(begin)).toEqual(begin);
    expect(
      personalExportRequestSchema.parse({
        ...begin,
        devicePreferences: {
          language: "es",
          formatLocale: "es-ES",
          theme: "system",
          fontScale: 1.2,
        },
      }),
    ).toHaveProperty("devicePreferences.language", "es");
    expect(requirePersonalExportResult(begin, admission, id(2))).toEqual(
      admission,
    );
    for (const operation of ["context", "renew"]) {
      const reply = { ...context, operation };
      expect(
        requirePersonalExportResult(
          { operation, exportId: id(1) },
          reply,
          id(2),
        ),
      ).toEqual(reply);
    }
    for (const [state, removed] of [
      ["absent", 0],
      ["absent", 15],
      ["discarding", 256],
    ]) {
      const reply = { operation: "discard", exportId: id(1), state, removed };
      expect(
        requirePersonalExportResult(
          { operation: "discard", exportId: id(1) },
          reply,
          id(2),
        ),
      ).toEqual(reply);
    }
    expect(requirePersonalExportResult(read, part(), id(2))).toEqual(part());
    expect(
      requirePersonalExportResult(
        read,
        part("a", { rows: 0, next: { row: 1, byte: 1 } }),
        id(2),
      ),
    ).toHaveProperty("rows", 0);
    expect(
      requirePersonalExportResult(
        read,
        part("a\nb\n", { rows: 2, next: null }),
        id(2),
      ),
    ).toHaveProperty("next", null);
  });
  it("rejects authority injection, unsupported entities, bounds and inconsistent capture totals", () => {
    for (const input of [
      { ...begin, actorId: id(2) },
      {
        ...begin,
        devicePreferences: {
          language: "en",
          formatLocale: "en-US",
          theme: "system",
          apiKey: "synthetic",
        },
      },
      { ...read, limitBytes: 4194305 },
      { ...read, cursor: { row: 0, byte: 0 } },
    ])
      expect(personalExportRequestSchema.safeParse(input).success).toBe(false);
    for (const change of [
      { scope: "budget" },
      { contents: { ...context.contents, "user-settings": 0 } },
      { imageCount: 1 },
      { rowCount: 3 },
      { byteCount: 1 },
      { expiresAt: context.capturedAt },
      {
        contents: {
          ...context.contents,
          notification: Number.MAX_SAFE_INTEGER,
          "product-name": Number.MAX_SAFE_INTEGER,
        },
      },
      { contents: { ...context.contents, unknown: 0 } },
    ])
      expect(
        personalExportContextSchema.safeParse({ ...context, ...change })
          .success,
      ).toBe(false);
    for (const change of [
      { entity: "account" },
      { offset: Number.MAX_SAFE_INTEGER },
      { rows: 257 },
      { secret: "synthetic" },
    ])
      expect(
        personalExportPartSchema.safeParse({ ...part(), ...change }).success,
      ).toBe(false);
    expect(
      personalExportResultSchema.safeParse({
        operation: "discard",
        exportId: id(1),
        state: "discarding",
        removed: 255,
      }).success,
    ).toBe(false);
  });
  it("refuses mismatched operations, request identity, owner, capture and read cursor", () => {
    const pairs: [unknown, unknown][] = [
      [null, admission],
      [begin, null],
      [begin, { ...admission, operation: "unknown" }],
      [begin, { ...context, operation: "context" }],
      [begin, { ...admission, requestId: id(4) }],
      [
        { operation: "context", exportId: id(4) },
        { ...context, operation: "context" },
      ],
      [
        { operation: "context", exportId: id(1) },
        { ...context, sourceId: id(4), operation: "context" },
      ],
      [{ ...read, limitBytes: 1 }, part()],
      [read, part("a\n", { next: { row: 3, byte: 0 } })],
      [read, part("a", { rows: 0, next: { row: 1, byte: 2 } })],
    ];
    for (const [request, reply] of pairs)
      expect(() =>
        requirePersonalExportResult(request, reply, id(2)),
      ).toThrowError(expect.objectContaining({ code: "invalid_input" }));
  });
  it("binds and owns personal bytes, including exact nonzero offsets", async () => {
    const input = part(),
      before = structuredClone({ input, expectation });
    const decoded = await decodePersonalExportPart(input, expectation);
    expect(Buffer.from(decoded.bytes).toString()).toBe("a\n");
    decoded.bytes.fill(0);
    expect({ input, expectation }).toEqual(before);
    expect(
      (
        await decodePersonalExportPart(part("b\n", { offset: 2, next: null }), {
          ...expectation,
          cursor: { row: 2, byte: 0 },
          offsets: { notification: 2 },
        })
      ).part.offset,
    ).toBe(2);
    for (const [value, expected] of [
      [null, expectation],
      [input, null],
      [part("a\n", { exportId: id(4) }), expectation],
      [part("a\n", { offset: 1 }), expectation],
      [part("a\n", { entity: "product-name" }), expectation],
      [part("a\n", { sha256: "0".repeat(64) }), expectation],
    ])
      await expect(
        decodePersonalExportPart(value, expected),
      ).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("validates the shared fragment position even outside a scope-specific decoder", async () => {
    for (const [value, expected] of [
      [null, { rowCount: 2, cursor: read.cursor, limitBytes: 137 }],
      [part(), null],
      [part(), { rowCount: 2, cursor: { row: 3, byte: 0 }, limitBytes: 137 }],
    ])
      await expect(
        decodeSnapshotFragment(value, expected),
      ).rejects.toMatchObject({ code: "invalid_input" });
  });
});
