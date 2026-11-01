import { describe, expect, it } from "vitest";
import {
  backupWorkerRequestSchema,
  backupCaptureResultSchema,
} from "../src/backup-worker.js";
const id = "00000000-0000-4000-8000-000000000001";
const claim = { jobId: id, claimToken: id, claimFence: 1 };
const descriptor = {
  id,
  generationId: id,
  entity: "budget",
  offset: 0,
  rows: 1,
  start: { row: 1, byte: 0 },
  next: null,
  plaintextBytes: 3,
  plaintextSha256: "a".repeat(64),
  ciphertextBytes: 203,
  ciphertextSha256: "b".repeat(64),
};
const operations = [
  { operation: "capture", ...claim },
  { operation: "context", ...claim },
  {
    operation: "read",
    ...claim,
    cursor: { row: 1, byte: 0 },
    limitBytes: 4194304,
  },
  { operation: "reserve", ...claim, descriptor },
  {
    operation: "verify",
    ...claim,
    partId: id,
    ciphertextBytes: 203,
    ciphertextSha256: "b".repeat(64),
  },
  { operation: "abandon", ...claim, partId: id },
  { operation: "catalog-prepare", ...claim },
  {
    operation: "catalog-reserve",
    ...claim,
    objectId: id,
    ciphertextBytes: 203,
    ciphertextSha256: "b".repeat(64),
  },
  {
    operation: "catalog-verify",
    ...claim,
    objectId: id,
    ciphertextBytes: 203,
    ciphertextSha256: "b".repeat(64),
  },
  { operation: "catalog-abandon", ...claim, objectId: id },
  { operation: "image-prepare", ...claim },
  { operation: "publish", ...claim },
  {
    operation: "image-verify",
    ...claim,
    objectId: id,
    position: 1,
    metadata: {
      mimeType: "image/png",
      byteSize: 100,
      sha256: "a".repeat(64),
      width: 5,
      height: 5,
    },
  },
];
describe("strict internal backup worker RPC contracts", () => {
  it("allows exactly the thirteen scoped operations with owned validated requests", () => {
    for (const operation of operations) {
      const result = backupWorkerRequestSchema.parse(operation);
      expect(result).toEqual(operation);
      expect(result).not.toBe(operation);
      for (const extra of [
        { actorId: id },
        { arbitrarySql: "select 1" },
        { jobId: "bad" },
        { claimFence: 0 },
        { claimFence: 1.5 },
        { claimFence: Number.MAX_SAFE_INTEGER + 1 },
      ])
        expect(
          backupWorkerRequestSchema.safeParse({ ...operation, ...extra })
            .success,
        ).toBe(false);
    }
  });
  it("rejects unknown operations, malformed nested source ranges and impossible receipts", () => {
    for (const input of [
      null,
      [],
      { ...claim, operation: "restore" },
      { ...operations[2], limitBytes: 4194305 },
      { ...operations[2], cursor: { row: 0, byte: 0 } },
      { ...operations[2], cursor: { row: 1, byte: -1 } },
      { ...operations[3], descriptor: { ...descriptor, ciphertextBytes: 204 } },
      { ...operations[4], ciphertextBytes: 200 },
      { ...operations[4], ciphertextBytes: 4195513 },
      { ...operations[4], ciphertextSha256: "bad" },
      { ...operations[5], partId: "bad" },
      { ...operations[6], objectId: id },
      { ...operations[7], ciphertextBytes: 262393 },
      { ...operations[7], ciphertextBytes: 200 },
      { ...operations[8], ciphertextSha256: "bad" },
      { ...operations[9], objectId: "bad" },
      { ...operations[9], generationId: id },
      { ...operations[10], objectId: id },
      { ...operations[11], generationId: id },
      { ...operations[12], position: 0 },
      { ...operations[12], metadata: {} },
      { ...operations[12], objectId: "bad" },
    ])
      expect(backupWorkerRequestSchema.safeParse(input).success).toBe(false);
  });
  it("keeps capture readiness separate from missing prerequisites and current authority refusal", () => {
    const ready = {
      state: "snapshot-ready",
      generationId: id,
      rowCount: 2,
      byteCount: 100,
      imageCount: 0,
    };
    expect(backupCaptureResultSchema.parse(ready)).toEqual(ready);
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "recovery-required",
      "dependency-required",
      "generation-closed",
    ])
      expect(backupCaptureResultSchema.parse({ state })).toEqual({ state });
    for (const input of [
      { ...ready, rowCount: 0 },
      { ...ready, imageCount: -1 },
      { state: "published" },
      { state: "denied", metadata: ready },
    ])
      expect(backupCaptureResultSchema.safeParse(input).success).toBe(false);
  });
});
