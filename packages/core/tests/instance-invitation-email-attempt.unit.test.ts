import { describe, expect, it } from "vitest";
import {
  INSTANCE_INVITATION_EMAIL_ATTEMPT_MS,
  instanceInvitationEmailAttemptSchema,
  instanceInvitationEmailFinish,
  instanceInvitationEmailFinishSchema,
  instanceInvitationEmailReserve,
  instanceInvitationEmailReserveSchema,
  matchesInstanceInvitationEmailAttempt,
} from "../src/instance-invitation-email-attempt.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const intent = {
  command: "instance-invitation.email",
  requestId: id(1),
  invitationId: id(2),
  expectedVersion: 1,
  recipient: "member@example.invalid",
  language: "en",
  tokenDigest: "ab".repeat(32),
};
const identity = {
  actorId: id(3),
  instanceId: id(4),
  sessionId: id(103),
  email: "admin@example.invalid",
};
const command = {
  command: "instance-invitation.email-reserve",
  intent,
  actorId: id(3),
  instanceId: id(4),
  sessionId: id(103),
};
const receipt = {
  command: intent.command,
  requestId: id(1),
  invitationId: id(2),
  expectedVersion: 1,
  recipient: intent.recipient,
  language: "en",
  actorId: id(3),
  instanceId: id(4),
  state: "attempting",
  attemptedAt: "2026-11-15T12:00:00.000Z",
  completedAt: null,
};
const invitation = {
  id: id(2),
  createdBy: id(3),
  version: 1,
  createdAt: "2026-11-15T11:00:00.000Z",
  expiresAt: "2026-11-22T11:00:00.000Z",
  acceptedAt: null,
  revokedAt: null,
  declinedAt: null,
};
const attempt = { dispatch: true, attemptToken: id(5), receipt, invitation };
const finish = {
  command: "instance-invitation.email-finish",
  requestId: id(1),
  actorId: id(3),
  instanceId: id(4),
  attemptToken: id(5),
  state: "accepted",
};
function invalid(fn: () => unknown) {
  expect(fn).toThrowError("invalid_input");
}
describe("service-only email reservation", () => {
  it("maps only verified identity and digest intent into detached immutable service input", () => {
    const i = { ...intent },
      a = { ...identity };
    const result = instanceInvitationEmailReserve(i, a);
    expect(result).toEqual(command);
    expect(result).not.toHaveProperty("email");
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.intent)).toBe(true);
    i.recipient = "changed@example.invalid";
    a.actorId = id(9);
    expect(result).toEqual(command);
    expect(instanceInvitationEmailReserveSchema.parse(result)).toEqual(command);
  });
  it.each([
    [null, identity],
    [intent, null],
    [{ ...intent, token: "private" }, identity],
    [intent, { ...identity, sessionId: "bad" }],
    [intent, { ...identity, role: "administrator" }],
  ])("rejects invalid intent or gateway identity %#", (i, a) =>
    invalid(() => instanceInvitationEmailReserve(i, a)),
  );
  it("allows recovery with a replacement live session without changing original intent", () => {
    expect(
      instanceInvitationEmailReserve(intent, {
        ...identity,
        sessionId: id(104),
      }),
    ).toEqual({ ...command, sessionId: id(104) });
  });
  it("bounds one permit without defining a resource quota", () =>
    expect(INSTANCE_INVITATION_EMAIL_ATTEMPT_MS).toBe(30000));
});
describe("one-shot dispatch proof", () => {
  it("accepts only the exact current pending row with a new permit", () => {
    expect(instanceInvitationEmailAttemptSchema.parse(attempt)).toEqual(
      attempt,
    );
    expect(matchesInstanceInvitationEmailAttempt(command, attempt)).toBe(true);
  });
  it.each(["attempting", "accepted", "rejected", "unknown"])(
    "recovers %s without another permit",
    (state) => {
      const replay = {
        dispatch: false,
        receipt: {
          ...receipt,
          state,
          completedAt:
            state === "attempting" ? null : "2026-11-15T12:00:01.000Z",
        },
      };
      expect(matchesInstanceInvitationEmailAttempt(command, replay)).toBe(true);
      expect(
        instanceInvitationEmailAttemptSchema.safeParse({
          ...replay,
          attemptToken: id(5),
        }).success,
      ).toBe(false);
      expect(
        instanceInvitationEmailAttemptSchema.safeParse({
          ...replay,
          invitation,
        }).success,
      ).toBe(false);
      invalid(() => instanceInvitationEmailFinish(command, replay, "accepted"));
    },
  );
  it.each([
    [null, attempt],
    [command, null],
    [{ ...command, sessionId: "bad" }, attempt],
    [command, { ...attempt, attemptToken: "bad" }],
    [
      command,
      {
        ...attempt,
        receipt: {
          ...receipt,
          state: "accepted",
          completedAt: receipt.attemptedAt,
        },
      },
    ],
    [command, { ...attempt, invitation: { ...invitation, id: id(9) } }],
    [command, { ...attempt, invitation: { ...invitation, version: 2 } }],
    [
      command,
      {
        ...attempt,
        invitation: { ...invitation, expiresAt: receipt.attemptedAt },
      },
    ],
    [
      command,
      {
        ...attempt,
        invitation: { ...invitation, revokedAt: receipt.attemptedAt },
      },
    ],
    [command, { ...attempt, receipt: { ...receipt, actorId: id(9) } }],
    [command, { ...attempt, receipt: { ...receipt, instanceId: id(9) } }],
    [command, { ...attempt, receipt: { ...receipt, requestId: id(9) } }],
    [
      command,
      {
        ...attempt,
        receipt: { ...receipt, recipient: "other@example.invalid" },
      },
    ],
  ])("rejects substituted or malformed proof %#", (input, result) => {
    expect(matchesInstanceInvitationEmailAttempt(input, result)).toBe(false);
    invalid(() => instanceInvitationEmailFinish(input, result, "accepted"));
  });
});
describe("recording the original provider outcome", () => {
  it.each(["accepted", "rejected", "unknown"])(
    "binds %s to only the exact permitted attempt",
    (state) => {
      const result = instanceInvitationEmailFinish(command, attempt, state);
      expect(result).toEqual({ ...finish, state });
      expect(instanceInvitationEmailFinishSchema.parse(result)).toEqual(result);
      expect(Object.isFrozen(result)).toBe(true);
      expect(result).not.toHaveProperty("tokenDigest");
      expect(result).not.toHaveProperty("recipient");
    },
  );
  it.each([null, "attempting", "delivered", "sent", { state: "accepted" }])(
    "rejects invented outcome %#",
    (state) =>
      invalid(() => instanceInvitationEmailFinish(command, attempt, state)),
  );
  it.each([
    { ...finish, attemptToken: "bad" },
    { ...finish, state: "attempting" },
    { ...finish, providerResponse: "private" },
    { ...finish, completedAt: receipt.attemptedAt },
  ])(
    "refuses authority or result fields outside the finish contract %#",
    (value) =>
      expect(instanceInvitationEmailFinishSchema.safeParse(value).success).toBe(
        false,
      ),
  );
});
