import { z } from "zod";
import { countSchema, uuidSchema } from "./primitives.js";
import { platformError, platformErrorSchema } from "./errors.js";
import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import type { NotificationInboxSnapshot } from "./notification-inbox-snapshot.js";
import {
  NOTIFICATION_READ_BATCH_LIMIT,
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
  matchesNotificationReadReceipt,
} from "./notification-read.js";

/** One captured selection cannot repeat a request or target across atomic batches. */
export const notificationReadBatchSchema = z
  .array(notificationReadCommandSchema)
  .refine(
    (commands) =>
      new Set(commands.map((command) => command.requestId)).size ===
      commands.length,
  )
  .refine((commands) => {
    const ids = commands.flatMap((command) =>
      command.targets.map((target) => target.notificationId),
    );
    return new Set(ids).size === ids.length;
  });
export type NotificationReadBatch = z.infer<typeof notificationReadBatchSchema>;
const requestIdsSchema = z
  .array(uuidSchema)
  .refine((ids) => new Set(ids).size === ids.length);

/** Mark-all captures complete observed persisted history; UI-only update notices never enter it. */
export function notificationReadBatchCommands(
  inbox: NotificationInboxSnapshot,
  requestIdsInput: unknown,
) {
  const ids = requestIdsSchema.parse(requestIdsInput);
  const total = countSchema.parse(inbox.totalCount),
    unread = countSchema.parse(inbox.unreadCount);
  const targets = inbox.items
    .filter((row) => row.readAt === null)
    .map((row) => ({ notificationId: row.id, expectedVersion: row.version }));
  if (
    inbox.nextAfter !== null ||
    inbox.items.length !== total ||
    targets.length !== unread ||
    ids.length !== Math.ceil(targets.length / NOTIFICATION_READ_BATCH_LIMIT)
  )
    throw platformError("invalid_input");
  return parseFrozenOccurrenceValue(
    notificationReadBatchSchema,
    ids.map((requestId, index) => ({
      command: "notification.mark-read",
      requestId,
      targets: targets.slice(
        index * NOTIFICATION_READ_BATCH_LIMIT,
        (index + 1) * NOTIFICATION_READ_BATCH_LIMIT,
      ),
    })),
  );
}

const outcomeSchema = z.discriminatedUnion("status", [
  z.strictObject({
    command: notificationReadCommandSchema,
    status: z.literal("committed"),
    receipt: notificationReadReceiptSchema,
  }),
  z.strictObject({
    command: notificationReadCommandSchema,
    status: z.literal("failed"),
    error: platformErrorSchema,
  }),
  z.strictObject({
    command: notificationReadCommandSchema,
    status: z.literal("uncertain"),
    error: platformErrorSchema,
  }),
]);
const resultSchema = z.strictObject({
  items: z.array(outcomeSchema),
  succeeded: countSchema,
  changed: countSchema,
  failed: countSchema,
  uncertain: countSchema,
});
export type NotificationReadBatchResult = z.infer<typeof resultSchema>;
const settlementsSchema = z.array(
  z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("fulfilled"), value: z.unknown() }),
    z.strictObject({ status: z.literal("rejected"), reason: z.unknown() }),
  ]),
);

/** Counts describe selected notifications; every batch outcome retains original order and intent. */
export function notificationReadBatchResult(
  commandsInput: unknown,
  settlementsInput: unknown,
  actorInput: unknown,
): Readonly<NotificationReadBatchResult> {
  const commands = notificationReadBatchSchema.parse(commandsInput),
    settlements = settlementsSchema.parse(settlementsInput),
    actor = uuidSchema.parse(actorInput);
  if (commands.length !== settlements.length)
    throw platformError("invalid_input");
  let succeeded = 0,
    changed = 0,
    failed = 0,
    uncertain = 0;
  const items = commands.map((command, index) => {
    const settlement = settlements[index]!;
    if (
      settlement.status === "fulfilled" &&
      matchesNotificationReadReceipt(command, settlement.value, actor)
    ) {
      const receipt = notificationReadReceiptSchema.parse(settlement.value);
      succeeded += command.targets.length;
      changed += receipt.changedCount;
      return { command, status: "committed" as const, receipt };
    }
    const parsed = platformErrorSchema.safeParse(
      settlement.status === "rejected" ? settlement.reason : null,
    );
    const bound =
      parsed.success &&
      (parsed.data.requestId === undefined ||
        parsed.data.requestId === command.requestId);
    const error = platformError(
      bound ? parsed.data.code : "transport_outcome_unknown",
      command.requestId,
    );
    if (error.code === "transport_outcome_unknown") {
      uncertain += command.targets.length;
      return { command, status: "uncertain" as const, error };
    }
    failed += command.targets.length;
    return { command, status: "failed" as const, error };
  });
  return parseFrozenOccurrenceValue(resultSchema, {
    items,
    succeeded,
    changed,
    failed,
    uncertain,
  });
}
