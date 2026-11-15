import { z } from "zod";
import {
  notificationInboxRequestSchema,
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
  type NotificationInboxPage,
} from "@essential-budget/core";
import { browserPersonalSharingFixture } from "./browser-personal-sharing-fixture.js";
import {
  notificationFixture,
  notificationStamp,
} from "./notification-inbox-fixture.js";
import { authResponse } from "./browser-auth-fixture.js";
import { sessionUser } from "./bootstrap-fixture.js";

export function browserNotificationsFixture(
  options: Parameters<typeof browserPersonalSharingFixture>[0] = {},
) {
  const f = browserPersonalSharingFixture(options);
  let page = notificationFixture(sessionUser),
    lost = false;
  const calls: unknown[] = [];
  const receipts = new Map<
    string,
    ReturnType<typeof notificationReadReceiptSchema.parse>
  >();
  f.overrides.set("fn_notifications_read", (url, init) => {
    const request = z
      .strictObject({ request: notificationInboxRequestSchema })
      .parse(JSON.parse(String(init.body))).request;
    return authResponse(url, {
      ...page,
      after: request.after,
      scopeRevision: f.server.revision,
    });
  });
  f.overrides.set("fn_notifications_mark_read", (url, init) => {
    const command = z
      .strictObject({ request: notificationReadCommandSchema })
      .parse(JSON.parse(String(init.body))).request;
    calls.push(command);
    let receipt = receipts.get(command.requestId);
    if (!receipt) {
      f.server.revision += 1;
      const targets = new Set(
        command.targets.map((target) => target.notificationId),
      );
      const items = page.items.map((row) =>
        targets.has(row.id)
          ? { ...row, version: row.version + 1, readAt: notificationStamp }
          : row,
      );
      page = {
        ...page,
        items,
        unreadCount: items.filter((row) => row.readAt === null).length,
      };
      receipt = notificationReadReceiptSchema.parse({
        command: command.command,
        requestId: command.requestId,
        actorId: sessionUser,
        scopeRevision: f.server.revision,
        changedCount: command.targets.length,
        results: command.targets.map((target) => ({
          notificationId: target.notificationId,
          version: target.expectedVersion + 1,
          readAt: notificationStamp,
          changed: true,
        })),
      });
      receipts.set(command.requestId, receipt);
    }
    if (lost) {
      lost = false;
      throw new Error("Synthetic lost notification acknowledgement");
    }
    return authResponse(url, receipt);
  });
  return {
    ...f,
    calls,
    receipts,
    getPage: () => page,
    setPage(value: NotificationInboxPage) {
      page = value;
    },
    loseReply() {
      lost = true;
    },
  };
}
