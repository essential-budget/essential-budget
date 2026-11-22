import { expect, it } from "vitest";
import { instanceMemberResetRecordKey as key } from "../src/instance-member-reset-record-key.js";
import {
  resetOriginal as original,
  resetCommitted as committed,
  resetRefused as refused,
  resetRecoveryId as id,
} from "./instance-member-reset-recovery-fixture.js";

it("uses one stable opaque key for canonical exact records regardless of property order", () => {
  const reordered = {
    outcome: null,
    intent: Object.fromEntries(Object.entries(original.intent).toReversed()),
    scope: Object.fromEntries(Object.entries(original.scope).toReversed()),
    version: 1,
  };
  expect(key(reordered)).toBe(key(original));
  expect(key(original)).toMatch(
    new RegExp("^" + original.intent.requestId + ":[a-f0-9]{64}$"),
  );
  expect(key(original)).toBe(
    "00000000-0000-4000-8000-000000000003:baa427ddde21a819ad296ebf700f1d536e8981aa463acc54c51f0aa4ec9a7dae",
  );
  expect(key(original)).not.toContain(original.intent.tokenDigest);
});
it("gives conflicting originals, scopes and terminal observations separate storage addresses", () => {
  const records = [
    original,
    {
      ...original,
      intent: { ...original.intent, tokenDigest: "ef".repeat(32) },
    },
    { ...original, scope: { ...original.scope, userId: id(8) } },
    { ...original, outcome: committed },
    { ...original, outcome: refused },
    {
      ...original,
      outcome: { ...committed, committedAt: "2026-11-16T12:00:02.000Z" },
    },
  ];
  expect(new Set(records.map(key)).size).toBe(records.length);
});
it("validates private material and original correlation before addressing a record", () => {
  for (const value of [
    null,
    { ...original, token: "private" },
    { ...original, outcome: { ...committed, resetId: id(9) } },
  ])
    expect(() => key(value)).toThrow("invalid_input");
});
