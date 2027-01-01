import { IonButton, IonContent, IonPage } from "@ionic/react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserSession,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { useSessionOwner } from "./useSessionOwner.js";
import { OwnerRecoveryPanel } from "./OwnerRecoveryPanel.js";

const currentOwner = (controller: BrowserSession) => controller.ownerRecovery();
function Selected({ controller }: { controller: BrowserSession }) {
  const state = useBrowserSnapshot(controller),
    { t } = useTranslation();
  const key =
    state.status === "signed-out"
      ? `${state.connection.id}:signed-out`
      : state.status === "ready" || state.status === "required"
        ? `${state.connection.id}:${state.identity.userId}:${state.identity.sessionId}`
        : null;
  const { owner, failure, waiting, retry } = useSessionOwner(
    controller,
    key,
    currentOwner,
  );
  if (key === null || !("connection" in state))
    return <SessionHome controller={controller} />;
  return (
    <>
      {waiting && <p role="status">{t("loading")}</p>}
      {failure !== null && (
        <div className="sharing-shell">
          <p role="alert">
            {t(errorTranslationKey(failure), { ns: "errors" })}
          </p>
          <IonButton onClick={retry}>{t("retry")}</IonButton>
        </div>
      )}
      {owner && (
        <OwnerRecoveryPanel
          key={key}
          owner={owner}
          connection={state.connection}
        />
      )}
    </>
  );
}
export function OwnerRecoveryPage() {
  const browser = useBrowserSession(),
    location = useLocation(),
    { t } = useTranslation();
  return (
    <IonPage>
      <AppHeader contextName={t("ownerRecoveryTitle")} />
      <IonContent role="main">
        {location.pathname === "/owner-recovery" &&
          (browser ? (
            <Selected controller={browser.controller} />
          ) : (
            <p role="status">{t("memberResetUnavailable")}</p>
          ))}
      </IonContent>
    </IonPage>
  );
}
