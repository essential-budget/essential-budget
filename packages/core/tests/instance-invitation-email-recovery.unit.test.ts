import { describe, expect, it } from "vitest";
import {
  parseInstanceInvitationEmailRecord,
  mergeInstanceInvitationEmailRecords,
  instanceInvitationEmailRecordKey,
} from "../src/instance-invitation-email-recovery.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = {
  projectReference: "a".repeat(20),
  actorId: id(1),
  instanceId: id(2),
};
const intent = {
  command: "instance-invitation.email",
  requestId: id(3),
  invitationId: id(4),
  expectedVersion: 1,
  recipient: "member@example.test",
  language: "en",
  tokenDigest: "ab".repeat(32),
};
const record = { version: 1, scope, intent, receipt: null };
const receipt = {
  command: intent.command,
  requestId: intent.requestId,
  invitationId: intent.invitationId,
  expectedVersion: 1,
  recipient: intent.recipient,
  language: "en",
  actorId: scope.actorId,
  instanceId: scope.instanceId,
  state: "attempting",
  attemptedAt: "2026-11-15T12:00:00.000Z",
  completedAt: null,
};
const withState = (
  state: string,
  completedAt = "2026-11-15T12:00:30.000Z",
) => ({
  ...record,
  receipt: {
    ...receipt,
    state,
    completedAt: state === "attempting" ? null : completedAt,
  },
});
describe("original invitation email recovery records", () => {
  it("validates a detached deeply frozen intent and exact public receipt", () => {
    const input = structuredClone(withState("accepted")),
      result = parseInstanceInvitationEmailRecord(input);
    input.scope.actorId = id(9);
    input.intent.recipient = "changed@example.test";
    input.receipt.state = "rejected";
    expect(result.scope.actorId).toBe(scope.actorId);
    expect(result.intent.recipient).toBe(intent.recipient);
    expect(result.receipt?.state).toBe("accepted");
    for (const value of [result, result.scope, result.intent, result.receipt])
      expect(Object.isFrozen(value)).toBe(true);
    expect(parseInstanceInvitationEmailRecord(record).receipt).toBeNull();
  });
  it.each([
    null,
    {},
    { ...record, version: 2 },
    { ...record, scope: { ...scope, projectReference: "bad" } },
    { ...record, intent: { ...intent, token: "raw capability" } },
    { ...record, receipt: { ...receipt, actorId: id(9) } },
    { ...record, receipt: { ...receipt, instanceId: id(9) } },
    { ...record, receipt: { ...receipt, requestId: id(9) } },
    { ...record, receipt: { ...receipt, recipient: "other@example.test" } },
    { ...record, receipt: { ...receipt, state: "unknown" } },
    { ...record, receipt: { ...receipt, tokenDigest: intent.tokenDigest } },
  ])("rejects malformed, private or uncorrelated material: %#", (input) => {
    expect(() => parseInstanceInvitationEmailRecord(input)).toThrow(
      "invalid_input",
    );
  });
  it("keeps the immutable original when one copy has no observed receipt", () => {
    expect(mergeInstanceInvitationEmailRecords(record, record)).toEqual(record);
    for (const state of ["attempting", "unknown", "accepted", "rejected"]) {
      const observed = withState(state);
      expect(mergeInstanceInvitationEmailRecords(record, observed)).toEqual(
        observed,
      );
      expect(mergeInstanceInvitationEmailRecords(observed, record)).toEqual(
        observed,
      );
    }
  });
  it.each(["attempting", "unknown", "accepted", "rejected"])(
    "merges identical %s results idempotently",
    (state) => {
      const observed = withState(state);
      expect(mergeInstanceInvitationEmailRecords(observed, observed)).toEqual(
        observed,
      );
    },
  );
  it.each(["accepted", "rejected"])(
    "resolves uncertainty to %s and never downgrades it on a late read",
    (state) => {
      const known = withState(state, "2026-11-15T12:00:40.000Z");
      for (const earlier of [withState("attempting"), withState("unknown")]) {
        expect(mergeInstanceInvitationEmailRecords(earlier, known)).toEqual(
          known,
        );
        expect(mergeInstanceInvitationEmailRecords(known, earlier)).toEqual(
          known,
        );
      }
    },
  );
  it("keeps the latest unknown observation and ignores older attempting snapshots", () => {
    const earlier = withState("unknown"),
      later = withState("unknown", "2026-11-15T12:00:40.000Z"),
      attempting = withState("attempting");
    expect(mergeInstanceInvitationEmailRecords(earlier, later)).toEqual(later);
    expect(mergeInstanceInvitationEmailRecords(later, earlier)).toEqual(later);
    expect(mergeInstanceInvitationEmailRecords(attempting, earlier)).toEqual(
      earlier,
    );
    expect(mergeInstanceInvitationEmailRecords(earlier, attempting)).toEqual(
      earlier,
    );
  });
  it.each(["projectReference", "actorId", "instanceId"])(
    "does not merge another recovery scope: %s",
    (key) => {
      expect(() =>
        mergeInstanceInvitationEmailRecords(record, {
          ...record,
          scope: {
            ...scope,
            [key]: key === "projectReference" ? "b".repeat(20) : id(9),
          },
        }),
      ).toThrow("duplicate_request_mismatch");
    },
  );
  it.each([
    "requestId",
    "invitationId",
    "expectedVersion",
    "recipient",
    "language",
    "tokenDigest",
  ] as const)("does not merge changed original intent: %s", (key) => {
    const changes = {
      requestId: id(9),
      invitationId: id(9),
      expectedVersion: 2,
      recipient: "other@example.test",
      language: "es",
      tokenDigest: "cd".repeat(32),
    };
    expect(() =>
      mergeInstanceInvitationEmailRecords(record, {
        ...record,
        intent: { ...intent, [key]: changes[key] },
      }),
    ).toThrow("duplicate_request_mismatch");
  });
  it("refuses a different attempt or contradictory known result", () => {
    expect(() =>
      mergeInstanceInvitationEmailRecords(withState("attempting"), {
        ...record,
        receipt: { ...receipt, attemptedAt: "2026-11-15T12:00:01.000Z" },
      }),
    ).toThrow("invalid_input");
    expect(() =>
      mergeInstanceInvitationEmailRecords(
        withState("accepted"),
        withState("rejected"),
      ),
    ).toThrow("invalid_input");
    expect(() =>
      mergeInstanceInvitationEmailRecords(
        withState("accepted"),
        withState("accepted", "2026-11-15T12:00:31.000Z"),
      ),
    ).toThrow("invalid_input");
  });
  it("uses different append-only keys for original intent and each public observation", () => {
    expect(instanceInvitationEmailRecordKey(record)).toBe(
      `${intent.requestId}:intent`,
    );
    expect(instanceInvitationEmailRecordKey(withState("attempting"))).toBe(
      `${intent.requestId}:attempting:${receipt.attemptedAt}:pending`,
    );
    const keys = [
      record,
      withState("attempting"),
      withState("unknown"),
      withState("unknown", "2026-11-15T12:00:40.000Z"),
      withState("accepted"),
      withState("rejected"),
    ].map(instanceInvitationEmailRecordKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key).not.toContain(intent.tokenDigest);
      expect(key).not.toContain(intent.recipient);
    }
  });
});
