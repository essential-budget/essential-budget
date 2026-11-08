import { describe, expect, it } from "vitest";
import {
  recoveryKeyReadRequestSchema,
  recoveryKeyReadResultSchema,
  recoveryKeyEnrollmentSchema,
  recoveryKeyEnrollmentReceiptSchema,
  matchesRecoveryKeyRead,
  matchesRecoveryKeyEnrollment,
} from "../src/recovery-enrollment.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id,
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: btoa(header + "x".repeat(107)),
  identitySha256: "a".repeat(64),
};
const request = recoveryKeyEnrollmentSchema.parse({
  command: "recovery.enroll",
  requestId: id,
  budgetId: id,
  expectedVersion: 0,
  material,
});
const key = {
  ...material,
  budgetId: id,
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
};
const receipt = recoveryKeyEnrollmentReceiptSchema.parse({
  command: "recovery.enroll",
  requestId: id,
  key: {
    format: material.format,
    keyId: id,
    recipient: material.recipient,
    identitySha256: material.identitySha256,
    budgetId: id,
    version: 1,
    createdAt: key.createdAt,
  },
  scopeRevision: 4,
});

describe("owner recovery key read and enrollment protocol", () => {
  it("distinguishes absence and configured material and correlates each read", () => {
    const read = recoveryKeyReadRequestSchema.parse({ budgetId: id });
    const missing = recoveryKeyReadResultSchema.parse({
      state: "missing",
      budgetId: id,
    });
    const ready = recoveryKeyReadResultSchema.parse({ state: "ready", key });
    expect(matchesRecoveryKeyRead(read, missing)).toBe(true);
    expect(matchesRecoveryKeyRead(read, ready)).toBe(true);
    expect(matchesRecoveryKeyRead({ budgetId: other }, missing)).toBe(false);
    expect(matchesRecoveryKeyRead({ budgetId: other }, ready)).toBe(false);
    for (const value of [
      { budgetId: id, actorId: id },
      { budgetId: "invalid" },
    ])
      expect(recoveryKeyReadRequestSchema.safeParse(value).success).toBe(false);
    for (const value of [
      { state: "missing", budgetId: id, material },
      { state: "ready", key: { ...key, passphrase: "private" } },
      { state: "ready", key: { ...key, version: 0 } },
    ])
      expect(recoveryKeyReadResultSchema.safeParse(value).success).toBe(false);
  });
  it("permits only explicit creation of an absent key without secret inputs", () => {
    expect(request.material).toEqual(material);
    for (const patch of [
      { expectedVersion: 1 },
      { expectedVersion: null },
      { command: "recovery.replace" },
      { passphrase: "private" },
      { actorId: id },
      { force: true },
      { material: { ...material, identity: "private" } },
    ])
      expect(
        recoveryKeyEnrollmentSchema.safeParse({ ...request, ...patch }).success,
      ).toBe(false);
  });
  it("accepts only correlated committed public metadata without copying ciphertext into receipts", () => {
    expect(matchesRecoveryKeyEnrollment(request, receipt)).toBe(true);
    expect(
      matchesRecoveryKeyEnrollment(request, { ...receipt, requestId: other }),
    ).toBe(false);
    for (const patch of [
      { budgetId: other },
      { keyId: other },
      { recipient: "age1" + "p".repeat(58) },
      { identitySha256: "b".repeat(64) },
    ])
      expect(
        matchesRecoveryKeyEnrollment(request, {
          ...receipt,
          key: { ...receipt.key, ...patch },
        }),
      ).toBe(false);
    for (const patch of [
      { encryptedIdentity: material.encryptedIdentity },
      { identity: "private" },
      { passphrase: "private" },
      { version: 2 },
    ])
      expect(
        recoveryKeyEnrollmentReceiptSchema.safeParse({
          ...receipt,
          key: { ...receipt.key, ...patch },
        }).success,
      ).toBe(false);
    expect(
      recoveryKeyEnrollmentReceiptSchema.safeParse({
        ...receipt,
        scopeRevision: 0,
      }).success,
    ).toBe(false);
  });
});
