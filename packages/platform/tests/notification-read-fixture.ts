import {
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
} from "@essential-budget/core";
import { memberId as id } from "./budget-members-fixture.js";

export const notificationReadCommand = notificationReadCommandSchema.parse({
  command: "notification.mark-read",
  requestId: id(2900),
  targets: [
    { notificationId: id(501), expectedVersion: 1 },
    { notificationId: id(502), expectedVersion: 5 },
  ],
});
export const notificationReadReceipt = notificationReadReceiptSchema.parse({
  command: "notification.mark-read",
  requestId: id(2900),
  actorId: id(1),
  scopeRevision: 18,
  changedCount: 1,
  results: [
    {
      notificationId: id(501),
      version: 2,
      readAt: "2026-11-15T00:00:00.000Z",
      changed: true,
    },
    {
      notificationId: id(502),
      version: 5,
      readAt: "2026-11-14T00:00:00.000Z",
      changed: false,
    },
  ],
});
