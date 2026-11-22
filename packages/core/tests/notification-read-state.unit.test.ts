import { expect, it } from "vitest";
import {
  notificationReadSelectionError,
  optimisticNotificationReads,
} from "../src/notification-read-state.js";
import { assembleNotificationInboxPages } from "../src/notification-inbox-snapshot.js";
import { notificationReadCommandSchema } from "../src/notification-read.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-11-15T00:00:00.000Z";
function inbox() {
  return assembleNotificationInboxPages(
    [
      {
        actorId: id(1),
        scopeRevision: 17,
        after: null,
        nextAfter: null,
        totalCount: 3,
        unreadCount: 2,
        items: [501, 502, 503].map((n) => ({
          id: id(n),
          content: {
            kind: "system",
            parameters: { version: 1, title: "Synthetic notice" },
          },
          budgetId: null,
          historicalBudgetId: id(20),
          invitationId: null,
          historicalInvitationId: null,
          readAt: n === 502 ? stamp : null,
          actionedAt: null,
          response: null,
          createdAt: stamp,
          updatedAt: stamp,
          version: n === 502 ? 5 : 1,
        })),
      },
    ],
    id(1),
  );
}
function command() {
  return notificationReadCommandSchema.parse({
    command: "notification.mark-read",
    requestId: id(2900),
    targets: [
      { notificationId: id(501), expectedVersion: 1 },
      { notificationId: id(502), expectedVersion: 5 },
    ],
  });
}
it("admits exact observed versions including already-read targets without current budget access", () => {
  expect(notificationReadSelectionError(inbox(), command())).toBeNull();
});
it("requires current visible history for new selection", () => {
  expect(notificationReadSelectionError(null, command())).toBe("denied");
  expect(
    notificationReadSelectionError({ ...inbox(), items: [] }, command()),
  ).toBe("denied");
});
it("refuses a mixed missing target before considering a stale observed version", () => {
  const input = command();
  input.targets[0]!.expectedVersion = 2;
  input.targets[1]!.notificationId = id(599);
  expect(notificationReadSelectionError(inbox(), input)).toBe("denied");
});
it("refuses changed content versions without silently rebasing selection", () => {
  const input = command();
  input.targets[0]!.expectedVersion = 2;
  expect(notificationReadSelectionError(inbox(), input)).toBe(
    "version_conflict",
  );
});
it("presents exact optimistic acknowledgement without inventing timestamps, versions or revisions", () => {
  const source = inbox(),
    input = command(),
    before = structuredClone(source);
  const view = optimisticNotificationReads(source, [input]);
  expect(view.unreadCount).toBe(1);
  expect(
    view.rows.map((row) => [row.notification.id, row.readPending, row.isRead]),
  ).toEqual([
    [id(501), true, true],
    [id(502), true, true],
    [id(503), false, false],
  ]);
  expect(view.rows.map((row) => row.notification)).toEqual(source.items);
  expect(view.rows[0]!.notification.readAt).toBeNull();
  expect(view.rows[0]!.notification.version).toBe(1);
  expect(source).toEqual(before);
  expect(source.scopeRevision).toBe(17);
  expect(view.rows[0]!.notification).not.toBe(source.items[0]);
});
it("keeps committed read state and all unread rows without pending actions", () => {
  const view = optimisticNotificationReads(inbox(), []);
  expect(view.unreadCount).toBe(2);
  expect(view.rows.map((row) => [row.isRead, row.readPending])).toEqual([
    [false, false],
    [true, false],
    [false, false],
  ]);
});
it("does not acknowledge a later version or a different identity", () => {
  const input = command();
  input.targets[0]!.expectedVersion = 2;
  input.targets[1]!.notificationId = id(599);
  expect(optimisticNotificationReads(inbox(), [input])).toEqual(
    optimisticNotificationReads(inbox(), []),
  );
});
it("counts overlapping optimistic commands only once and preserves unseen unread totals", () => {
  const input = command(),
    source = inbox();
  const partial = {
    ...source,
    items: [source.items[0]!],
    totalCount: 10,
    unreadCount: 8,
    nextAfter: { id: id(501), createdAt: stamp },
  };
  const view = optimisticNotificationReads(partial, [
    input,
    { ...input, requestId: id(2901) },
  ]);
  expect(view.unreadCount).toBe(7);
  expect(view.rows).toHaveLength(1);
});
it("handles authorized empty history and zero unread count", () => {
  expect(
    optimisticNotificationReads(
      { ...inbox(), items: [], totalCount: 0, unreadCount: 0 },
      [],
    ),
  ).toEqual({ rows: [], unreadCount: 0 });
});
it("freezes detached presentation while preserving mutable caller-owned values", () => {
  const source = structuredClone(inbox()),
    input = command(),
    before = structuredClone(input);
  const result = optimisticNotificationReads(source, [input]);
  function frozen(value: unknown) {
    if (value !== null && typeof value === "object") {
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) frozen(child);
    }
  }
  frozen(result);
  expect(Object.isFrozen(source.items[0]!.content.parameters)).toBe(false);
  expect(input).toEqual(before);
  source.items[0]!.version = 2;
  input.targets[0]!.expectedVersion = 2;
  expect(result.rows[0]!.notification.version).toBe(1);
});
it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  "rejects invalid unread total %s before arithmetic",
  (unreadCount) => {
    expect(() =>
      optimisticNotificationReads({ ...inbox(), unreadCount }, [command()]),
    ).toThrow();
  },
);
it("rejects impossible optimistic underflow", () => {
  expect(() =>
    optimisticNotificationReads({ ...inbox(), unreadCount: 0 }, [command()]),
  ).toThrow();
});
it("rejects malformed nested notice content", () => {
  const source = structuredClone(inbox());
  Object.assign(source.items[0]!.content.parameters, { version: 2 });
  expect(() => optimisticNotificationReads(source, [])).toThrow();
});
it("validates commands without mutating input or silently discarding invalid selection", () => {
  const invalid = { ...command(), targets: [] };
  expect(() => notificationReadSelectionError(inbox(), invalid)).toThrow();
  expect(() => optimisticNotificationReads(inbox(), [invalid])).toThrow();
});
