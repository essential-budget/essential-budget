import { useEffect, useState } from "react";
import { IonButton, IonContent, IonPage } from "@ionic/react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserSession,
  type InstanceMemberResetSession,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { MemberResetPanel } from "./MemberResetPanel.js";
import { useNavigation } from "./useNavigation.js";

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
  const [owned, setOwned] = useState<{
      key: string;
      owner: InstanceMemberResetSession;
    } | null>(null),
    [failure, setFailure] = useState<unknown>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    setOwned(null);
    setFailure(null);
    if (key === null) return;
    try {
      setOwned({ key, owner: controller.memberReset() });
    } catch (error) {
      setFailure(error);
    }
  }, [controller, key, revision]);
  if (key === null || !("connection" in state))
    return <SessionHome controller={controller} />;
  return (
    <>
      {failure !== null && (
        <div className="sharing-shell">
          <p role="alert">
            {t(errorTranslationKey(failure), { ns: "errors" })}
          </p>
          <IonButton onClick={() => setRevision((value) => value + 1)}>
            {t("retry")}
          </IonButton>
        </div>
      )}
      {owned?.key === key && (
        <MemberResetPanel
          key={key}
          owner={owned.owner}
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
