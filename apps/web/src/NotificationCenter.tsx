import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import type {
  BrowserSession,
  PersonalNotificationsSession,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import {
  NotificationContext,
  NotificationPwaContext,
} from "./NotificationContext.js";
import { NotificationSurface } from "./NotificationSurface.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useNavigation } from "./useNavigation.js";
import type { PwaSession } from "./pwa-session.js";

function ScopedNotificationCenter({
  ready,
  owner,
  children,
}: {
  ready: ReturnType<BrowserSession["ready"]>;
  owner: PersonalNotificationsSession;
  children: ReactNode;
}) {
  const [hostReady, setHostReady] = useState(false);
  const [open, setOpen] = useState(false),
    [selectedId, select] = useState<string | null>(null);
  const { t } = useTranslation(),
    { navigate } = useNavigation();
  useEffect(() => {
    // Resolve the modal portal after the current application host has committed.
    setHostReady(true);
    if (owner.getSnapshot().status === "idle")
      void owner.refresh().catch(() => {});
  }, [owner]);
  const destination = useRef<string | null>(null);
  const follow = useCallback(
    (path: string) => {
      if (open) {
        destination.current = path;
        setOpen(false);
      } else navigate(path);
    },
    [open, navigate],
  );
  const dismissed = () => {
    setOpen(false);
    const path = destination.current;
    destination.current = null;
    if (path) navigate(path);
  };
  const close = useCallback(() => setOpen(false), []);
  const show = useCallback(() => {
    setOpen(true);
    const status = owner.getSnapshot().status;
    if (status === "idle" || status === "error")
      void owner.refresh().catch(() => {});
  }, [owner]);
  const center = useMemo(
    () => ({
      owner,
      invitations: ready.personalSharing?.invitations ?? null,
      budgets: ready.budgets,
      selectedId,
      select,
      open: show,
      close,
      navigate: follow,
    }),
    [
      owner,
      ready.personalSharing,
      ready.budgets,
      selectedId,
      show,
      close,
      follow,
    ],
  );
  return (
    <NotificationContext.Provider value={center}>
      {children}
      {hostReady && (
        <StandardModalLayout
          isOpen={open}
          onClose={dismissed}
          title={t("notificationsTitle")}
          className="notification-panel-modal"
        >
          {open && (
            <>
              <IonButton
                fill="clear"
                onClick={() => {
                  follow("/notifications");
                }}
              >
                {t("notificationsOpenPage")}
              </IonButton>
              <NotificationSurface center={center} compact />
            </>
          )}
        </StandardModalLayout>
      )}
    </NotificationContext.Provider>
  );
}
function BrowserNotificationCenter({
  controller,
  children,
}: {
  controller: BrowserSession;
  children: ReactNode;
}) {
  const state = useBrowserSnapshot(controller);
  if (state.status !== "ready")
    return (
      <NotificationContext.Provider value={null}>
        {children}
      </NotificationContext.Provider>
    );
  const ready = controller.ready(),
    owner = ready.notifications;
  if (!owner)
    return (
      <NotificationContext.Provider value={null}>
        {children}
      </NotificationContext.Provider>
    );
  const context = ready.context;
  return (
    <ScopedNotificationCenter
      key={`${context.connectionId}:${context.generation}:${context.instanceId}:${context.userId}`}
      ready={ready}
      owner={owner}
    >
      {children}
    </ScopedNotificationCenter>
  );
}
export function NotificationCenter({
  children,
  pwa,
}: {
  children: ReactNode;
  pwa?: PwaSession | undefined;
}) {
  const browser = useBrowserSession();
  return (
    <NotificationPwaContext.Provider value={pwa}>
      {browser ? (
        <BrowserNotificationCenter controller={browser.controller}>
          {children}
        </BrowserNotificationCenter>
      ) : (
        children
      )}
    </NotificationPwaContext.Provider>
  );
}
