import type { NotificationInboxItem } from "@essential-budget/platform";
export const notificationId = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export const notificationStamp = "2026-11-15T12:00:00.000Z";
export const notificationActor = {
  kind: "historical-user" as const,
  id: notificationId(4),
  label: "Synthetic sender",
};
export function notificationItem(
  content: NotificationInboxItem["content"] = {
    kind: "system",
    parameters: { version: 1, title: "Synthetic notice" },
  },
): NotificationInboxItem {
  return {
    id: notificationId(501),
    content,
    budgetId: null,
    historicalBudgetId: null,
    invitationId: null,
    historicalInvitationId: null,
    readAt: null,
    actionedAt: null,
    response: null,
    createdAt: notificationStamp,
    updatedAt: notificationStamp,
    version: 1,
  };
}
