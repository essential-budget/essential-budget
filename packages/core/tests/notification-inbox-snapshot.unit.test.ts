import { expect, it } from "vitest";
import { assembleNotificationInboxPages } from "../src/notification-inbox-snapshot.js";
import { notificationInboxPageSchema } from "../src/notification-inbox.js";
import { notificationDigestFixture } from "./notification-digest-fixture.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-11-15T00:00:00.000Z";
const cursor = (n: number) => ({ id: id(n), createdAt: stamp });
function page(n: number) {
  return notificationInboxPageSchema.parse({
    actorId: id(100),
    scopeRevision: 17,
    totalCount: 3,
    unreadCount: 3,
    after: n === 1 ? null : cursor(n - 1),
    nextAfter: n === 3 ? null : cursor(n),
    items: [
      {
        id: id(n),
        content: {
          kind: "system",
          parameters: { version: 1, title: "Synthetic history" },
        },
        budgetId: null,
        historicalBudgetId: id(200),
        invitationId: null,
        historicalInvitationId: null,
        readAt: null,
        actionedAt: null,
        response: null,
        createdAt: stamp,
        updatedAt: stamp,
        version: 1,
      },
    ],
  });
}
it("assembles partial and complete ordered histories with exact counts and continuation", () => {
  for (const count of [1, 2, 3]) {
    const pages = Array.from({ length: count }, (_, n) => page(n + 1));
    const snapshot = assembleNotificationInboxPages(pages, id(100));
    expect(snapshot).toMatchObject({
      actorId: id(100),
      scopeRevision: 17,
      totalCount: 3,
      unreadCount: 3,
    });
    expect(snapshot.items.map((item) => item.id)).toEqual(
      pages.map((item) => item.items[0]!.id),
    );
    expect(snapshot.nextAfter).toEqual(count === 3 ? null : cursor(count));
    expect(snapshot).not.toHaveProperty("after");
  }
});
it("represents an authorized empty history without inventing a continuation", () => {
  const empty = {
    ...page(1),
    items: [],
    totalCount: 0,
    unreadCount: 0,
    nextAfter: null,
  };
  expect(assembleNotificationInboxPages([empty], id(100))).toMatchObject({
    items: [],
    totalCount: 0,
    unreadCount: 0,
    nextAfter: null,
  });
});
it("freezes detached nested content and cursors without mutating caller-owned JSON", () => {
  const source = page(1);
  source.items[0]!.content = {
    kind: "bill-due-digest",
    parameters: notificationDigestFixture(),
  };
  const before = structuredClone(source);
  const snapshot = assembleNotificationInboxPages([source], id(100));
  function frozen(value: unknown) {
    if (value !== null && typeof value === "object") {
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) frozen(child);
    }
  }
  frozen(snapshot);
  expect(snapshot.items[0]).not.toBe(source.items[0]);
  expect(snapshot.items[0]!.content).not.toBe(source.items[0]!.content);
  expect(snapshot.nextAfter).not.toBe(source.nextAfter);
  expect(source).toEqual(before);
  expect(Object.isFrozen(source.items[0]!.content.parameters)).toBe(false);
  expect(() => Object.assign(snapshot.items[0]!, { readAt: stamp })).toThrow();
});
it.each([null, {}, [], [null], [page(2)]])(
  "rejects malformed or noninitial histories %#",
  (input) => {
    expect(() => assembleNotificationInboxPages(input, id(100))).toThrow();
  },
);
it.each(["invalid", id(101)])(
  "rejects an invalid or foreign actor %s",
  (actor) => {
    expect(() => assembleNotificationInboxPages([page(1)], actor)).toThrow();
  },
);
it("rejects pages after a complete history", () => {
  expect(() =>
    assembleNotificationInboxPages(
      [page(1), page(2), page(3), page(3)],
      id(100),
    ),
  ).toThrow("invalid_input");
});
it("rejects unread-count drift even when each page is valid", () => {
  expect(() =>
    assembleNotificationInboxPages(
      [page(1), { ...page(2), unreadCount: 2 }],
      id(100),
    ),
  ).toThrow("invalid_input");
});
it("rejects partial pages whose combined unread rows exceed the unchanged unread count", () => {
  const pages = [page(1), page(2)].map((value) => ({
    ...value,
    unreadCount: 1,
  }));
  expect(
    pages.every(
      (value) => notificationInboxPageSchema.safeParse(value).success,
    ),
  ).toBe(true);
  expect(() => assembleNotificationInboxPages(pages, id(100))).toThrow(
    "invalid_input",
  );
});
it("rejects a complete history whose visible unread rows do not match its count", () => {
  const pages = [page(1), page(2), page(3)];
  for (const value of pages) value.items[0]!.readAt = stamp;
  expect(
    pages.every(
      (value) => notificationInboxPageSchema.safeParse(value).success,
    ),
  ).toBe(true);
  expect(() => assembleNotificationInboxPages(pages, id(100))).toThrow(
    "invalid_input",
  );
});
it("checks partial read-row bounds and accepts exact mixed complete history", () => {
  const pages = [page(1), page(2), page(3)];
  pages[0]!.items[0]!.readAt = stamp;
  expect(() => assembleNotificationInboxPages([pages[0]], id(100))).toThrow(
    "invalid_input",
  );
  for (const value of pages) value.unreadCount = 2;
  expect(assembleNotificationInboxPages(pages, id(100))).toMatchObject({
    totalCount: 3,
    unreadCount: 2,
    nextAfter: null,
  });
});
it.each([
  { scopeRevision: 18 },
  { actorId: id(101) },
  { after: cursor(0) },
  { totalCount: 4 },
  { nextAfter: null },
])("rejects a mixed or incomplete continuation %#", (patch) => {
  expect(() =>
    assembleNotificationInboxPages(
      [page(1), { ...page(2), ...patch }],
      id(100),
    ),
  ).toThrow("invalid_input");
});
it("rejects a repeated ID across pages even at another valid ordered timestamp", () => {
  const last = page(3);
  last.items[0]!.id = id(1);
  last.items[0]!.createdAt = "2026-11-14T00:00:00.000Z";
  expect(notificationInboxPageSchema.safeParse(last).success).toBe(true);
  expect(() =>
    assembleNotificationInboxPages([page(1), page(2), last], id(100)),
  ).toThrow("invalid_input");
});
