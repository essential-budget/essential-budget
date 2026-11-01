import { requireBackupInspection } from "../src/backup-object.js";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  snapshotUploadContextResultSchema,
  snapshotUploadTransitionSchema,
  decodeSnapshotUploadContext,
  matchesUploadContext,
  requireUploadReceipt,
  type SnapshotUploadContext,
} from "../src/backup-upload-context.js";
import type { SnapshotUploadDescriptor } from "../src/backup-upload.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const key = Buffer.concat([Buffer.from(header), Buffer.alloc(107)]);
const context: SnapshotUploadContext = {
  state: "upload-context",
  generationId: id,
  sourceId: other,
  sourceRevision: 0,
  currencyLocked: true,
  capturedAt: "2026-11-01T00:00:00.000Z",
  material: {
    format: "essential-budget-recovery-key-v1",
    keyId: id,
    recipient: "age1" + "q".repeat(58),
    encryptedIdentity: key.toString("base64"),
    identitySha256: createHash("sha256").update(key).digest("hex"),
  },
  rowCount: 2,
  byteCount: 6,
  imageCount: 0,
  contents: { budget: 1, "budget-guard": 1 },
  offsets: {},
  cursor: { row: 1, byte: 0 },
  partCount: 0,
  completedRows: 0,
  completedBytes: 0,
  pending: null,
};
const descriptor: SnapshotUploadDescriptor = {
  id,
  generationId: id,
  entity: "budget-guard",
  offset: 0,
  rows: 1,
  start: { row: 1, byte: 0 },
  next: { row: 2, byte: 0 },
  plaintextBytes: 3,
  plaintextSha256: "a".repeat(64),
  ciphertextBytes: 203,
  ciphertextSha256: "b".repeat(64),
};
const intermediate: SnapshotUploadContext = {
  ...context,
  cursor: { row: 2, byte: 0 },
  partCount: 1,
  completedRows: 1,
  completedBytes: 3,
  offsets: { "budget-guard": 3 },
};
const terminal: SnapshotUploadContext = {
  ...context,
  cursor: null,
  partCount: 2,
  completedRows: 2,
  completedBytes: 6,
  offsets: { "budget-guard": 3, budget: 3 },
};
describe("captured upload context and exact receipt correlation", () => {
  it("accepts only explicit stored-object evidence and matching actual byte metadata", () => {
    const actual = {
      state: "verified",
      ciphertextBytes: 203,
      ciphertextSha256: "b".repeat(64),
    };
    for (const input of [{ state: "absent" }, { state: "corrupt" }, actual])
      expect(requireBackupInspection(input, descriptor)).toEqual(input);
    for (const input of [
      null,
      { state: "unknown" },
      { state: "absent", extra: true },
      { ...actual, ciphertextBytes: 202 },
      { ...actual, ciphertextSha256: "a".repeat(64) },
      { ...actual, ciphertextBytes: 4195513 },
    ])
      expect(() => requireBackupInspection(input, descriptor)).toThrow(
        "invalid_input",
      );
  });
  it("validates captured encrypted material, independent totals and owned metadata", async () => {
    for (const value of [
      context,
      intermediate,
      terminal,
      { ...context, pending: { position: 1, descriptor } },
    ]) {
      const parsed = await decodeSnapshotUploadContext(value);
      expect(parsed).toEqual(value);
      expect(parsed).not.toBe(value);
    }
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
    ])
      expect(await decodeSnapshotUploadContext({ state })).toEqual({ state });
    await expect(decodeSnapshotUploadContext(null)).rejects.toThrow(
      "invalid_input",
    );
    await expect(
      decodeSnapshotUploadContext({
        ...context,
        material: { ...context.material, identitySha256: "a".repeat(64) },
      }),
    ).rejects.toThrow("invalid_input");
  });
  it("rejects inconsistent counts, cursor positions, offset entities and pending receipts", () => {
    const changes = [
      { contents: { "budget-guard": 1 } },
      { contents: { budget: 1 } },
      { contents: { budget: 1, "budget-guard": 1, account: 1 } },
      { offsets: { "budget-guard": 1 } },
      { offsets: { account: 1 }, completedBytes: 1 },
      { completedRows: 3 },
      {
        completedRows: 3,
        completedBytes: 3,
        offsets: { "budget-guard": 3 },
        partCount: 1,
        cursor: { row: 4, byte: 0 },
      },
      {
        completedRows: 2,
        completedBytes: 3,
        offsets: { "budget-guard": 3 },
        partCount: 1,
        cursor: { row: 3, byte: 0 },
      },
      { byteCount: 1 },
      { completedRows: 1, cursor: { row: 2, byte: 0 } },
      { completedBytes: 7, offsets: { "budget-guard": 7 } },
      { partCount: 1 },
      { completedBytes: 1, offsets: { "budget-guard": 1 } },
      { cursor: null },
      { cursor: null, completedRows: 2 },
      { cursor: { row: 2, byte: 0 } },
      { completedRows: 2, cursor: { row: 3, byte: 0 } },
      { cursor: { row: 1, byte: 1 } },
      { completedBytes: 6, offsets: { "budget-guard": 6 }, partCount: 1 },
      { pending: { position: 2, descriptor } },
      { contents: { budget: 1, "budget-guard": 1, attribution: 1 } },
      { rowCount: Number.MAX_SAFE_INTEGER + 1 },
      { extra: true },
    ];
    for (const change of changes)
      expect(
        snapshotUploadContextResultSchema.safeParse({ ...context, ...change })
          .success,
        JSON.stringify(change),
      ).toBe(false);
    expect(
      snapshotUploadContextResultSchema.safeParse({
        ...terminal,
        pending: { position: 3, descriptor },
      }).success,
    ).toBe(false);
  });
  it("binds every reservation to the source position without treating partial rows as completed", () => {
    expect(matchesUploadContext(context, descriptor, 1)).toBe(true);
    const partial = {
      ...descriptor,
      rows: 0,
      plaintextBytes: 1,
      ciphertextBytes: 201,
      next: { row: 1, byte: 1 },
    };
    expect(matchesUploadContext(context, partial, 1)).toBe(true);
    const partialContext = {
      ...context,
      partCount: 1,
      completedBytes: 1,
      offsets: { "budget-guard": 1 },
      cursor: { row: 1, byte: 1 },
    };
    expect(
      snapshotUploadContextResultSchema.safeParse(partialContext).success,
    ).toBe(true);
    expect(
      matchesUploadContext(
        partialContext,
        {
          ...partial,
          offset: 1,
          start: { row: 1, byte: 1 },
          next: { row: 1, byte: 2 },
        },
        2,
      ),
    ).toBe(true);
    const end = {
      ...descriptor,
      entity: "budget" as const,
      start: { row: 2, byte: 0 },
      next: null,
    };
    expect(matchesUploadContext(intermediate, end, 2)).toBe(true);
    expect(matchesUploadContext(intermediate, { ...end, rows: 0 }, 2)).toBe(
      false,
    );
    expect(
      matchesUploadContext(intermediate, { ...end, plaintextBytes: 2 }, 2),
    ).toBe(false);
    expect(matchesUploadContext(terminal, descriptor, 3)).toBe(false);
    expect(matchesUploadContext(context, descriptor, 2)).toBe(false);
    expect(
      matchesUploadContext(
        { ...context, contents: { ...context.contents, account: 10 } },
        { ...descriptor, entity: "account", rows: 2, plaintextBytes: 1 },
        1,
      ),
    ).toBe(false);
    expect(
      matchesUploadContext(
        { ...context, contents: { ...context.contents, account: 10 } },
        { ...descriptor, entity: "account", rows: 3 },
        1,
      ),
    ).toBe(false);
    expect(
      matchesUploadContext(
        { ...context, contents: { ...context.contents, account: 10 } },
        {
          ...descriptor,
          entity: "account",
          rows: 2,
          next: { row: 3, byte: 0 },
        },
        1,
      ),
    ).toBe(false);
    for (const change of [
      { generationId: other },
      { start: { row: 2, byte: 0 } },
      { start: { row: 1, byte: 1 } },
      { offset: 1 },
      { entity: "account" as const },
      { rows: 3 },
      { plaintextBytes: 7 },
      { next: { row: 1, byte: 0 } },
      { rows: 2, next: { row: 3, byte: 0 } },
      { plaintextBytes: 6 },
      { next: { row: 2, byte: 3 } },
      { rows: 0, next: { row: 1, byte: 1 } },
    ])
      expect(
        matchesUploadContext(context, { ...descriptor, ...change }, 1),
        JSON.stringify(change),
      ).toBe(false);
  });
  it("accepts only exact immutable transition receipts and strict refusal shapes", () => {
    for (const state of [
      "upload-reserved",
      "upload-pending",
      "upload-verified",
      "upload-abandoned",
    ] as const) {
      const value = {
        state,
        position: 1,
        descriptor: Object.fromEntries(Object.entries(descriptor).reverse()),
      };
      expect(requireUploadReceipt(value, descriptor, 1)).toEqual(value);
    }
    for (const state of [
      "upload-missing",
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
    ])
      expect(requireUploadReceipt({ state }, descriptor, 1)).toEqual({ state });
    for (const value of [
      null,
      { state: "upload-missing", extra: 1 },
      { state: "upload-verified", position: 2, descriptor },
      {
        state: "upload-verified",
        position: 1,
        descriptor: { ...descriptor, ciphertextSha256: "c".repeat(64) },
      },
    ])
      expect(() => requireUploadReceipt(value, descriptor, 1)).toThrow(
        "invalid_input",
      );
    expect(
      snapshotUploadTransitionSchema.safeParse({ state: "done" }).success,
    ).toBe(false);
  });
});
