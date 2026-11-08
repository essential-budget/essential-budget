import type {
  NotificationActorSnapshot,
  NotificationNotice,
} from "../src/notification-notice.js";
export const noticeReferenceId = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export function notificationNoticeFixtures(): NotificationNotice[] {
  const actor: NotificationActorSnapshot = {
    kind: "historical-user",
    id: noticeReferenceId(4),
    label: "Synthetic original member",
  };
  const base = { version: 1 as const, budgetName: "Synthetic budget", actor };
  const bank = {
    version: 1 as const,
    connection: {
      kind: "bank-connection" as const,
      id: noticeReferenceId(29000),
      institutionName: "Synthetic institution",
    },
  };
  return [
    { kind: "budget-invite", parameters: { ...base, permission: "edit" } },
    {
      kind: "instance-invite",
      parameters: {
        version: 1,
        instanceName: "Synthetic instance",
        actor,
        role: "member",
      },
    },
    { kind: "budget-updated", parameters: { ...base } },
    {
      kind: "access-changed",
      parameters: {
        ...base,
        previousPermission: "view",
        newPermission: "edit",
      },
    },
    { kind: "access-revoked", parameters: { ...base } },
    { kind: "budget-deleted", parameters: { ...base } },
    { kind: "user-left", parameters: { ...base } },
    { kind: "owner-demoted", parameters: { ...base, newPermission: "edit" } },
    {
      kind: "bank-reauth-required",
      parameters: { ...bank, reason: "permission-revoked" },
    },
    { kind: "bank-connection-restored", parameters: { ...bank } },
    {
      kind: "receipt-price-low",
      parameters: {
        version: 1,
        budgetName: "Synthetic budget",
        productKey: "synthetic-product",
        productName: "Synthetic product",
        amount: 123,
        currency: "USD",
        store: "Synthetic store",
      },
    },
    {
      kind: "receipt-recap-annual",
      parameters: {
        version: 1,
        budgetName: "Synthetic budget",
        year: 2026,
        receiptsScanned: 17,
      },
    },
    {
      kind: "account-removal-notice",
      parameters: { version: 1, graceDays: 30 },
    },
  ];
}
