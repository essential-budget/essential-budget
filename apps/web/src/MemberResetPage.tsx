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
import { MemberResetPanel } from "./MemberResetPanel.js";
import { useNavigation } from "./useNavigation.js";

const currentOwner = (controller: BrowserSession) => controller.memberReset();
function Selected({ controller }: { controller: BrowserSession }) {
  const state = useBrowserSnapshot(controller),
    { t } = useTranslation(),
    { navigate } = useNavigation();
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
        <MemberResetPanel
          key={key}
          owner={owner}
          connection={state.connection}
          onSignIn={async () => {
            await controller.signOut();
            navigate("/");
          }}
        />
      )}
    </>
  );
}
export function MemberResetPage() {
  const browser = useBrowserSession(),
    location = useLocation(),
    { t } = useTranslation();
  return (
    <IonPage>
      <AppHeader contextName={t("memberResetTitle")} />
      <IonContent role="main">
        {location.pathname === "/reset-password" &&
          (browser ? (
            <Selected controller={browser.controller} />
          ) : (
            <p role="status">{t("memberResetUnavailable")}</p>
          ))}
      </IonContent>
    </IonPage>
  );
}
