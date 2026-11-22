import { expect, it } from "vitest";
import { instanceMemberResetIssueRecordKey as key } from "../src/instance-member-reset-issue-record-key.js";
import {
  resetIssue as intent,
  resetIssueReceipt as receipt,
} from "./instance-member-reset-fixture.js";

const scope = {
  projectReference: "a".repeat(20),
  instanceId: receipt.instanceId,
  actorId: receipt.actorId,
};
const original = { version: 1, scope, intent, receipt: null };
it("uses stable opaque content addresses for immutable exact originals", () => {
  const reordered = {
    receipt: null,
    intent: {
      ...intent,
      target: Object.fromEntries(Object.entries(intent.target).reverse()),
    },
    scope: {
      actorId: scope.actorId,
      instanceId: scope.instanceId,
      projectReference: scope.projectReference,
    },
    version: 1,
  };
  expect(key(reordered)).toBe(key(original));
  expect(key(original)).toBe(
    `${intent.requestId}:d34075d1126b8f596d27d254029a818fe01881b34c3e2f545949cfe4969eff2c`,
  );
  for (const value of [intent.tokenDigest, intent.target.email])
    expect(key(original)).not.toContain(value);
});
it("gives contradictory originals and receipts separate keys so neither can overwrite the other", () => {
  const records = [
    original,
    { ...original, intent: { ...intent, tokenDigest: "cd".repeat(32) } },
    { ...original, receipt },
    { ...original, receipt: { ...receipt, scopeRevision: 2 } },
    { ...original, scope: { ...scope, projectReference: "b".repeat(20) } },
  ];
  expect(new Set(records.map(key)).size).toBe(records.length);
});
it("validates the complete record before addressing it", () => {
  for (const input of [
    null,
    { ...original, token: "private" },
    { ...original, receipt: { ...receipt, requestId: receipt.resetId } },
  ])
    expect(() => key(input)).toThrow("invalid_input");
});
