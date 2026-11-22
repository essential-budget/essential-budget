import { describe, expect, it } from "vitest";
import {
  parseInstanceMemberResetRecord as parse,
  mergeInstanceMemberResetRecords as merge,
  instanceMemberResetRecoveryRequest as recover,
} from "../src/instance-member-reset-recovery.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = {
  projectReference: "a".repeat(20),
  connectionId: id(1),
  userId: null,
};
const intent = {
  resetId: id(2),
  requestId: id(3),
  tokenDigest: "cd".repeat(32),
};
const absent = {
  command: "instance-member-reset.result",
  resetId: id(2),
  requestId: id(3),
  instanceId: id(4),
  state: "absent",
};
const attempting = {
  ...absent,
  state: "attempting",
  attemptedAt: "2026-11-16T12:00:00.000Z",
};
const committed = {
  ...attempting,
  state: "committed",
  committedAt: "2026-11-16T12:00:01.000Z",
};
const refused = {
  ...attempting,
  state: "refused",
  refusedAt: "2026-11-16T12:00:01.000Z",
};
const original = { version: 1, scope, intent, outcome: null };
const observed = (outcome: unknown) => ({ ...original, outcome });

describe("durable redemption originals and historical outcomes", () => {
  it("captures deeply immutable exact scope, intent and outcomes without credential material", () => {
    for (const userId of [null, id(5)]) {
      const raw = {
        ...original,
        scope: { ...scope, userId },
        intent: { ...intent },
        outcome: { ...committed },
      };
      const record = parse(raw);
      raw.scope.connectionId = id(9);
      raw.intent.tokenDigest = "ef".repeat(32);
      raw.outcome.instanceId = id(9);
      expect(record).toEqual({
        ...original,
        scope: { ...scope, userId },
        outcome: committed,
      });
      for (const value of [record, record.scope, record.intent, record.outcome])
        expect(Object.isFrozen(value)).toBe(true);
    }
    expect(parse(original).outcome).toBeNull();
  });
  it.each([
    null,
    {},
    { ...original, version: 2 },
    { ...original, outcome: undefined },
    { ...original, scope: { ...scope, userId: undefined } },
    { ...original, scope: { ...scope, projectReference: "bad" } },
    { ...original, scope: { ...scope, connectionId: "bad" } },
    { ...original, scope: { ...scope, userId: "bad" } },
    { ...original, scope: { ...scope, sessionId: id(5) } },
    { ...original, password: "private" },
    { ...original, token: "ab".repeat(32) },
    { ...original, intent: { ...intent, password: "private" } },
    { ...original, intent: { ...intent, token: "ab".repeat(32) } },
    { ...original, intent: { ...intent, tokenDigest: "bad" } },
    observed({ ...committed, resetId: id(9) }),
    observed({ ...committed, requestId: id(9) }),
    observed({ ...committed, token: "private" }),
    observed({ ...committed, tokenDigest: intent.tokenDigest }),
    observed({ ...committed, attemptedAt: "private" }),
    observed({ ...committed, committedAt: "2026-11-16T11:59:00.000Z" }),
  ])("rejects malformed, mismatched or private durable data %#", (input) => {
    expect(() => parse(input)).toThrow("invalid_input");
  });
  it("merges compatible observations independently of enumeration order", () => {
    for (const terminal of [committed, refused]) {
      const records = [
        original,
        observed(absent),
        observed(attempting),
        observed(terminal),
      ];
      for (const order of [
        [0, 1, 2, 3],
        [3, 2, 1, 0],
        [2, 0, 3, 1],
        [1, 3, 0, 2],
        [3, 3, 2, 0],
      ]) {
        const sequence: unknown[] = order.map((index) => records[index]!);
        const result = sequence.reduce(merge);
        expect(result).toEqual(observed(terminal));
      }
      expect(merge(observed(terminal), observed(terminal))).toEqual(
        observed(terminal),
      );
    }
    expect(merge(original, original)).toEqual(original);
    expect(merge(observed(absent), observed(absent))).toEqual(observed(absent));
    expect(merge(observed(attempting), observed(attempting))).toEqual(
      observed(attempting),
    );
  });
  it("keeps exact project, connection, account and original identity", () => {
    for (const changed of [
      { ...original, scope: { ...scope, projectReference: "b".repeat(20) } },
      { ...original, scope: { ...scope, connectionId: id(9) } },
      { ...original, scope: { ...scope, userId: id(9) } },
      { ...original, intent: { ...intent, resetId: id(9) } },
      { ...original, intent: { ...intent, requestId: id(9) } },
      { ...original, intent: { ...intent, tokenDigest: "ef".repeat(32) } },
    ]) {
      expect(() => merge(original, changed)).toThrow(
        "duplicate_request_mismatch",
      );
      expect(() => merge(changed, original)).toThrow(
        "duplicate_request_mismatch",
      );
    }
  });
  it("refuses changed instances, attempt clocks and contradictory terminal facts", () => {
    const pairs = [
      [absent, { ...absent, instanceId: id(9) }],
      [attempting, { ...attempting, attemptedAt: "2026-11-16T12:00:00.001Z" }],
      [committed, { ...committed, attemptedAt: "2026-11-16T12:00:00.001Z" }],
      [committed, { ...committed, committedAt: "2026-11-16T12:00:02.000Z" }],
      [refused, { ...refused, refusedAt: "2026-11-16T12:00:02.000Z" }],
      [committed, refused],
    ];
    for (const [first, second] of pairs) {
      expect(() => merge(observed(first), observed(second))).toThrow(
        "invalid_input",
      );
      expect(() => merge(observed(second), observed(first))).toThrow(
        "invalid_input",
      );
    }
  });
  it("re-entry reconstructs only the original read and requires its computed digest", () => {
    const token = "ab".repeat(32);
    for (const record of [
      original,
      observed(absent),
      observed(attempting),
      observed(committed),
      observed(refused),
    ]) {
      const request = recover(record, token, intent.tokenDigest);
      expect(request).toEqual({
        command: "instance-member-reset.recover",
        resetId: id(2),
        requestId: id(3),
        token,
      });
      expect(Object.isFrozen(request)).toBe(true);
    }
    for (const token of [
      null,
      "private",
      { token: "ab".repeat(32), password: "private" },
    ])
      expect(() => recover(original, token, intent.tokenDigest)).toThrow(
        "invalid_input",
      );
    for (const digest of [null, {}, "ef".repeat(32)])
      expect(() => recover(original, token, digest)).toThrow("invalid_input");
    expect(() => recover(null, token, intent.tokenDigest)).toThrow(
      "invalid_input",
    );
  });
});
