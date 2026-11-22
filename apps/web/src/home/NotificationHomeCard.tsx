import { useSyncExternalStore } from "react";
import { notificationsOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { errorTranslationKey } from "@essential-budget/platform";
import HomeCard from "./HomeCard.js";
import {
  useNotificationCenter,
  useNotificationUpdate,
  type NotificationCenterValue,
} from "../NotificationContext.js";
import { useNotificationTitle } from "../NotificationContent.js";
function ReadyNotificationHomeCard({
  center,
}: {
  center: NotificationCenterValue;
}) {
  const state = useSyncExternalStore(
      center.owner.subscribe,
      center.owner.getSnapshot,
    ),
    update = useNotificationUpdate(),
    title = useNotificationTitle(),
    { t } = useTranslation();
  const items =
    state.status === "ready"
      ? [
          ...(update.state.update
            ? [{ id: "update", label: t("notificationUpdateTitle") }]
            : []),
          ...state.rows.slice(0, 5).map((row) => ({
            id: row.notification.id,
            label: title(row.notification.content),
            ...(row.isRead ? {} : { sublabel: t("notificationsUnread") }),
          })),
        ]
      : null;
  const count =
    state.inbox === null
      ? undefined
      : state.inbox.totalCount + (update.state.update ? 1 : 0);
  return (
    <HomeCard
      title={t("notificationsTitle")}
      icon={notificationsOutline}
      items={items}
      {...(count === undefined ? {} : { count })}
      emptyTitle={t("notificationsEmpty")}
      emptyMessage={t("notificationsEmptyHelp")}
      ariaLabel={t("notificationsTitle")}
      onHeaderClick={() => center.navigate("/notifications")}
      onItemClick={(item) => {
        center.select(item.id === "update" ? null : item.id);
        center.navigate("/notifications");
      }}
      {...(state.refreshError
        ? {
            errorTitle: t("notificationsTitle"),
            errorMessage: t(errorTranslationKey(state.refreshError), {
              ns: "errors",
            }),
            onRetry: () => void center.owner.refresh().catch(() => {}),
          }
        : {})}
    />
  );
}
export function NotificationHomeCard() {
  const center = useNotificationCenter(),
    { t } = useTranslation();
  return center ? (
    <ReadyNotificationHomeCard center={center} />
  ) : (
    <HomeCard
      title={t("notificationsTitle")}
      icon={notificationsOutline}
      items={[]}
      emptyTitle={t("notificationsTitle")}
      emptyMessage={t("notificationsUnavailable")}
      ariaLabel={t("notificationsTitle")}
      onHeaderClick={() => {}}
      onItemClick={() => {}}
      disabledMessage={t("notificationsUnavailable")}
    />
  );
}
