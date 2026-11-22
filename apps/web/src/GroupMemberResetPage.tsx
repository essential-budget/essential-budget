import { IonContent, IonPage } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import type { BrowserSession } from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { AppHeader } from "./components/AppHeader.js";
import { GroupMemberResetPanel } from "./GroupMemberResetPanel.js";
function Administration({ controller }: { controller: BrowserSession }) {
  const state = useBrowserSnapshot(controller),
    { t } = useTranslation();
  if (state.status !== "ready") return <SessionHome controller={controller} />;
  const ready = controller.ready(),
    owner = ready.instanceMemberResets;
  return owner ? (
    <GroupMemberResetPanel
      key={`${ready.context.connectionId}:${ready.context.generation}:${ready.context.userId}`}
      owner={owner}
      connection={state.connection}
    />
  ) : (
    <p role="status">{t("memberResetUnavailable")}</p>
  );
}
export function GroupMemberResetPage() {
  const { t } = useTranslation(),
    browser = useBrowserSession(),
    location = useLocation();
  return (
    <IonPage>
      <AppHeader contextName={t("memberResetAdminTitle")} />
      <IonContent role="main">
        {location.pathname === "/group-member-recovery" &&
          (browser ? (
            <Administration controller={browser.controller} />
          ) : (
            <p role="status">{t("memberResetUnavailable")}</p>
          ))}
      </IonContent>
    </IonPage>
  );
}
