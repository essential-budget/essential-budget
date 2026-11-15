import { describe, expect, it } from "vitest";
import {
  budgetInvitationResponseBatchSchema,
  budgetInvitationResponseBatchResult,
} from "../src/budget-invitation-response-batch.js";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
} from "../src/budget-invitation-response.js";
import { platformError } from "../src/errors.js";
import { id } from "./fixtures.js";
const command = budgetInvitationResponseCommandSchema.parse({
  command: "budget-invitation.respond",
  requestId: id(10),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
  expectedRole: "view",
  action: "accept",
  blockInviter: false,
});
const receipt = budgetInvitationResponseReceiptSchema.parse({
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  invitationId: command.invitationId,
  actorId: id(1),
  action: "accept",
  blockInviter: false,
  role: "view",
  invitationVersion: 2,
  memberVersion: 1,
  scopeRevision: 1,
  repliedAt: "2026-11-14T12:00:00.000Z",
});
const other = budgetInvitationResponseCommandSchema.parse({
  ...command,
  requestId: id(11),
  invitationId: id(31),
});
const third = budgetInvitationResponseCommandSchema.parse({
  ...command,
  requestId: id(12),
  invitationId: id(32),
});
const fulfilled = (value: unknown) => ({ status: "fulfilled", value });
const rejected = (reason: unknown) => ({ status: "rejected", reason });

describe("exact bulk recipient consent", () => {
  it.each(["accept", "decline"])(
    "captures detached immutable %s consent",
    (action) => {
      const source = [
        { ...command, action },
        { ...other, action },
      ];
      const parsed = budgetInvitationResponseBatchSchema.parse(source);
      expect(parsed).toEqual(source);
      expect(Object.isFrozen(parsed)).toBe(true);
      expect(Object.isFrozen(parsed[0])).toBe(true);
      source[0]!.expectedRole = "owner";
      source.splice(1, 1);
      expect(parsed).toHaveLength(2);
      expect(parsed[0]!.expectedRole).toBe("view");
    },
  );
  it.each([
    [null],
    [{ ...command, action: "decline", blockInviter: true }],
    [command, { ...other, action: "decline" }],
    [command, { ...other, requestId: command.requestId }],
    [
      command,
      { ...other, invitationId: command.invitationId, budgetId: id(21) },
    ],
    [{ ...command, expectedVersion: 0 }],
    [{ ...command, notificationId: id(99) }],
    [{ ...command, expectedRole: "admin" }],
  ])("refuses invalid batch %# before effects", (...input) => {
    expect(budgetInvitationResponseBatchSchema.safeParse(input).success).toBe(
      false,
    );
  });
  it("allows an empty batch and does not impose a commercial item quota", () => {
    expect(budgetInvitationResponseBatchSchema.parse([])).toEqual([]);
    const many = Array.from({ length: 501 }, (_, index) => ({
      ...command,
      requestId: id(1000 + index),
      invitationId: id(2000 + index),
    }));
    expect(budgetInvitationResponseBatchSchema.parse(many)).toHaveLength(501);
  });
});

describe("individual bulk outcomes", () => {
  it("keeps ordered mixed committed, failed and uncertain results", () => {
    const result = budgetInvitationResponseBatchResult(
      [command, other, third],
      [
        fulfilled(receipt),
        rejected(platformError("version_conflict", id(99))),
        rejected(platformError("transport_outcome_unknown")),
      ],
      id(1),
    );
    expect(result).toEqual({
      succeeded: 1,
      failed: 1,
      uncertain: 1,
      items: [
        { command, status: "committed", receipt },
        {
          command: other,
          status: "failed",
          error: platformError("version_conflict", other.requestId),
        },
        {
          command: third,
          status: "uncertain",
          error: platformError("transport_outcome_unknown", third.requestId),
        },
      ],
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.items)).toBe(true);
    for (const item of result.items) {
      expect(Object.isFrozen(item)).toBe(true);
      expect(Object.isFrozen(item.command)).toBe(true);
      if (item.status === "committed")
        expect(Object.isFrozen(item.receipt)).toBe(true);
      else {
        expect(Object.isFrozen(item.error)).toBe(true);
        expect(Object.isFrozen(item.error.parameters)).toBe(true);
      }
    }
  });
  it("confirms plain decline without private blocking", () => {
    const decline = { ...command, action: "decline", blockInviter: false };
    const declined = {
      ...receipt,
      action: "decline",
      blockInviter: false,
      memberVersion: null,
    };
    expect(
      budgetInvitationResponseBatchResult(
        [decline],
        [fulfilled(declined)],
        id(1),
      ),
    ).toEqual({
      items: [{ command: decline, status: "committed", receipt: declined }],
      succeeded: 1,
      failed: 0,
      uncertain: 0,
    });
  });
  it.each([
    null,
    { ...receipt, actorId: id(2) },
    { ...receipt, requestId: id(99) },
    { ...receipt, role: "owner" },
    { ...receipt, invitationVersion: 3 },
    { ...receipt, action: "decline", blockInviter: true, memberVersion: null },
    { ...receipt, privateDetail: "Synthetic private detail" },
  ])("keeps an inexact acknowledgement uncertain %#", (value) => {
    const result = budgetInvitationResponseBatchResult(
      [command],
      [fulfilled(value)],
      id(1),
    );
    expect(result).toEqual({
      items: [
        {
          command,
          status: "uncertain",
          error: platformError("transport_outcome_unknown", command.requestId),
        },
      ],
      succeeded: 0,
      failed: 0,
      uncertain: 1,
    });
  });
  it.each([
    new Error("Synthetic private diagnostic"),
    { code: "denied", secret: "Synthetic private diagnostic" },
    undefined,
  ])("does not expose untrusted thrown diagnostics %#", (reason) => {
    const result = budgetInvitationResponseBatchResult(
      [command],
      [rejected(reason)],
      id(1),
    );
    expect(result.uncertain).toBe(1);
    expect(JSON.stringify(result)).not.toContain(
      "Synthetic private diagnostic",
    );
  });
  it.each(["denied", "cancelled", "unauthenticated", "retry_later"] as const)(
    "keeps a confirmed %s refusal separate",
    (code) => {
      const result = budgetInvitationResponseBatchResult(
        [command],
        [rejected(platformError(code))],
        id(1),
      );
      expect(result).toMatchObject({
        succeeded: 0,
        failed: 1,
        uncertain: 0,
        items: [
          { status: "failed", error: { code, requestId: command.requestId } },
        ],
      });
    },
  );
  it("preserves empty results", () => {
    expect(budgetInvitationResponseBatchResult([], [], id(1))).toEqual({
      items: [],
      succeeded: 0,
      failed: 0,
      uncertain: 0,
    });
  });
  it.each([
    [[], [fulfilled(receipt)], id(1)],
    [[command], [], id(1)],
    [[command], [fulfilled(receipt)], "invalid"],
    [[command], [{ status: "unknown" }], id(1)],
    [[{ ...command, blockInviter: true }], [fulfilled(receipt)], id(1)],
  ])(
    "rejects invalid shape or cardinality %#",
    (commands, settlements, actor) => {
      expect(() =>
        budgetInvitationResponseBatchResult(commands, settlements, actor),
      ).toThrow();
    },
  );
  it("detaches receipts, commands and safe errors", () => {
    const first = { ...command },
      second = { ...other },
      value = { ...receipt },
      reason = platformError("denied");
    const result = budgetInvitationResponseBatchResult(
      [first, second],
      [fulfilled(value), rejected(reason)],
      id(1),
    );
    first.expectedRole = "owner";
    second.expectedVersion = 7;
    value.scopeRevision = 9;
    reason.code = "cancelled";
    expect(result.items).toMatchObject([
      { command: { expectedRole: "view" }, receipt: { scopeRevision: 1 } },
      { command: { expectedVersion: 1 }, error: { code: "denied" } },
    ]);
  });
});
