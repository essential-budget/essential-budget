import { useEffect, useState } from "react";
import { IonButton, IonContent, IonPage } from "@ionic/react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserSession,
  type BrowserInstanceOwnerRecoveryView,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { OwnerRecoveryPanel } from "./OwnerRecoveryPanel.js";

function Selected({ controller }: { controller: BrowserSession }) {
  const state = useBrowserSnapshot(controller),
    { t } = useTranslation();
  const key =
    state.status === "signed-out"
      ? `${state.connection.id}:signed-out`
      : state.status === "ready" || state.status === "required"
        ? `${state.connection.id}:${state.identity.userId}:${state.identity.sessionId}`
        : null;
  const [owned, setOwned] = useState<{
      key: string;
      owner: BrowserInstanceOwnerRecoveryView;
    } | null>(null),
    [failure, setFailure] = useState<unknown>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    setOwned(null);
    setFailure(null);
    if (key === null) return;
    try {
      setOwned({ key, owner: controller.ownerRecovery() });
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
        <OwnerRecoveryPanel
          key={key}
          owner={owned.owner}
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
