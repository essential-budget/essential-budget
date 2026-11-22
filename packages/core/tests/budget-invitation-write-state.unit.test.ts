import { describe, expect, it } from "vitest";
import {
  budgetInvitationWriteCommandSchema,
  budgetInvitationWriteReceiptSchema,
  matchesBudgetInvitationWriteReceipt,
  budgetInvitationWritesOverlap,
  optimisticBudgetInvitationWrites,
} from "../src/budget-invitation-write-state.js";
import {
  budgetInvitationIssueCommandSchema,
  budgetInvitationIssueReceiptSchema,
} from "../src/budget-invitation-issue.js";
import {
  budgetInvitationRoleCommandSchema,
  budgetInvitationRoleReceiptSchema,
} from "../src/budget-invitation-role.js";
import {
  budgetInvitationBindCommandSchema,
  budgetInvitationBindReceiptSchema,
} from "../src/budget-invitation-bind.js";
import { budgetSharingInvitationsResultSchema } from "../src/budget-sharing-invitations.js";
import { id } from "./fixtures.js";
const issue = budgetInvitationIssueCommandSchema.parse({
  command: "budget-invitation.issue",
  requestId: id(1000),
  budgetId: id(20),
  email: "recipient@example.invalid",
  role: "view",
});
const issued = budgetInvitationIssueReceiptSchema.parse({
  ...issue,
  actorId: id(1),
  invitationId: id(30),
  recipientId: id(2),
  created: true,
  invitationVersion: 1,
  createdAt: "2026-11-14T12:00:00.000Z",
  expiresAt: null,
  scopeRevision: 1,
});
const role = budgetInvitationRoleCommandSchema.parse({
  command: "budget-invitation.role.set",
  requestId: id(1002),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
  role: "edit",
});
const changed = budgetInvitationRoleReceiptSchema.parse({
  command: role.command,
  requestId: role.requestId,
  budgetId: role.budgetId,
  invitationId: role.invitationId,
  role: role.role,
  actorId: id(1),
  invitationVersion: 2,
  changedAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 2,
});
const bind = budgetInvitationBindCommandSchema.parse({
  command: "budget-invitation.bind",
  requestId: id(1004),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
});
const bound = budgetInvitationBindReceiptSchema.parse({
  command: bind.command,
  requestId: bind.requestId,
  budgetId: bind.budgetId,
  invitationId: bind.invitationId,
  actorId: id(1),
  recipientId: id(2),
  invitationVersion: 2,
  boundAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 2,
});
function sharingInvitationsFixture() {
  return budgetSharingInvitationsResultSchema.parse({
    budgetId: id(20),
    actorId: id(1),
    budgetVersion: 1,
    permission: "owner",
    scopeRevision: 0,
    shareDetailsVisibleToAll: false,
    invitations: [
      {
        id: id(30),
        recipientId: id(2),
        recipientEmail: issue.email,
        inviterId: id(1),
        inviterEmail: null,
        role: "view",
        createdAt: issued.createdAt,
        expiresAt: null,
        version: 1,
      },
    ],
  });
}

describe("strict invitation write unions", () => {
  it("normalizes issuance while retaining each command and receipt discriminator", () => {
    expect(
      budgetInvitationWriteCommandSchema.parse({
        ...issue,
        email: " RECIPIENT@EXAMPLE.INVALID ",
      }),
    ).toEqual(issue);
    expect(budgetInvitationWriteCommandSchema.parse(role)).toEqual(role);
    expect(budgetInvitationWriteReceiptSchema.parse(issued)).toEqual(issued);
    expect(budgetInvitationWriteReceiptSchema.parse(changed)).toEqual(changed);
    for (const value of [
      { ...issue, actorId: id(2) },
      { ...role, email: issue.email },
      null,
    ])
      expect(() => budgetInvitationWriteCommandSchema.parse(value)).toThrow();
    for (const value of [
      { ...issued, blocked: false },
      { ...changed, token: "private" },
      null,
    ])
      expect(() => budgetInvitationWriteReceiptSchema.parse(value)).toThrow();
  });
  it.each([
    [issue, issued],
    [role, changed],
    [bind, bound],
  ])(
    "confirms only the correct command, receipt and actor",
    (command, receipt) => {
      expect(matchesBudgetInvitationWriteReceipt(command, receipt, id(1))).toBe(
        true,
      );
      expect(
        matchesBudgetInvitationWriteReceipt(
          command,
          { ...receipt, requestId: id(999) },
          id(1),
        ),
      ).toBe(false);
      expect(matchesBudgetInvitationWriteReceipt(command, receipt, id(2))).toBe(
        false,
      );
      expect(matchesBudgetInvitationWriteReceipt(command, null, id(1))).toBe(
        false,
      );
    },
  );
  it("refuses invalid commands and crossed receipt kinds", () => {
    expect(matchesBudgetInvitationWriteReceipt(null, issued, id(1))).toBe(
      false,
    );
    expect(matchesBudgetInvitationWriteReceipt(issue, changed, id(1))).toBe(
      false,
    );
    expect(matchesBudgetInvitationWriteReceipt(role, issued, id(1))).toBe(
      false,
    );
  });
});

describe("unresolved invitation target overlap", () => {
  it("compares normalized issuance email and existing role identity within a budget", () => {
    const current = sharingInvitationsFixture();
    expect(
      budgetInvitationWritesOverlap(
        issue,
        { ...issue, email: " RECIPIENT@EXAMPLE.INVALID ", requestId: id(999) },
        current,
      ),
    ).toBe(true);
    expect(
      budgetInvitationWritesOverlap(
        issue,
        { ...issue, email: "different@example.invalid" },
        current,
      ),
    ).toBe(false);
    expect(
      budgetInvitationWritesOverlap(
        role,
        { ...role, expectedVersion: 2 },
        current,
      ),
    ).toBe(true);
    expect(
      budgetInvitationWritesOverlap(
        role,
        { ...role, invitationId: id(31) },
        current,
      ),
    ).toBe(false);
    expect(
      budgetInvitationWritesOverlap(
        issue,
        { ...issue, budgetId: id(21) },
        current,
      ),
    ).toBe(false);
    expect(
      budgetInvitationWritesOverlap(
        { ...role, budgetId: id(21) },
        { ...role, budgetId: id(21) },
        current,
      ),
    ).toBe(false);
  });
  it.each([false, true])(
    "maps mixed command targets symmetrically (reversed=%s)",
    (reverse) => {
      const check = (current: unknown, other = role) =>
        reverse
          ? budgetInvitationWritesOverlap(other, issue, current)
          : budgetInvitationWritesOverlap(issue, other, current);
      const current = sharingInvitationsFixture();
      expect(check(current)).toBe(true);
      expect(
        check({
          ...current,
          invitations: [
            {
              ...current.invitations[0]!,
              recipientEmail: "RECIPIENT@EXAMPLE.INVALID",
            },
          ],
        }),
      ).toBe(true);
      expect(check(current, { ...role, invitationId: id(31) })).toBe(false);
      expect(
        check({
          ...current,
          invitations: [{ ...current.invitations[0]!, recipientEmail: null }],
        }),
      ).toBe(false);
      expect(
        check({
          ...current,
          invitations: [
            {
              ...current.invitations[0]!,
              recipientEmail: "other@example.invalid",
            },
          ],
        }),
      ).toBe(false);
      expect(check({ ...current, invitations: [] })).toBe(false);
    },
  );
  it("validates both commands and the current sharing snapshot", () => {
    expect(() =>
      budgetInvitationWritesOverlap(null, role, sharingInvitationsFixture()),
    ).toThrow();
    expect(() =>
      budgetInvitationWritesOverlap(issue, null, sharingInvitationsFixture()),
    ).toThrow();
    expect(() => budgetInvitationWritesOverlap(issue, role, null)).toThrow();
  });
});

describe("exact pending-role optimism", () => {
  it("changes only the matched role while preserving immutable identity/version/metadata", () => {
    const current = sharingInvitationsFixture();
    current.invitations.push({
      ...current.invitations[0]!,
      id: id(31),
      role: "owner",
    });
    const rows = optimisticBudgetInvitationWrites(current, [issue, role]);
    expect(rows).toEqual([
      { ...current.invitations[0]!, role: "edit" },
      current.invitations[1],
    ]);
    expect(rows[0]).not.toBe(current.invitations[0]);
    expect(current.invitations[0]!.role).toBe("view");
    expect(Object.isFrozen(rows)).toBe(true);
    expect(rows.every(Object.isFrozen)).toBe(true);
    expect(Object.isFrozen(current.invitations)).toBe(false);
  });
  it.each([
    { ...role, budgetId: id(21) },
    { ...role, invitationId: id(31) },
    { ...role, expectedVersion: 2 },
    issue,
    bind,
  ])("does not invent or alter a row for unmatched intent", (command) => {
    const current = sharingInvitationsFixture();
    expect(optimisticBudgetInvitationWrites(current, [command])).toEqual(
      current.invitations,
    );
  });
  it("keeps visible nonowner sharing truthful and empty/no-command reads detached", () => {
    const current = sharingInvitationsFixture();
    expect(
      optimisticBudgetInvitationWrites(
        { ...current, permission: "view", shareDetailsVisibleToAll: true },
        [role],
      ),
    ).toEqual(current.invitations);
    expect(
      optimisticBudgetInvitationWrites({ ...current, invitations: [] }, [
        issue,
        role,
      ]),
    ).toEqual([]);
    const rows = optimisticBudgetInvitationWrites(current, []);
    expect(rows).toEqual(current.invitations);
    expect(rows[0]).not.toBe(current.invitations[0]);
  });
  it("validates sharing and commands before presentation", () => {
    expect(() => optimisticBudgetInvitationWrites(null, [])).toThrow();
    expect(() =>
      optimisticBudgetInvitationWrites(sharingInvitationsFixture(), [
        { ...role, expectedVersion: 0 },
      ]),
    ).toThrow();
  });
});

it("validates minimal binding intent without allowing a chosen identity or private receipt fields", () => {
  expect(budgetInvitationWriteCommandSchema.parse(bind)).toEqual(bind);
  expect(budgetInvitationWriteReceiptSchema.parse(bound)).toEqual(bound);
  expect(
    budgetInvitationWriteCommandSchema.safeParse({
      ...bind,
      recipientId: id(2),
    }).success,
  ).toBe(false);
  expect(
    budgetInvitationWriteReceiptSchema.safeParse({ ...bound, blocked: false })
      .success,
  ).toBe(false);
  expect(matchesBudgetInvitationWriteReceipt(bind, changed, id(1))).toBe(false);
  expect(matchesBudgetInvitationWriteReceipt(role, bound, id(1))).toBe(false);
});
it.each([issue, role, bind])(
  "overlaps binding symmetrically with the same unresolved target %#",
  (other) => {
    const current = sharingInvitationsFixture();
    for (const [left, right] of [
      [bind, other],
      [other, bind],
    ]) {
      expect(budgetInvitationWritesOverlap(left, right, current)).toBe(true);
      expect(
        budgetInvitationWritesOverlap(
          left,
          { ...right, budgetId: id(21) },
          current,
        ),
      ).toBe(false);
    }
    expect(
      budgetInvitationWritesOverlap(
        bind,
        { ...bind, invitationId: id(31) },
        current,
      ),
    ).toBe(false);
  },
);
it("never invents recipient identity while binding is pending", () => {
  const current = sharingInvitationsFixture();
  current.invitations[0]!.recipientId = null;
  const rows = optimisticBudgetInvitationWrites(current, [bind]);
  expect(rows).toEqual(current.invitations);
  expect(rows[0]!.recipientId).toBeNull();
  expect(rows[0]).not.toBe(current.invitations[0]);
  expect(Object.isFrozen(rows[0])).toBe(true);
});
