import { expect, it } from "vitest";
import {
  matchesNotificationReadReceipt,
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
} from "../src/notification-read.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-11-15T00:00:00.000Z";
function command() {
  return {
    command: "notification.mark-read",
    requestId: id(1),
    targets: [
      { notificationId: id(501), expectedVersion: 1 },
      { notificationId: id(502), expectedVersion: 5 },
    ],
  };
}
function receipt() {
  return {
    command: "notification.mark-read",
    requestId: id(1),
    actorId: id(2),
    scopeRevision: 18,
    changedCount: 1,
    results: [
      { notificationId: id(501), version: 2, changed: true, readAt: stamp },
      {
        notificationId: id(502),
        version: 5,
        changed: false,
        readAt: "2026-11-14T00:00:00.000Z",
      },
    ],
  };
}
it("binds changed and already-read results to the exact ordered selection", () => {
  expect(notificationReadCommandSchema.parse(command())).toEqual(command());
  expect(notificationReadReceiptSchema.parse(receipt())).toEqual(receipt());
  expect(matchesNotificationReadReceipt(command(), receipt(), id(2))).toBe(
    true,
  );
  const unchanged = {
    ...receipt(),
    changedCount: 0,
    results: receipt().results.map((row, index) => ({
      ...row,
      changed: false,
      version: command().targets[index]!.expectedVersion,
    })),
  };
  expect(matchesNotificationReadReceipt(command(), unchanged, id(2))).toBe(
    true,
  );
});
it("bounds one command at 100 targets without limiting total retained history", () => {
  const targets = Array.from({ length: 100 }, (_, n) => ({
    notificationId: id(1000 + n),
    expectedVersion: 1,
  }));
  const input = { ...command(), targets };
  const output = {
    ...receipt(),
    changedCount: 100,
    results: targets.map((row) => ({
      notificationId: row.notificationId,
      readAt: stamp,
      version: 2,
      changed: true,
    })),
  };
  expect(matchesNotificationReadReceipt(input, output, id(2))).toBe(true);
  expect(
    notificationReadCommandSchema.safeParse({
      ...input,
      targets: [...targets, { notificationId: id(2000), expectedVersion: 1 }],
    }).success,
  ).toBe(false);
  expect(
    notificationReadReceiptSchema.safeParse({
      ...output,
      changedCount: 101,
      results: [
        ...output.results,
        { ...output.results[0], notificationId: id(2000) },
      ],
    }).success,
  ).toBe(false);
});
it.each([
  null,
  [],
  {},
  { ...command(), actorId: id(2) },
  { ...command(), command: "notification.mark-all-read" },
  { ...command(), requestId: "invalid" },
  { ...command(), targets: [] },
  { ...command(), targets: [command().targets[0], command().targets[0]] },
  {
    ...command(),
    targets: [{ notificationId: id(501), expectedVersion: 1, readAt: stamp }],
  },
  ...[0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1].map((expectedVersion) => ({
    ...command(),
    targets: [{ notificationId: id(501), expectedVersion }],
  })),
])("rejects malformed or broadened command %#", (input) => {
  expect(notificationReadCommandSchema.safeParse(input).success).toBe(false);
  expect(matchesNotificationReadReceipt(input, receipt(), id(2))).toBe(false);
});
it.each([
  null,
  {},
  { ...receipt(), recipientId: id(2) },
  { ...receipt(), scopeRevision: 0 },
  { ...receipt(), scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
  { ...receipt(), changedCount: 2 },
  { ...receipt(), results: [] },
  { ...receipt(), results: [receipt().results[0], receipt().results[0]] },
  { ...receipt(), results: [{ ...receipt().results[0], version: 1 }] },
  {
    ...receipt(),
    results: [{ ...receipt().results[0], readAt: "2026-11-15" }],
  },
  { ...receipt(), results: [{ ...receipt().results[0], private: true }] },
])("rejects malformed or inconsistent receipt %#", (output) => {
  expect(notificationReadReceiptSchema.safeParse(output).success).toBe(false);
  expect(matchesNotificationReadReceipt(command(), output, id(2))).toBe(false);
});
it("rejects invalid actors, another actor or another request", () => {
  for (const actor of [null, "invalid", id(3)])
    expect(matchesNotificationReadReceipt(command(), receipt(), actor)).toBe(
      false,
    );
  expect(
    matchesNotificationReadReceipt(
      command(),
      { ...receipt(), requestId: id(3) },
      id(2),
    ),
  ).toBe(false);
});
it("rejects missing, reordered or substituted target results", () => {
  expect(
    matchesNotificationReadReceipt(
      command(),
      { ...receipt(), results: [receipt().results[0]] },
      id(2),
    ),
  ).toBe(false);
  expect(
    matchesNotificationReadReceipt(
      command(),
      { ...receipt(), results: receipt().results.reverse() },
      id(2),
    ),
  ).toBe(false);
  expect(
    matchesNotificationReadReceipt(
      command(),
      {
        ...receipt(),
        results: [
          { ...receipt().results[0], notificationId: id(503) },
          receipt().results[1],
        ],
      },
      id(2),
    ),
  ).toBe(false);
});
it("binds each changed/no-op version without permitting unsafe overflow", () => {
  for (const version of [1, 3, Number.MAX_SAFE_INTEGER]) {
    const output = receipt();
    output.results[0]!.version = version;
    expect(matchesNotificationReadReceipt(command(), output, id(2))).toBe(
      false,
    );
  }
  const output = receipt();
  output.results[1]!.version = 6;
  expect(matchesNotificationReadReceipt(command(), output, id(2))).toBe(false);
  const input = command();
  input.targets[0]!.expectedVersion = Number.MAX_SAFE_INTEGER;
  output.results[0]!.version = Number.MAX_SAFE_INTEGER;
  expect(matchesNotificationReadReceipt(input, output, id(2))).toBe(false);
});
it("parses detached values and never mutates original intent or receipts", () => {
  const input = command(),
    output = receipt();
  const before = structuredClone({ input, output });
  const parsed = notificationReadCommandSchema.parse(input);
  const confirmed = notificationReadReceiptSchema.parse(output);
  expect(matchesNotificationReadReceipt(input, output, id(2))).toBe(true);
  parsed.targets[0]!.expectedVersion = 4;
  confirmed.results[0]!.readAt = "2026-11-16T00:00:00.000Z";
  expect({ input, output }).toEqual(before);
});
