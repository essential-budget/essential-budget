import { describe, expect, it } from "vitest";
import {
  createSnapshotUploadDescriptor,
  snapshotUploadDescriptorSchema,
} from "../src/backup-upload.js";
import { startSnapshotAssembly } from "../src/backup-part.js";
const id = "00000000-0000-4000-8000-000000000001";
const assembly = {
  ...startSnapshotAssembly({
    generationId: id,
    recipient: "age1" + "q".repeat(58),
    rowCount: 3,
    cursor: { row: 1, byte: 0 },
    offsets: {},
    limitBytes: 4194304,
  }),
  entity: "account" as const,
  offset: 0,
  rows: 1,
  bytes: 2,
  reads: 1,
  next: { row: 2, byte: 0 },
  stopped: true,
};
const encryption = {
  plaintextBytes: 2,
  plaintextSha256: "a".repeat(64),
  ciphertextBytes: 202,
  ciphertextSha256: "b".repeat(64),
};
describe("immutable upload receipt contract", () => {
  it("binds exact source continuation and encryption metadata without aliasing input", () => {
    const before = structuredClone(assembly);
    const descriptor = createSnapshotUploadDescriptor(id, assembly, encryption);
    expect(descriptor).toEqual({
      id,
      generationId: id,
      entity: "account",
      offset: 0,
      rows: 1,
      start: { row: 1, byte: 0 },
      next: { row: 2, byte: 0 },
      ...encryption,
    });
    descriptor.start.byte = 99;
    expect(assembly).toEqual(before);
    expect(
      createSnapshotUploadDescriptor(
        id,
        { ...assembly, next: null },
        encryption,
      ).next,
    ).toBeNull();
  });
  it("refuses incomplete preparation and mismatched encrypted source bytes", () => {
    for (const input of [
      { ...assembly, stopped: false },
      { ...assembly, entity: null },
      { ...assembly, bytes: 3 },
    ])
      expect(() =>
        createSnapshotUploadDescriptor(id, input, encryption),
      ).toThrow();
    expect(() =>
      createSnapshotUploadDescriptor("bad", assembly, encryption),
    ).toThrow();
  });
  it("enforces exact ciphertext sizing, bounded metadata and safe totals", () => {
    const valid = createSnapshotUploadDescriptor(id, assembly, encryption);
    for (const change of [
      { ciphertextBytes: 203 },
      { plaintextBytes: 0 },
      { plaintextBytes: 1.5 },
      { plaintextBytes: 4194305 },
      { rows: 2049 },
      { entity: "attribution" },
      { offset: Number.MAX_SAFE_INTEGER },
      { next: { row: 0, byte: 0 } },
      { start: { row: 1, byte: -1 } },
      { plaintextSha256: "bad" },
      { unexpected: true },
    ])
      expect(
        snapshotUploadDescriptorSchema.safeParse({ ...valid, ...change })
          .success,
      ).toBe(false);
    expect(
      snapshotUploadDescriptorSchema.parse({
        ...valid,
        plaintextBytes: 4194304,
        ciphertextBytes: 4195512,
        rows: 0,
        next: { row: 1, byte: 4194304 },
      }).plaintextBytes,
    ).toBe(4194304);
  });
});
