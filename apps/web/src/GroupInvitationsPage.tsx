import { IonContent, IonPage } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import type {
  BrowserSession,
  InvitationClipboard,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { AppHeader } from "./components/AppHeader.js";
import { GroupInvitationsPanel } from "./GroupInvitationsPanel.js";

function Administration({
  controller,
  delivery,
}: {
  controller: BrowserSession;
  delivery: { appOrigin: string; clipboard?: InvitationClipboard | undefined };
}) {
  const state = useBrowserSnapshot(controller);
  const { t } = useTranslation();
  if (state.status !== "ready") return <SessionHome controller={controller} />;
  const ready = controller.ready(),
    owner = ready.instanceInvitations;
  return owner ? (
    <GroupInvitationsPanel
      key={`${ready.context.connectionId}:${ready.context.generation}:${ready.context.userId}`}
      owner={owner}
      connection={state.connection}
      {...delivery}
    />
  ) : (
    <p role="status">{t("groupInvitationsUnavailable")}</p>
  );
}

export function GroupInvitationsPage() {
  const { t } = useTranslation();
  const browser = useBrowserSession(),
    location = useLocation();
  return (
    <IonPage>
      <AppHeader contextName={t("groupInvitationsTitle")} />
      <IonContent role="main">
        {location.pathname === "/group-invitations" &&
          (browser?.invitationDelivery ? (
            <Administration
              controller={browser.controller}
              delivery={browser.invitationDelivery}
            />
          ) : (
            <p role="status">{t("groupInvitationsUnavailable")}</p>
          ))}
      </IonContent>
    </IonPage>
  );
}
