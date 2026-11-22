import { expect, it } from "vitest";
import { instanceOwnerRecoveryRecordKey as key } from "../src/instance-owner-recovery-record-key.js";
import {
  ownerRecoveryScope as scope,
  ownerRecoveryIntent as intent,
  ownerRecoveryReceipt as receipt,
  ownerRecoveryId as id,
} from "./instance-owner-recovery-fixture.js";
const original = { version: 1, scope, intent, receipt: null };
it("addresses canonical immutable content without exposing private target material", () => {
  const reordered = {
    receipt: null,
    intent: Object.fromEntries(Object.entries(intent).toReversed()),
    scope: Object.fromEntries(Object.entries(scope).toReversed()),
    version: 1,
  };
  expect(key(reordered)).toBe(key(original));
  expect(key(original)).toMatch(
    new RegExp(`^${intent.instanceId}:${intent.requestId}:[a-f0-9]{64}$`),
  );
  for (const privateValue of [intent.target.email, intent.tokenDigest])
    expect(key(original)).not.toContain(privateValue);
});
it("retains separate addresses for competing originals and historical observations", () => {
  const records = [
    original,
    { ...original, intent: { ...intent, tokenDigest: "cd".repeat(32) } },
    { ...original, intent: { ...intent, instanceId: id(9) } },
    { ...original, receipt },
    { ...original, receipt: { ...receipt, scopeRevision: 7 } },
    { ...original, scope: { ...scope, connectionId: id(9) } },
  ];
  expect(new Set(records.map(key)).size).toBe(records.length);
});
it("validates the complete record before addressing it", () => {
  for (const input of [
    null,
    { ...original, managementToken: "private" },
    { ...original, receipt: { ...receipt, requestId: id(9) } },
  ])
    expect(() => key(input)).toThrow("invalid_input");
});
