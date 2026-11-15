import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  type NotificationInboxItem,
  type commonEn,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";

const titles = {
  "budget-invite": "notificationBudgetInviteTitle",
  "instance-invite": "notificationInstanceInviteTitle",
  "budget-updated": "notificationBudgetUpdatedTitle",
  "access-changed": "notificationAccessChangedTitle",
  "access-revoked": "notificationAccessRevokedTitle",
  "budget-deleted": "notificationBudgetDeletedTitle",
  "user-left": "notificationUserLeftTitle",
  "owner-demoted": "notificationOwnerDemotedTitle",
  "bank-reauth-required": "notificationBankReauthTitle",
  "bank-connection-restored": "notificationBankRestoredTitle",
  "receipt-price-low": "notificationPriceLowTitle",
  "receipt-recap-annual": "notificationAnnualRecapTitle",
  "account-removal-notice": "notificationAccountRemovalTitle",
  "bill-due-digest": "notificationDigestTitle",
  system: "notificationSystemTitle",
} as const satisfies Record<
  NotificationInboxItem["content"]["kind"],
  keyof typeof commonEn
>;
const permissions = {
  view: "sharingRoleView",
  edit: "sharingRoleEdit",
  owner: "sharingRoleOwner",
} as const;

export function useNotificationTitle() {
  const { t } = useTranslation();
  return (content: NotificationInboxItem["content"]) =>
    content.kind === "system" && content.parameters.title?.trim()
      ? content.parameters.title
      : t(titles[content.kind]);
}

function NotificationDescription({
  content,
  compact,
}: {
  content: NotificationInboxItem["content"];
  compact: boolean;
}) {
  const { t } = useTranslation(),
    { preferences } = useLocaleSession();
  const [showBills, setShowBills] = useState(false);
  switch (content.kind) {
    case "budget-invite":
      return (
        <>
          <p>
            {t("notificationBudgetInviteMessage", {
              actor: content.parameters.actor.label,
              budget: content.parameters.budgetName,
            })}
          </p>
          <p>
            {t("notificationHistoricalRole", {
              role: t(permissions[content.parameters.permission]),
            })}
          </p>
        </>
      );
    case "instance-invite":
      return (
        <>
          <p>
            {t("notificationInstanceInviteMessage", {
              actor: content.parameters.actor.label,
              group: content.parameters.instanceName,
            })}
          </p>
          <p>
            {t("notificationHistoricalRole", {
              role: t(
                content.parameters.role === "administrator"
                  ? "notificationAdministrator"
                  : "notificationMember",
              ),
            })}
          </p>
        </>
      );
    case "budget-updated":
    case "access-revoked":
    case "budget-deleted":
    case "user-left": {
      const messages = {
        "budget-updated": "notificationBudgetUpdatedMessage",
        "access-revoked": "notificationAccessRevokedMessage",
        "budget-deleted": "notificationBudgetDeletedMessage",
        "user-left": "notificationUserLeftMessage",
      } as const;
      return (
        <p>
          {t(messages[content.kind], {
            actor: content.parameters.actor.label,
            budget: content.parameters.budgetName,
          })}
        </p>
      );
    }
    case "access-changed":
      return (
        <>
          <p>
            {t("notificationAccessChangedMessage", {
              actor: content.parameters.actor.label,
              budget: content.parameters.budgetName,
            })}
          </p>
          {content.parameters.previousPermission && (
            <p>
              {t("notificationPreviousRole", {
                role: t(permissions[content.parameters.previousPermission]),
              })}
            </p>
          )}
          <p>
            {t("notificationHistoricalRole", {
              role: t(permissions[content.parameters.newPermission]),
            })}
          </p>
        </>
      );
    case "owner-demoted":
      return (
        <>
          <p>
            {t("notificationOwnerDemotedMessage", {
              budget: content.parameters.budgetName,
            })}
          </p>
          {content.parameters.actor && (
            <p>
              {t("notificationChangedBy", {
                actor: content.parameters.actor.label,
              })}
            </p>
          )}
          <p>
            {t("notificationHistoricalRole", {
              role: t(permissions[content.parameters.newPermission]),
            })}
          </p>
        </>
      );
    case "bank-reauth-required": {
      const reasons = {
        "login-required": "notificationBankLogin",
        "permission-revoked": "notificationBankPermission",
        "connection-ended": "notificationBankEnded",
      } as const;
      return (
        <p>
          {t(reasons[content.parameters.reason], {
            institution: content.parameters.connection.institutionName,
          })}
        </p>
      );
    }
    case "bank-connection-restored":
      return (
        <p>
          {t("notificationBankRestoredMessage", {
            institution: content.parameters.connection.institutionName,
          })}
        </p>
      );
    case "receipt-price-low":
      return (
        <>
          <p>
            {t("notificationPriceLowMessage", {
              product: content.parameters.productName,
              amount: NumberUtils.formatCurrency(
                content.parameters.amount,
                content.parameters.currency,
                preferences.formatLocale,
              ),
            })}
          </p>
          {content.parameters.store && (
            <p>{t("notificationStore", { store: content.parameters.store })}</p>
          )}
          {content.parameters.budgetName && (
            <p>
              {t("notificationBudget", {
                budget: content.parameters.budgetName,
              })}
            </p>
          )}
        </>
      );
    case "receipt-recap-annual":
      return (
        <>
          <p>
            {t("notificationAnnualRecapMessage", {
              year: content.parameters.year,
            })}
          </p>
          {content.parameters.receiptsScanned !== undefined && (
            <p>
              {t("notificationReceiptsScanned", {
                count: content.parameters.receiptsScanned,
              })}
            </p>
          )}
          {content.parameters.budgetName && (
            <p>
              {t("notificationBudget", {
                budget: content.parameters.budgetName,
              })}
            </p>
          )}
        </>
      );
    case "account-removal-notice":
      return (
        <p>
          {t("notificationAccountRemovalMessage", {
            count: content.parameters.graceDays,
          })}
        </p>
      );
    case "system":
      return (
        <p className="notification-plain-text">
          {content.parameters.message?.trim()
            ? content.parameters.message
            : t("notificationSystemMessage")}
        </p>
      );
    case "bill-due-digest":
      return (
        <>
          <p>
            {t("notificationDigestDate", {
              date: DateUtils.formatDate(
                content.parameters.digestDate,
                preferences.formatLocale,
              ),
            })}
          </p>
          <p>
            {t("notificationDigestWindow", {
              count: content.parameters.leadDays,
            })}
          </p>
          {compact && content.parameters.bills.length > 0 && (
            <button
              type="button"
              className="notification-bill-toggle"
              aria-expanded={showBills}
              onClick={() => setShowBills((value) => !value)}
            >
              {t(showBills ? "notificationHideBills" : "notificationShowBills")}
            </button>
          )}
          {content.parameters.bills.length === 0 && (
            <p>{t("notificationNoBills")}</p>
          )}
          {(!compact || showBills) && (
            <>
              <ul className="notification-bills">
                {content.parameters.bills.map((bill, index) => (
                  <li
                    key={`${bill.budget.id}:${bill.flow.id}:${bill.dueDate}:${index}`}
                  >
                    <strong>
                      {t("notificationBillName", {
                        budget: bill.budget.name,
                        flow: bill.flow.name,
                      })}
                    </strong>
                    <span>
                      {NumberUtils.formatCurrency(
                        bill.amount,
                        bill.currency,
                        preferences.formatLocale,
                      )}
                    </span>
                    <span>
                      {t("notificationBillDue", {
                        date: DateUtils.formatDate(
                          bill.dueDate,
                          preferences.formatLocale,
                        ),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
              {content.parameters.totals.length > 0 && (
                <div className="notification-totals">
                  <h3>{t("notificationTotals")}</h3>
                  {content.parameters.totals.map((total) => (
                    <p key={total.currency}>
                      {NumberUtils.formatCurrency(
                        total.amount,
                        total.currency,
                        preferences.formatLocale,
                      )}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      );
  }
}

export function NotificationContent({
  notification,
  compact = false,
}: {
  notification: Readonly<NotificationInboxItem>;
  compact?: boolean;
}) {
  const title = useNotificationTitle(),
    { t } = useTranslation(),
    { session, preferences } = useLocaleSession();
  const responses = {
    accepted: "notificationAccepted",
    declined: "notificationDeclined",
    declined_blocked: "notificationDeclinedBlocked",
  } as const;
  return (
    <div className="notification-content">
      <h2>{title(notification.content)}</h2>
      <time dateTime={notification.createdAt}>
        {DateUtils.formatDateTime(
          notification.createdAt,
          preferences.formatLocale,
          session.timeZone,
        )}
      </time>
      <NotificationDescription
        key={notification.id}
        content={notification.content}
        compact={compact}
      />
      {(notification.content.kind === "budget-invite" ||
        notification.content.kind === "instance-invite") &&
        notification.actionedAt !== null && (
          <p className="notification-response">
            {t(
              notification.response === null
                ? "notificationResponded"
                : responses[notification.response],
            )}
          </p>
        )}
    </div>
  );
}
