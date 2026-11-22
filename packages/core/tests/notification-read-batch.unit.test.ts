import { expect, it } from "vitest";
import { platformError } from "../src/errors.js";
import { assembleNotificationInboxPages } from "../src/notification-inbox-snapshot.js";
import {
  notificationReadBatchCommands,
  notificationReadBatchResult,
  notificationReadBatchSchema,
} from "../src/notification-read-batch.js";
import type { NotificationReadCommand } from "../src/notification-read.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-11-15T00:00:00.000Z";
const requestIds = [id(50), id(51), id(52)];
function inbox(count = 206) {
  const rows = Array.from({ length: count }, (_, index) => ({
    id: id(1000 + index),
    content: {
      kind: "system",
      parameters: { version: 1, title: "Synthetic history" },
    },
    budgetId: null,
    historicalBudgetId: id(20),
    invitationId: null,
    historicalInvitationId: null,
    readAt: index === 1 ? stamp : null,
    actionedAt: null,
    response: null,
    createdAt: stamp,
    updatedAt: stamp,
    version: 1,
  }));
  const cursor = (index: number) => ({ id: rows[index]!.id, createdAt: stamp });
  const pages = Array.from(
    { length: Math.max(1, Math.ceil(count / 100)) },
    (_, index) => ({
      actorId: id(1),
      scopeRevision: 17,
      totalCount: count,
      unreadCount: count - (count > 1 ? 1 : 0),
      after: index === 0 ? null : cursor(index * 100 - 1),
      nextAfter:
        (index + 1) * 100 < count ? cursor((index + 1) * 100 - 1) : null,
      items: rows.slice(index * 100, (index + 1) * 100),
    }),
  );
  return assembleNotificationInboxPages(pages, id(1));
}
function receipt(command: NotificationReadCommand, changed = true) {
  return {
    command: command.command,
    requestId: command.requestId,
    actorId: id(1),
    scopeRevision: 18,
    changedCount: changed ? command.targets.length : 0,
    results: command.targets.map((target) => ({
      notificationId: target.notificationId,
      version: target.expectedVersion + Number(changed),
      readAt: stamp,
      changed,
    })),
  };
}
const fulfilled = (value: unknown) => ({ status: "fulfilled", value });
const rejected = (reason: unknown) => ({ status: "rejected", reason });

it("captures only original unread IDs/versions in bounded original-order commands", () => {
  const source = inbox(),
    commands = notificationReadBatchCommands(source, requestIds);
  expect(commands.map((command) => command.targets.length)).toEqual([
    100, 100, 5,
  ]);
  expect(commands.map((command) => command.requestId)).toEqual(requestIds);
  expect(commands.flatMap((command) => command.targets)).toEqual(
    source.items
      .filter((row) => row.readAt === null)
      .map((row) => ({ notificationId: row.id, expectedVersion: row.version })),
  );
  expect(
    commands.flatMap((command) =>
      command.targets.map((target) => target.notificationId),
    ),
  ).not.toContain(id(1001));
});
it("supports empty and all-read complete histories without creating an empty write", () => {
  expect(notificationReadBatchCommands(inbox(0), [])).toEqual([]);
  const source = inbox(1);
  expect(
    notificationReadBatchCommands(
      {
        ...source,
        unreadCount: 0,
        items: source.items.map((row) => ({ ...row, readAt: stamp })),
      },
      [],
    ),
  ).toEqual([]);
});
it("bounds each atomic request without limiting total original history", () => {
  const commands = notificationReadBatchCommands(
    inbox(10201),
    Array.from({ length: 102 }, (_, n) => id(50000 + n)),
  );
  expect(commands).toHaveLength(102);
  expect(commands.every((command) => command.targets.length === 100)).toBe(
    true,
  );
});
it.each([
  null,
  [],
  [id(50)],
  [id(50), id(51), id(52), id(53)],
  [id(50), id(50), id(51)],
  [id(50), id(51), "invalid"],
])(
  "rejects invalid, duplicate or wrongly sized request-ID input %#",
  (input) => {
    expect(() => notificationReadBatchCommands(inbox(), input)).toThrow();
  },
);
it.each([
  { nextAfter: { id: id(1205), createdAt: stamp } },
  { totalCount: 207 },
  { unreadCount: 206 },
  { totalCount: -1 },
  { unreadCount: 1.5 },
  { unreadCount: Number.MAX_SAFE_INTEGER + 1 },
])("refuses partial or contradictory history %#", (patch) => {
  expect(() =>
    notificationReadBatchCommands({ ...inbox(), ...patch }, requestIds),
  ).toThrow();
});
it("rejects an invalid persisted target instead of turning arbitrary display rows into a write", () => {
  const source = structuredClone(inbox());
  source.items[0]!.id = "synthetic-display-row";
  expect(() => notificationReadBatchCommands(source, requestIds)).toThrow();
  source.items[0]!.id = id(1000);
  source.items[0]!.version = 0;
  expect(() => notificationReadBatchCommands(source, requestIds)).toThrow();
});
it("freezes detached captured targets without changing the source or supplied IDs", () => {
  const source = structuredClone(inbox()),
    ids = [...requestIds],
    before = structuredClone(source);
  const commands = notificationReadBatchCommands(source, ids);
  expect(Object.isFrozen(commands)).toBe(true);
  expect(Object.isFrozen(commands[0]!.targets)).toBe(true);
  expect(Object.isFrozen(commands[0]!.targets[0])).toBe(true);
  expect(source).toEqual(before);
  expect(ids).toEqual(requestIds);
  expect(Object.isFrozen(source.items[0])).toBe(false);
  source.items[0]!.version = 2;
  ids[0] = id(999);
  expect(commands[0]!.targets[0]!.expectedVersion).toBe(1);
  expect(commands[0]!.requestId).toBe(requestIds[0]);
});
it("rejects repeated request IDs and repeated targets across atomic commands", () => {
  const commands = notificationReadBatchCommands(inbox(), requestIds);
  expect(() =>
    notificationReadBatchSchema.parse([
      commands[0],
      { ...commands[1], requestId: commands[0]!.requestId },
    ]),
  ).toThrow();
  expect(() =>
    notificationReadBatchSchema.parse([
      commands[0],
      {
        ...commands[1],
        targets: [{ ...commands[0]!.targets[0]!, expectedVersion: 2 }],
      },
    ]),
  ).toThrow();
});
it("reports ordered committed, failed and uncertain selections with notification counts", () => {
  const commands = notificationReadBatchCommands(inbox(), requestIds);
  const result = notificationReadBatchResult(
    commands,
    [
      fulfilled(receipt(commands[0]!)),
      rejected(platformError("version_conflict", commands[1]!.requestId)),
      rejected(new Error("Synthetic private diagnostic")),
    ],
    id(1),
  );
  expect(result).toMatchObject({
    succeeded: 100,
    changed: 100,
    failed: 100,
    uncertain: 5,
  });
  expect(result.items.map((item) => item.status)).toEqual([
    "committed",
    "failed",
    "uncertain",
  ]);
  expect(result.items.map((item) => item.command)).toEqual(commands);
  expect(JSON.stringify(result)).not.toContain("private diagnostic");
});
it("counts confirmed no-ops as acknowledged selections without inventing changed rows", () => {
  const commands = notificationReadBatchCommands(inbox(1), [id(50)]);
  expect(
    notificationReadBatchResult(
      commands,
      [fulfilled(receipt(commands[0]!, false))],
      id(1),
    ),
  ).toMatchObject({ succeeded: 1, changed: 0, failed: 0, uncertain: 0 });
});
it.each(["actor", "request", "order", "version", "extra"] as const)(
  "keeps an unbound %s receipt uncertain",
  (kind) => {
    const commands = notificationReadBatchCommands(inbox(3), [id(50)]),
      raw = receipt(commands[0]!);
    if (kind === "actor") raw.actorId = id(2);
    else if (kind === "request") raw.requestId = id(99);
    else if (kind === "order") raw.results.reverse();
    else if (kind === "version") raw.results[0]!.version = 3;
    else Object.assign(raw, { token: "private" });
    expect(
      notificationReadBatchResult(commands, [fulfilled(raw)], id(1)),
    ).toMatchObject({
      succeeded: 0,
      changed: 0,
      failed: 0,
      uncertain: 2,
      items: [
        {
          status: "uncertain",
          error: { code: "transport_outcome_unknown", requestId: id(50) },
        },
      ],
    });
  },
);
it.each([
  [platformError("denied"), "failed"],
  [platformError("cancelled", id(50)), "failed"],
  [platformError("transport_outcome_unknown", id(50)), "uncertain"],
  [platformError("denied", id(99)), "uncertain"],
  [{ code: "invalid-private-code" }, "uncertain"],
] as const)("binds and sanitizes rejected outcome %#", (error, status) => {
  const commands = notificationReadBatchCommands(inbox(1), [id(50)]);
  const result = notificationReadBatchResult(
    commands,
    [rejected(error)],
    id(1),
  );
  expect(result.items[0]).toMatchObject({
    status,
    error: { requestId: id(50), parameters: {} },
  });
});
it.each([
  [],
  [fulfilled({}), fulfilled({})],
  [{ status: "fulfilled" }],
  [{ status: "rejected", reason: null, extra: true }],
  null,
])("rejects incomplete, extra or malformed settlements %#", (input) => {
  const commands = notificationReadBatchCommands(inbox(1), [id(50)]);
  expect(() => notificationReadBatchResult(commands, input, id(1))).toThrow();
});
it("requires a valid actor even for empty captured work", () => {
  expect(notificationReadBatchResult([], [], id(1))).toEqual({
    items: [],
    succeeded: 0,
    changed: 0,
    failed: 0,
    uncertain: 0,
  });
  expect(() => notificationReadBatchResult([], [], "invalid")).toThrow();
});
it("freezes every nested result without freezing or modifying caller-owned settlements", () => {
  const commands = notificationReadBatchCommands(inbox(1), [id(50)]),
    raw = receipt(commands[0]!),
    before = structuredClone(raw);
  const result = notificationReadBatchResult(commands, [fulfilled(raw)], id(1));
  function frozen(value: unknown) {
    if (value !== null && typeof value === "object") {
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) frozen(child);
    }
  }
  frozen(result);
  expect(raw).toEqual(before);
  expect(Object.isFrozen(raw.results[0])).toBe(false);
  raw.results[0]!.version = 9;
  expect(result.items[0]).toMatchObject({
    receipt: { results: [{ version: 2 }] },
  });
});
