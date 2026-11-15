import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { DateUtils } from "@essential-budget/platform";
import {
  NotificationContent,
  useNotificationTitle,
} from "./NotificationContent.js";
import { NotificationRecovery } from "./NotificationRecovery.js";
import { useNotificationActions } from "./useNotificationActions.js";
import {
  useNotificationUpdate,
  type NotificationCenterValue,
} from "./NotificationContext.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { InvitationsPanel } from "./InvitationsPage.js";
import "./Notifications.scss";

export function NotificationSurface({
  center,
  compact = false,
}: {
  center: NotificationCenterValue;
  compact?: boolean;
}) {
  const state = useSyncExternalStore(
    center.owner.subscribe,
    center.owner.getSnapshot,
  );
  const budgets = useSyncExternalStore(
    center.budgets.subscribe,
    center.budgets.getSnapshot,
  );
  const actions = useNotificationActions(center.owner),
    title = useNotificationTitle(),
    { t } = useTranslation();
  const { session, preferences } = useLocaleSession(),
    update = useNotificationUpdate();
  const shell = useRef<HTMLDivElement>(null),
    [wide, setWide] = useState(false);
  const [showInvitations, setShowInvitations] = useState(false);
  useEffect(() => {
    const node = shell.current;
    if (!node) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setWide(
          !compact &&
            node.clientWidth >=
              60 * parseFloat(getComputedStyle(node).fontSize),
        ),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [compact, preferences.fontScale]);
  const waiting =
    actions.busy ||
    state.bulk !== null ||
    state.pending.some((entry) => entry.status === "saving");
  const canWrite =
    state.status === "ready" &&
    !state.refreshing &&
    !state.refreshRequired &&
    !state.recoveryError &&
    !state.closed &&
    !waiting &&
    state.pending.length === 0;
  const selected =
    state.rows.find((row) => row.notification.id === center.selectedId) ??
    (center.selectedId === null ? state.rows[0] : undefined);
  useEffect(() => {
    if (
      center.selectedId &&
      state.status === "ready" &&
      state.inbox?.nextAfter === null &&
      !state.rows.some((row) => row.notification.id === center.selectedId)
    )
      center.select(null);
  }, [center, state.status, state.inbox, state.rows]);
  const unread =
    state.unreadCount === null
      ? null
      : state.unreadCount + (update.state.update ? 1 : 0);
  const detail = (
    row: (typeof state.rows)[number],
    invitationPanel: ReactNode,
  ) => {
    const notification = row.notification;
    const currentBudget =
      notification.budgetId !== null &&
      budgets.rows.some((budget) => budget.id === notification.budgetId);
    return (
      <>
        <NotificationContent notification={notification} compact={!wide} />
        {!row.isRead && (
          <IonButton
            disabled={!canWrite}
            onClick={() => void actions.markRead(notification.id)}
          >
            {t("notificationsMarkRead")}
          </IonButton>
        )}
        {row.readPending && (
          <p role="status">{t("notificationsReadPending")}</p>
        )}
        {currentBudget && (
          <IonButton
            fill="outline"
            onClick={() => {
              center.navigate(`/budgets/${notification.budgetId}/open`);
            }}
          >
            {t("notificationOpenBudget")}
          </IonButton>
        )}
        {(notification.budgetId !== null ||
          notification.historicalBudgetId !== null) &&
          !currentBudget && <p>{t("notificationHistoricalBudget")}</p>}
        {notification.content.kind === "budget-invite" &&
          notification.actionedAt === null && (
            <>
              <p>{t("notificationCurrentConsent")}</p>
              {center.invitations && notification.invitationId !== null ? (
                invitationPanel
              ) : (
                <p>{t("notificationInvitationUnavailable")}</p>
              )}
            </>
          )}
      </>
    );
  };
  const rows = (read: boolean, invitationPanel: ReactNode) =>
    state.rows
      .filter((row) => row.isRead === read)
      .map((row) => {
        const active = selected?.notification.id === row.notification.id;
        const expanded = !wide && center.selectedId === row.notification.id;
        return (
          <article
            className={`notification-item ${row.isRead ? "is-read" : "is-unread"}`}
            key={row.notification.id}
          >
            <button
              type="button"
              className="notification-select"
              aria-pressed={wide ? active : undefined}
              aria-expanded={!wide ? expanded : undefined}
              onClick={() => {
                center.select(expanded ? null : row.notification.id);
                if (!expanded && !row.isRead && canWrite)
                  void actions.markRead(row.notification.id);
              }}
            >
              <span className="notification-item-title">
                {title(row.notification.content)}
              </span>
              <time dateTime={row.notification.createdAt}>
                {DateUtils.formatDateTime(
                  row.notification.createdAt,
                  preferences.formatLocale,
                  session.timeZone,
                )}
              </time>
              {!row.isRead && (
                <span className="notification-unread-label">
                  {t("notificationsUnread")}
                </span>
              )}
            </button>
            {expanded && (
              <div className="notification-inline-detail">
                {detail(row, invitationPanel)}
              </div>
            )}
          </article>
        );
      });
  const renderSurface = (invitationPanel: ReactNode) => (
    <div
      ref={shell}
      className={`notifications-shell ${wide ? "is-wide" : "is-compact"}`}
    >
      <div className="notification-toolbar">
        {unread !== null && (
          <p role="status">{t("notificationsUnread", { count: unread })}</p>
        )}
        <IonButton
          disabled={!canWrite || state.inbox?.unreadCount === 0}
          onClick={() => void actions.markAll()}
        >
          {t("notificationsMarkAllRead")}
        </IonButton>
        <IonButton
          fill="clear"
          disabled={waiting || state.refreshing}
          onClick={() => void actions.refresh()}
        >
          {t("sharingRefresh")}
        </IonButton>
        {center.invitations && (
          <IonButton
            fill="clear"
            onClick={() => setShowInvitations((value) => !value)}
          >
            {t("invitationsTitle")}
          </IonButton>
        )}
      </div>
      {actions.preparing && <p role="status">{t("notificationsPreparing")}</p>}
      {(state.status === "loading" || state.status === "idle") &&
        !actions.preparing && <p role="status">{t("loading")}</p>}
      {state.bulk && <p role="status">{t("notificationsReadPending")}</p>}
      <NotificationRecovery
        owner={center.owner}
        state={state}
        actions={actions}
      />
      {update.state.update && (
        <article className="notification-update is-unread">
          <h2>{t("notificationUpdateTitle")}</h2>
          <p>{t("notificationUpdateHelp")}</p>
          <IonButton disabled={update.state.applying} onClick={update.apply}>
            {t(
              update.state.applying
                ? "notificationApplyingUpdate"
                : "notificationApplyUpdate",
            )}
          </IonButton>
        </article>
      )}
      {showInvitations && center.invitations && (
        <InvitationsPanel
          owner={center.invitations}
          afterResponse={async () => {
            await center.owner.refresh();
          }}
        />
      )}
      {state.status === "ready" &&
        state.inbox?.totalCount === 0 &&
        !update.state.update && (
          <div className="notification-empty">
            <h2>{t("notificationsEmpty")}</h2>
            <p>{t("notificationsEmptyHelp")}</p>
          </div>
        )}
      <div className="notification-columns">
        <div className="notification-list">
          {state.rows.some((row) => !row.isRead) && (
            <section aria-label={t("notificationsUnread")}>
              <h2>{t("notificationsUnread")}</h2>
              {rows(false, invitationPanel)}
            </section>
          )}
          {state.rows.some((row) => row.isRead) && (
            <section aria-label={t("notificationsEarlier")}>
              <h2>{t("notificationsEarlier")}</h2>
              {rows(true, invitationPanel)}
            </section>
          )}
          {state.inbox?.nextAfter && (
            <IonButton
              disabled={waiting || state.refreshing}
              onClick={() => void actions.loadMore()}
            >
              {t("notificationsLoadMore")}
            </IonButton>
          )}
        </div>
        {wide && (
          <aside
            className="notification-detail"
            aria-label={t("notificationsTitle")}
          >
            {selected ? (
              detail(selected, invitationPanel)
            ) : (
              <p>{t("notificationsSelect")}</p>
            )}
          </aside>
        )}
      </div>
    </div>
  );
  // Consent state and its dialog outlive pagination, regrouping and read acknowledgement.
  // Only the panel presentation is placed inside the selected historical row.
  const invitationId = selected?.notification.invitationId;
  return center.invitations ? (
    <InvitationsPanel
      owner={center.invitations}
      {...(invitationId ? { invitationId } : {})}
      afterResponse={async () => {
        await center.owner.refresh();
      }}
      renderPanel={renderSurface}
    />
  ) : (
    renderSurface(null)
  );
}
