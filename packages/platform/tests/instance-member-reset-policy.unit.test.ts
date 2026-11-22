import { describe, expect, it } from "vitest";
import {
  memberResetRequest,
  memberResetOriginal,
  memberResetOutcome,
  memberResetReservation,
  memberResetAuthUpdate,
  requireMemberResetRuntime,
} from "../src/server/instance-member-reset-policy.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const redeem = {
  command: "instance-member-reset.redeem",
  resetId: id(1),
  requestId: id(2),
  token: "ab".repeat(32),
  password: "  synthetic chosen password  ",
};
const recover = {
  command: "instance-member-reset.recover",
  resetId: id(1),
  requestId: id(2),
  token: redeem.token,
};
const original = {
  resetId: id(1),
  requestId: id(2),
  tokenDigest: "cd".repeat(32),
};
const absent = {
  command: "instance-member-reset.result",
  resetId: id(1),
  requestId: id(2),
  instanceId: id(3),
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
const reservation = {
  dispatch: true,
  protocolVersion: 1,
  targetUserId: id(4),
  attemptToken: id(5),
  outcome: attempting,
};
describe("protected reset request policy", () => {
  it("keeps redemption transient and recovery free of password or digest authority", () => {
    for (const request of [redeem, recover]) {
      expect(memberResetRequest(request)).toEqual(request);
      expect(memberResetOriginal(request, original.tokenDigest)).toEqual(
        original,
      );
    }
    for (const input of [
      null,
      [],
      {},
      { ...redeem, tokenDigest: original.tokenDigest },
      { ...recover, password: "forbidden" },
      { ...recover, command: "instance-member-reset.settle" },
      { ...redeem, password: redeem.token },
    ])
      expect(() => memberResetRequest(input)).toThrow("invalid_input");
    for (const digest of [null, undefined, "AB".repeat(32), "00", {}])
      expect(() => memberResetOriginal(redeem, digest)).toThrow(
        "invalid_input",
      );
  });
  it("allows only the exact tested Auth runtime from a successful health response", () => {
    expect(
      requireMemberResetRuntime(200, {
        version: "v2.198.0-rc.42",
        name: "synthetic service",
      }),
    ).toBeUndefined();
    for (const body of [
      null,
      {},
      { version: "v2.197.0" },
      { version: "v2.198.0" },
      { version: 123 },
    ])
      expect(() => requireMemberResetRuntime(200, body)).toThrow(
        "capability_unavailable",
      );
    expect(() =>
      requireMemberResetRuntime(503, { version: "v2.198.0-rc.42" }),
    ).toThrow("capability_unavailable");
  });
  it("correlates every original outcome and preserves the first instance binding", () => {
    for (const outcome of [absent, attempting, committed, refused]) {
      expect(memberResetOutcome(original, outcome)).toEqual(outcome);
      expect(memberResetOutcome(original, outcome, id(3))).toEqual(outcome);
    }
    for (const bad of [
      null,
      {},
      { ...committed, requestId: id(8) },
      { ...committed, resetId: id(8) },
      { ...committed, password: "private" },
    ])
      expect(() => memberResetOutcome(original, bad)).toThrow(
        "transport_outcome_unknown",
      );
    for (const instance of [id(9), null, "invalid"])
      expect(() => memberResetOutcome(original, committed, instance)).toThrow(
        "transport_outcome_unknown",
      );
    expect(() => memberResetOutcome(null, committed)).toThrow(
      "transport_outcome_unknown",
    );
  });
  it("requires one reserved permit and refuses another permit from historical outcomes", () => {
    expect(memberResetReservation(original, reservation)).toEqual(reservation);
    for (const outcome of [attempting, committed, refused]) {
      const repeat = { dispatch: false, protocolVersion: 1, outcome };
      expect(memberResetReservation(original, repeat)).toEqual(repeat);
    }
    for (const bad of [
      null,
      {},
      { ...reservation, protocolVersion: 2 },
      { ...reservation, outcome: committed },
      { ...reservation, outcome: absent },
      { ...reservation, attemptToken: "bad" },
      { ...reservation, targetUserId: null },
      { ...reservation, outcome: { ...attempting, requestId: id(9) } },
      { dispatch: false, protocolVersion: 1, outcome: absent },
      {
        dispatch: false,
        protocolVersion: 1,
        outcome: committed,
        attemptToken: id(5),
      },
    ])
      expect(() => memberResetReservation(original, bad)).toThrow(
        "transport_outcome_unknown",
      );
  });
  it("constructs only the exact transient password and reserved marker", () => {
    expect(memberResetAuthUpdate(redeem, reservation)).toEqual({
      password: redeem.password,
      app_metadata: {
        eb_instance_member_reset: {
          resetId: id(1),
          requestId: id(2),
          attemptToken: id(5),
        },
      },
    });
    for (const request of [
      null,
      recover,
      { ...redeem, resetId: id(9) },
      { ...redeem, requestId: id(9) },
    ])
      expect(() => memberResetAuthUpdate(request, reservation)).toThrow(
        "transport_outcome_unknown",
      );
    for (const value of [
      null,
      { dispatch: false, protocolVersion: 1, outcome: committed },
    ])
      expect(() => memberResetAuthUpdate(redeem, value)).toThrow(
        "transport_outcome_unknown",
      );
    expect(redeem.password).toBe("  synthetic chosen password  ");
    expect(reservation.outcome).toEqual(attempting);
  });
});
