import { describe, expect, it } from "vitest";
import {
  INSTANCE_MEMBER_RESET_LIFETIME_MS,
  INSTANCE_MEMBER_RESET_TOKEN_BYTES,
  instanceMemberResetIntent,
  instanceMemberResetIntentSchema,
  matchesInstanceMemberResetIssueReceipt,
  matchesInstanceMemberResetOutcome,
  parseInstanceMemberResetIssue,
  parseInstanceMemberResetIssueReceipt,
  parseInstanceMemberResetOutcome,
  parseInstanceMemberResetRecovery,
  parseInstanceMemberResetRedeem,
} from "../src/instance-member-reset.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const target = {
  userId: id(3),
  userVersion: 2,
  membershipVersion: 4,
  email: "member@example.test",
};
const issue = {
  command: "instance-member-reset.issue",
  requestId: id(4),
  target,
  tokenDigest: "a".repeat(64),
};
const receipt = {
  command: issue.command,
  requestId: issue.requestId,
  resetId: id(5),
  actorId: id(1),
  instanceId: id(2),
  target,
  issuedAt: "2026-11-15T23:45:00.000Z",
  expiresAt: "2026-11-16T00:15:00.000Z",
  scopeRevision: 8,
};
const redeem = {
  command: "instance-member-reset.redeem",
  requestId: id(6),
  resetId: receipt.resetId,
  token: "b".repeat(64),
  password: "  synthetic chosen password  ",
};
const recovery = {
  command: "instance-member-reset.recover",
  requestId: redeem.requestId,
  resetId: redeem.resetId,
  token: redeem.token,
};
const intent = {
  requestId: redeem.requestId,
  resetId: redeem.resetId,
  tokenDigest: "c".repeat(64),
};
const outcome = {
  command: "instance-member-reset.result",
  requestId: redeem.requestId,
  resetId: redeem.resetId,
  instanceId: receipt.instanceId,
};
const attempting = {
  ...outcome,
  state: "attempting",
  attemptedAt: "2026-11-15T23:50:00.000Z",
};
const committed = {
  ...attempting,
  state: "committed",
  committedAt: "2026-11-15T23:51:00.000Z",
};
const refused = {
  ...attempting,
  state: "refused",
  refusedAt: "2026-11-15T23:51:00.000Z",
};

describe("member reset portable boundary", () => {
  it("fixes entropy size and server lifetime without assuming schema validation proves randomness", () => {
    expect(INSTANCE_MEMBER_RESET_TOKEN_BYTES).toBe(32);
    expect(INSTANCE_MEMBER_RESET_LIFETIME_MS).toBe(1_800_000);
    expect(
      parseInstanceMemberResetRedeem({ ...redeem, token: "0".repeat(64) })
        .token,
    ).toBe("0".repeat(64));
  });

  it("detaches and freezes digest-only issuance and historical target snapshots", () => {
    const input = { ...issue, target: { ...target } };
    const parsed = parseInstanceMemberResetIssue(input);
    input.target.email = "changed@example.test";
    expect(parsed).toEqual(issue);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.target)).toBe(true);
    const response = { ...receipt, target: { ...target } };
    const parsedReceipt = parseInstanceMemberResetIssueReceipt(response);
    response.target.userVersion = 99;
    expect(parsedReceipt).toEqual(receipt);
    expect(Object.isFrozen(parsedReceipt)).toBe(true);
    expect(Object.isFrozen(parsedReceipt.target)).toBe(true);
  });

  it.each([
    null,
    [],
    {},
    { ...issue, command: "instance-invitation.issue" },
    { ...issue, requestId: "not-an-id" },
    { ...issue, tokenDigest: "A".repeat(64) },
    { ...issue, tokenDigest: "a".repeat(63) },
    { ...issue, tokenDigest: "a".repeat(65) },
    { ...issue, token: redeem.token },
    { ...issue, password: redeem.password },
    { ...issue, actorId: id(1) },
    { ...issue, instanceId: id(2) },
    { ...issue, expiresAt: receipt.expiresAt },
    { ...issue, credentialGeneration: 1 },
    { ...issue, target: { ...target, userId: "bad" } },
    { ...issue, target: { ...target, email: " Member@Example.Test " } },
    { ...issue, target: { ...target, email: "not-an-address" } },
    { ...issue, target: { ...target, userVersion: 0 } },
    { ...issue, target: { ...target, membershipVersion: -1 } },
    { ...issue, target: { ...target, userVersion: 1.5 } },
    {
      ...issue,
      target: { ...target, membershipVersion: Number.MAX_SAFE_INTEGER + 1 },
    },
    { ...issue, target: { ...target, role: "administrator" } },
    { ...issue, target: { ...target, active: true } },
  ])("rejects malformed or authority-bearing issuance %#", (input) => {
    expect(() => parseInstanceMemberResetIssue(input)).toThrowError(
      "invalid_input",
    );
  });

  it.each([
    null,
    { ...receipt, tokenDigest: issue.tokenDigest },
    { ...receipt, token: redeem.token },
    { ...receipt, actorId: target.userId },
    { ...receipt, actorId: "bad" },
    { ...receipt, scopeRevision: 0 },
    { ...receipt, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...receipt, issuedAt: "invalid" },
    { ...receipt, expiresAt: "2026-11-16T00:15:00Z" },
    { ...receipt, expiresAt: "2026-11-16T00:14:59.999Z" },
    { ...receipt, expiresAt: "2026-11-16T00:15:00.001Z" },
    { ...receipt, expiresAt: receipt.issuedAt },
    { ...receipt, expiresAt: "2026-11-15T23:44:59.999Z" },
  ])(
    "rejects private, self-target or invalid-lifetime issuance receipts %#",
    (input) => {
      expect(() => parseInstanceMemberResetIssueReceipt(input)).toThrowError(
        "invalid_input",
      );
    },
  );

  it("preserves password bytes and keeps redemption and original recovery distinct", () => {
    expect(parseInstanceMemberResetRedeem(redeem)).toEqual(redeem);
    expect(parseInstanceMemberResetRecovery(recovery)).toEqual(recovery);
    expect(Object.isFrozen(parseInstanceMemberResetRedeem(redeem))).toBe(true);
    expect(Object.isFrozen(parseInstanceMemberResetRecovery(recovery))).toBe(
      true,
    );
    expect(() => parseInstanceMemberResetRedeem(recovery)).toThrowError(
      "invalid_input",
    );
    expect(() => parseInstanceMemberResetRecovery(redeem)).toThrowError(
      "invalid_input",
    );
    expect(
      parseInstanceMemberResetRedeem({ ...redeem, password: "x".repeat(1024) })
        .password.length,
    ).toBe(1024);
  });

  it("refuses the temporary capability itself as the chosen permanent password", () => {
    expect(() =>
      parseInstanceMemberResetRedeem({ ...redeem, password: redeem.token }),
    ).toThrowError("invalid_input");
  });

  it.each([
    null,
    { ...redeem, token: "B".repeat(64) },
    { ...redeem, token: "b".repeat(63) },
    { ...redeem, token: "b".repeat(65) },
    { ...redeem, token: " " + redeem.token },
    { ...redeem, password: "" },
    { ...redeem, password: "x".repeat(1025) },
    { ...redeem, password: null },
    { ...redeem, actorId: id(1) },
    { ...redeem, targetId: id(3) },
    { ...redeem, tokenDigest: intent.tokenDigest },
    { ...redeem, app_metadata: { reset_probe: "original" } },
  ])("rejects malformed or privileged redemption input %#", (input) => {
    expect(() => parseInstanceMemberResetRedeem(input)).toThrowError(
      "invalid_input",
    );
  });

  it.each([
    null,
    { ...recovery, password: redeem.password },
    { ...recovery, token: "bad" },
    { ...recovery, tokenDigest: intent.tokenDigest },
    { ...recovery, retry: true },
  ])(
    "original recovery accepts no password, digest authority or retry instruction %#",
    (input) => {
      expect(() => parseInstanceMemberResetRecovery(input)).toThrowError(
        "invalid_input",
      );
    },
  );

  it("derives only persistable original correlation and a separately supplied digest", () => {
    const parsed = instanceMemberResetIntent(redeem, intent.tokenDigest);
    expect(parsed).toEqual(intent);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain(redeem.token);
    expect(JSON.stringify(parsed)).not.toContain(redeem.password);
    expect(
      instanceMemberResetIntentSchema.safeParse({
        ...parsed,
        password: redeem.password,
      }).success,
    ).toBe(false);
    expect(
      instanceMemberResetIntentSchema.safeParse({
        ...parsed,
        token: redeem.token,
      }).success,
    ).toBe(false);
    expect(() => instanceMemberResetIntent(redeem, "bad")).toThrowError(
      "invalid_input",
    );
    expect(() =>
      instanceMemberResetIntent(null, intent.tokenDigest),
    ).toThrowError("invalid_input");
  });

  it.each([
    { ...outcome, state: "absent" },
    attempting,
    committed,
    refused,
    { ...committed, committedAt: attempting.attemptedAt },
    { ...refused, refusedAt: attempting.attemptedAt },
  ])(
    "keeps the original outcome immutable and free of credentials %#",
    (input) => {
      const parsed = parseInstanceMemberResetOutcome(input);
      expect(parsed).toEqual(input);
      expect(Object.isFrozen(parsed)).toBe(true);
      expect(
        matchesInstanceMemberResetOutcome(intent, parsed, receipt.instanceId),
      ).toBe(true);
    },
  );

  it.each([
    null,
    { ...outcome, state: "unknown" },
    { ...outcome, state: "absent", attemptedAt: null },
    { ...attempting, committedAt: committed.committedAt },
    { ...committed, committedAt: "2026-11-15T23:49:59.999Z" },
    { ...refused, refusedAt: "2026-11-15T23:49:59.999Z" },
    { ...refused, password: redeem.password },
    { ...committed, token: redeem.token },
    { ...committed, actorId: id(1) },
    { ...committed, credentialGeneration: 4 },
    { ...committed, requestId: "bad" },
    { ...attempting, attemptedAt: "invalid" },
  ])("rejects malformed, private or contradictory outcomes %#", (input) => {
    expect(() => parseInstanceMemberResetOutcome(input)).toThrowError(
      "invalid_input",
    );
  });

  it("binds issue receipts to the exact target, versions, current actor and instance", () => {
    expect(
      matchesInstanceMemberResetIssueReceipt(issue, receipt, id(1), id(2)),
    ).toBe(true);
  });
  it.each([
    [null, receipt, id(1), id(2)],
    [issue, null, id(1), id(2)],
    [issue, receipt, "bad", id(2)],
    [issue, receipt, id(1), "bad"],
    [issue, { ...receipt, requestId: id(9) }, id(1), id(2)],
    [issue, receipt, id(9), id(2)],
    [issue, receipt, id(1), id(9)],
    ...[
      { userId: id(9) },
      { email: "other@example.test" },
      { userVersion: 3 },
      { membershipVersion: 5 },
    ].map(
      (change) =>
        [
          issue,
          { ...receipt, target: { ...target, ...change } },
          id(1),
          id(2),
        ] as const,
    ),
  ] as const)(
    "rejects a valid-shaped issue receipt for a different scope or intent %#",
    (input, output, actor, instance) => {
      expect(
        matchesInstanceMemberResetIssueReceipt(input, output, actor, instance),
      ).toBe(false);
    },
  );
  it.each([
    [null, committed, id(2)],
    [intent, null, id(2)],
    [intent, committed, "bad"],
    [intent, committed, id(9)],
    [intent, { ...committed, requestId: id(9) }, id(2)],
    [intent, { ...committed, resetId: id(9) }, id(2)],
  ])(
    "rejects an outcome for a different original or instance %#",
    (input, output, instance) => {
      expect(matchesInstanceMemberResetOutcome(input, output, instance)).toBe(
        false,
      );
    },
  );

  it.each([
    parseInstanceMemberResetIssue,
    parseInstanceMemberResetIssueReceipt,
    parseInstanceMemberResetRedeem,
    parseInstanceMemberResetRecovery,
    parseInstanceMemberResetOutcome,
  ])(
    "sanitizes malformed secret-bearing inputs without retaining diagnostics %#",
    (parse) => {
      let caught: unknown;
      try {
        parse({
          password: "private synthetic value",
          token: "another synthetic value",
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).toMatchObject({ message: "invalid_input" });
      expect(caught).not.toHaveProperty("cause");
      expect(JSON.stringify(caught)).not.toContain("synthetic");
    },
  );
});
