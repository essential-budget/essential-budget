import { IonContent, IonPage } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { AppHeader } from "./components/AppHeader.js";
import { useNotificationCenter } from "./NotificationContext.js";
import { NotificationSurface } from "./NotificationSurface.js";
import { useBrowserSession } from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
export function NotificationsPage() {
  const center = useNotificationCenter(),
    browser = useBrowserSession(),
    { t } = useTranslation();
  return (
    <IonPage>
      <AppHeader featureName={t("notificationsTitle")} />
      <IonContent role="main">
        {center ? (
          <NotificationSurface center={center} />
        ) : browser && browser.controller.getSnapshot().status !== "ready" ? (
          <SessionHome controller={browser.controller} />
        ) : (
          <p role="status">{t("notificationsUnavailable")}</p>
        )}
      </IonContent>
    </IonPage>
  );
}
