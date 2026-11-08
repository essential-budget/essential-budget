import { useRef, useState } from "react";
import {
  IonButton,
  IonContent,
  IonItem,
  IonLabel,
  IonList,
  IonPage,
  IonTextarea,
} from "@ionic/react";
import { Redirect } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  parseConnectionLink,
  hostedProjectOrigin,
  type HostedConnection,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useBrowserSession } from "./BrowserSessionProvider.js";
import { useNavigation } from "./useNavigation.js";
import "./GroupPage.scss";

export function GroupPage() {
  const browser = useBrowserSession();
  const { t } = useTranslation();
  const { navigate } = useNavigation();
  const [link, setLink] = useState(browser?.incomingLink ?? "");
  const [candidate, setCandidate] = useState<HostedConnection | null>(null);
  const [invalid, setInvalid] = useState(false);
  const readFailed = useRef(false);
  const [connections] = useState(() => {
    try {
      return browser?.connections.read().connections ?? [];
    } catch {
      readFailed.current = true;
      return [];
    }
  });
  const [saveFailed, setSaveFailed] = useState(false);
  const selected = useRef<HostedConnection | null>(null);
  if (!browser) return <Redirect to="/" />;
  const select = (connection: HostedConnection) => {
    try {
      browser.connections.remember(connection);
    } catch {
      setSaveFailed(true);
      return;
    }
    selected.current = connection;
    setCandidate(null);
  };
  return (
    <IonPage>
      <AppHeader featureName={t("groups")} />
      <IonContent role="main">
        <div className="group-page">
          <h2>{t("chooseGroup")}</h2>
          {readFailed.current && <p role="alert">{t("groupsLoadFailed")}</p>}
          {connections.length > 0 && (
            <IonList>
              {connections.map((connection) => (
                <IonItem
                  button
                  key={connection.id}
                  onClick={() => setCandidate(connection)}
                >
                  <IonLabel>{connection.name}</IonLabel>
                </IonItem>
              ))}
            </IonList>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setInvalid(false);
              try {
                setCandidate(parseConnectionLink(link.trim()));
              } catch {
                setInvalid(true);
              }
            }}
          >
            <IonTextarea
              label={t("groupLink")}
              labelPlacement="stacked"
              value={link}
              onIonInput={(event) => setLink(event.detail.value ?? "")}
              autoGrow
              rows={3}
              maxlength={8192}
            />
            <p>{t("groupLinkHelp")}</p>
            {invalid && <p role="alert">{t("groupLinkInvalid")}</p>}
            <IonButton type="submit" disabled={!link.trim()}>
              {t("openGroup")}
            </IonButton>
          </form>
        </div>
      </IonContent>
      <StandardModalLayout
        isOpen={candidate !== null}
        onClose={() => {
          setCandidate(null);
          setSaveFailed(false);
          const confirmed = selected.current;
          selected.current = null;
          if (confirmed) {
            browser.controller.select(confirmed);
            navigate("/");
          }
        }}
        title={t("openGroup")}
      >
        {candidate && (
          <div className="group-confirmation">
            <h2>{candidate.name}</h2>
            <p>{t("groupConfirm")}</p>
            <p className="group-origin">
              {hostedProjectOrigin(candidate.projectReference)}
            </p>
            {saveFailed && <p role="alert">{t("groupsSaveFailed")}</p>}
            <IonButton onClick={() => select(candidate)}>
              {t("continue")}
            </IonButton>
          </div>
        )}
      </StandardModalLayout>
    </IonPage>
  );
}
