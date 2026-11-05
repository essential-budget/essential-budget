import { expect, it } from "vitest";
import {
  recoveryKeyRotationSchema,
  recoveryKeyRotationReceiptSchema,
  matchesRecoveryKeyRotation,
} from "../src/recovery-rotation.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id,
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(107),
  ),
  identitySha256: "a".repeat(64),
};
const request = recoveryKeyRotationSchema.parse({
  command: "recovery.rotate",
  requestId: id,
  budgetId: id,
  expectedVersion: 1,
  material,
});
const receipt = recoveryKeyRotationReceiptSchema.parse({
  command: "recovery.rotate",
  requestId: id,
  scopeRevision: 2,
  key: {
    format: material.format,
    keyId: id,
    recipient: material.recipient,
    identitySha256: material.identitySha256,
    budgetId: id,
    version: 2,
    createdAt: "2026-11-05T00:00:00.000Z",
  },
});
it("bounds an existing key version and rejects secret or force-replacement fields", () => {
  for (const expectedVersion of [1, Number.MAX_SAFE_INTEGER - 1])
    expect(
      recoveryKeyRotationSchema.parse({ ...request, expectedVersion })
        .expectedVersion,
    ).toBe(expectedVersion);
  for (const patch of [
    { expectedVersion: 0 },
    { expectedVersion: Number.MAX_SAFE_INTEGER },
    { expectedVersion: 1.5 },
    { command: "recovery.enroll" },
    { passphrase: "private" },
    { force: true },
    { actorId: id },
    { material: { ...material, identity: "private" } },
  ])
    expect(
      recoveryKeyRotationSchema.safeParse({ ...request, ...patch }).success,
    ).toBe(false);
  for (const patch of [
    { command: "recovery.enroll" },
    { key: { ...receipt.key, encryptedIdentity: material.encryptedIdentity } },
    { key: { ...receipt.key, passphrase: "private" } },
    { scopeRevision: 0 },
  ])
    expect(
      recoveryKeyRotationReceiptSchema.safeParse({ ...receipt, ...patch })
        .success,
    ).toBe(false);
});
it("requires an exact committed replacement and a single version advance", () => {
  expect(matchesRecoveryKeyRotation(request, receipt)).toBe(true);
  expect(
    matchesRecoveryKeyRotation(request, { ...receipt, requestId: other }),
  ).toBe(false);
  for (const patch of [
    { budgetId: other },
    { keyId: other },
    { recipient: "age1" + "p".repeat(58) },
    { identitySha256: "b".repeat(64) },
    { version: 1 },
    { version: 3 },
  ])
    expect(
      matchesRecoveryKeyRotation(request, {
        ...receipt,
        key: { ...receipt.key, ...patch },
      }),
    ).toBe(false);
  expect(
    matchesRecoveryKeyRotation(
      { ...request, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
      { ...receipt, key: { ...receipt.key, version: Number.MAX_SAFE_INTEGER } },
    ),
  ).toBe(true);
});
