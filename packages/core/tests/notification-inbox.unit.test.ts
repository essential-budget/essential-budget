import { describe, expect, it } from "vitest";
import {
  advanceNotificationInboxPage,
  matchesNotificationInboxPage,
  notificationContentSchema,
  notificationInboxItemSchema,
  notificationInboxPageSchema,
  notificationInboxRequestSchema,
  type NotificationInboxItem,
  type NotificationInboxPage,
} from "../src/notification-inbox.js";
import { notificationNoticeFixtures } from "./notification-notice-fixture.js";
import { notificationDigestFixture } from "./notification-digest-fixture.js";
import { id } from "./fixtures.js";

const request = { after: null, expectedScopeRevision: null };
const stamp = "2026-11-15T00:00:00.000Z";
const cursor = (n: number) => ({ id: id(n), createdAt: stamp });
function item(n = 10): NotificationInboxItem {
  return {
    id: id(n),
    content: {
      kind: "system",
      parameters: { version: 1, title: "Synthetic notice" },
    },
    budgetId: null,
    historicalBudgetId: null,
    invitationId: null,
    historicalInvitationId: null,
    readAt: null,
    actionedAt: null,
    response: null,
    createdAt: stamp,
    updatedAt: stamp,
    version: 1,
  };
}
function page(): NotificationInboxPage {
  return {
    actorId: id(1),
    scopeRevision: 7,
    after: null,
    nextAfter: null,
    totalCount: 1,
    unreadCount: 1,
    items: [item()],
  };
}

describe("personal notification history contracts", () => {
  it("accepts every retained notice kind, validated digest totals and plain system text", () => {
    for (const content of [
      ...notificationNoticeFixtures(),
      { kind: "bill-due-digest", parameters: notificationDigestFixture() },
      { kind: "system", parameters: { version: 1 } },
    ]) {
      expect(
        notificationInboxItemSchema.parse({ ...item(), content }).content,
      ).toEqual(content);
    }
    const invalid = notificationDigestFixture();
    invalid.totals[0]!.amount++;
    expect(
      notificationContentSchema.safeParse({
        kind: "bill-due-digest",
        parameters: invalid,
      }).success,
    ).toBe(false);
  });
  it.each([
    { kind: "billing", parameters: {} },
    { kind: "system", parameters: { version: 1, html: "<b>content</b>" } },
    { kind: "system", parameters: { version: 2 } },
    { kind: "bill-due-digest", parameters: { version: 1 } },
    {
      kind: "budget-invite",
      parameters: { version: 1, token: "synthetic-secret" },
    },
  ])("rejects unknown or secret-bearing content %#", (content) => {
    expect(
      notificationInboxItemSchema.safeParse({ ...item(), content }).success,
    ).toBe(false);
  });
  it("keeps historical references inert and distinguishes invitation responses from other actions", () => {
    expect(
      notificationInboxItemSchema.parse({
        ...item(),
        historicalBudgetId: id(20),
        historicalInvitationId: id(30),
        actionedAt: stamp,
      }),
    ).toMatchObject({ historicalBudgetId: id(20) });
    for (const content of notificationNoticeFixtures().slice(0, 2)) {
      for (const response of ["accepted", "declined", "declined_blocked"]) {
        expect(
          notificationInboxItemSchema.safeParse({
            ...item(),
            content,
            invitationId: id(30),
            response,
            actionedAt: stamp,
          }).success,
        ).toBe(true);
      }
      expect(
        notificationInboxItemSchema.safeParse({
          ...item(),
          content,
          response: "accepted",
        }).success,
      ).toBe(false);
    }
    expect(
      notificationInboxItemSchema.safeParse({
        ...item(),
        response: "declined",
        actionedAt: stamp,
      }).success,
    ).toBe(false);
  });
  it.each([
    { budgetId: id(20), historicalBudgetId: id(20) },
    { invitationId: id(30), historicalInvitationId: id(30) },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { readAt: "yesterday" },
    { recipientId: id(2) },
    { tokenDigest: "synthetic-secret" },
    { response: "ignored" },
  ])("rejects contradictory, malformed or expanded history %#", (patch) => {
    expect(
      notificationInboxItemSchema.safeParse({ ...item(), ...patch }).success,
    ).toBe(false);
  });
  it("requires an observed revision for continuation and forbids recipient selectors", () => {
    expect(notificationInboxRequestSchema.parse(request)).toEqual(request);
    expect(
      notificationInboxRequestSchema.safeParse({
        ...request,
        expectedScopeRevision: 0,
      }).success,
    ).toBe(true);
    expect(
      notificationInboxRequestSchema.safeParse({
        after: cursor(10),
        expectedScopeRevision: 7,
      }).success,
    ).toBe(true);
    for (const value of [
      null,
      {},
      { ...request, actorId: id(2) },
      { ...request, userId: id(2) },
      { ...request, limit: 200 },
      { ...request, after: cursor(10) },
      { ...request, expectedScopeRevision: -1 },
      { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      expect(notificationInboxRequestSchema.safeParse(value).success).toBe(
        false,
      );
    }
  });
  it("accepts empty history and bounded pages without a total notification quota", () => {
    expect(
      notificationInboxPageSchema.safeParse({
        ...page(),
        totalCount: 0,
        unreadCount: 0,
        items: [],
      }).success,
    ).toBe(true);
    const items = Array.from({ length: 100 }, (_, n) => item(100 + n));
    const value = {
      ...page(),
      totalCount: 10000,
      unreadCount: 10000,
      items,
      nextAfter: cursor(199),
    };
    expect(notificationInboxPageSchema.safeParse(value).success).toBe(true);
    expect(
      notificationInboxPageSchema.safeParse({
        ...value,
        items: [...items, item(200)],
        nextAfter: cursor(200),
      }).success,
    ).toBe(false);
    expect(
      notificationInboxPageSchema.safeParse({
        ...page(),
        items: [{ ...item(), readAt: stamp }],
        unreadCount: 0,
      }).success,
    ).toBe(true);
  });
  it("requires unique IDs, descending time and ascending ID ties after the exact cursor", () => {
    const first = { ...item(), createdAt: "2026-11-16T00:00:00.000Z" };
    const ordered = {
      ...page(),
      items: [first, item(11), item(12)],
      totalCount: 3,
      unreadCount: 3,
    };
    expect(notificationInboxPageSchema.safeParse(ordered).success).toBe(true);
    for (const items of [
      [item(11), first],
      [item(12), item(11)],
      [item(), item()],
      [first, item()],
    ]) {
      expect(
        notificationInboxPageSchema.safeParse({ ...ordered, items }).success,
      ).toBe(false);
    }
    expect(
      notificationInboxPageSchema.safeParse({ ...page(), after: cursor(9) })
        .success,
    ).toBe(true);
    expect(
      notificationInboxPageSchema.safeParse({ ...page(), after: cursor(10) })
        .success,
    ).toBe(false);
    expect(
      notificationInboxPageSchema.safeParse({ ...page(), after: cursor(11) })
        .success,
    ).toBe(false);
    expect(
      notificationInboxPageSchema.safeParse({
        ...page(),
        after: { ...cursor(9), createdAt: "2026-11-14T00:00:00.000Z" },
      }).success,
    ).toBe(false);
  });
  it.each([
    { totalCount: 0 },
    { unreadCount: 2 },
    { unreadCount: 0 },
    { items: [], totalCount: 1, unreadCount: 0, nextAfter: cursor(10) },
    { nextAfter: cursor(10) },
    { totalCount: 2, nextAfter: cursor(11) },
    {
      totalCount: 2,
      nextAfter: { ...cursor(10), createdAt: "2026-11-14T00:00:00.000Z" },
    },
    { actorId: "bad" },
    { scopeRevision: -1 },
    { totalCount: Number.MAX_SAFE_INTEGER + 1 },
  ])("rejects invalid page counts and continuation metadata %#", (patch) => {
    expect(
      notificationInboxPageSchema.safeParse({ ...page(), ...patch }).success,
    ).toBe(false);
  });
  it("binds actor, both cursor components and the expected personal revision", () => {
    expect(matchesNotificationInboxPage(request, page(), id(1))).toBe(true);
    expect(
      matchesNotificationInboxPage(
        { ...request, expectedScopeRevision: 7 },
        page(),
        id(1),
      ),
    ).toBe(true);
    expect(
      matchesNotificationInboxPage(
        { ...request, expectedScopeRevision: 6 },
        page(),
        id(1),
      ),
    ).toBe(false);
    expect(matchesNotificationInboxPage(null, page(), id(1))).toBe(false);
    expect(matchesNotificationInboxPage(request, null, id(1))).toBe(false);
    expect(matchesNotificationInboxPage(request, page(), "bad")).toBe(false);
    expect(matchesNotificationInboxPage(request, page(), id(2))).toBe(false);
    const continuation = { after: cursor(9), expectedScopeRevision: 7 };
    const reply = { ...page(), after: cursor(9) };
    expect(matchesNotificationInboxPage(continuation, reply, id(1))).toBe(true);
    expect(matchesNotificationInboxPage(request, reply, id(1))).toBe(false);
    expect(matchesNotificationInboxPage(continuation, page(), id(1))).toBe(
      false,
    );
    expect(
      matchesNotificationInboxPage(
        { ...continuation, after: cursor(8) },
        reply,
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesNotificationInboxPage(
        {
          ...continuation,
          after: { ...cursor(9), createdAt: "2026-11-14T00:00:00.000Z" },
        },
        reply,
        id(1),
      ),
    ).toBe(false);
  });
  it("advances exact progress across byte-short pages and rejects truncated or mixed traversals", () => {
    const first = {
      ...page(),
      totalCount: 3,
      unreadCount: 3,
      items: [item(10), item(11)],
      nextAfter: cursor(11),
    };
    const before = JSON.stringify({ request, first });
    const result = advanceNotificationInboxPage(request, first, id(1), {
      received: 0,
      totalCount: null,
    });
    expect(result).toEqual({
      progress: { received: 2, totalCount: 3 },
      next: { after: cursor(11), expectedScopeRevision: 7 },
    });
    const last = {
      ...first,
      items: [item(12)],
      after: cursor(11),
      nextAfter: null,
    };
    expect(
      advanceNotificationInboxPage(result.next, last, id(1), result.progress),
    ).toEqual({ progress: { received: 3, totalCount: 3 }, next: null });
    expect(JSON.stringify({ request, first })).toBe(before);
    expect(() =>
      advanceNotificationInboxPage(request, page(), id(2), {
        received: 0,
        totalCount: null,
      }),
    ).toThrow();
    expect(() =>
      advanceNotificationInboxPage(
        request,
        { ...first, nextAfter: null },
        id(1),
        { received: 0, totalCount: null },
      ),
    ).toThrow();
    expect(() =>
      advanceNotificationInboxPage(
        result.next,
        { ...last, totalCount: 4 },
        id(1),
        result.progress,
      ),
    ).toThrow();
    expect(() =>
      advanceNotificationInboxPage(result.next, last, id(1), {
        received: 0,
        totalCount: null,
      }),
    ).toThrow();
  });
});
