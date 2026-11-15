import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonContent,
  IonItem,
  IonLabel,
  IonList,
  IonPage,
  IonTextarea,
} from "@ionic/react";
import { Redirect, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  parseConnectionLink,
  parseHostedInvitationLink,
  hostedProjectOrigin,
  type HostedConnection,
  type HostedInvitationLink,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useBrowserSession } from "./BrowserSessionProvider.js";
import { useNavigation } from "./useNavigation.js";
import { GroupJoinPanel } from "./GroupJoinPanel.js";
import "./GroupPage.scss";

export function GroupPage() {
  const browser = useBrowserSession();
  return browser ? <BrowserGroupPage browser={browser} /> : <Redirect to="/" />;
}
type Candidate = {
  connection: HostedConnection;
  invitation: HostedInvitationLink | null;
};
function BrowserGroupPage({
  browser,
}: {
  browser: NonNullable<ReturnType<typeof useBrowserSession>>;
}) {
  const { t } = useTranslation();
  const { navigate } = useNavigation();
  const { pathname } = useLocation();
  const links = useSyncExternalStore(
    browser.groupLinks.subscribe,
    browser.groupLinks.getSnapshot,
  );
  const [link, setLink] = useState(
    () => browser.groupLinks.getSnapshot().incoming ?? "",
  );
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  useEffect(() => {
    browser.groupLinks.clearIncoming();
  }, [browser.groupLinks]);
  const [invalid, setInvalid] = useState(false);
  const readFailed = useRef(false);
  const [connections, setConnections] = useState(() => {
    try {
      return browser.connections.read().connections;
    } catch {
      readFailed.current = true;
      return [];
    }
  });
  const [saveFailed, setSaveFailed] = useState(false);
  const selected = useRef<Candidate | null>(null);
  const select = (value: Candidate) => {
    try {
      setConnections(
        browser.connections.remember(value.connection).connections,
      );
    } catch {
      setSaveFailed(true);
      return;
    }
    selected.current = value;
    setCandidate(null);
  };
  useEffect(() => {
    if (pathname !== "/groups") {
      setLink("");
      setCandidate(null);
      selected.current = null;
    }
  }, [pathname]);
  return (
    <IonPage>
      <AppHeader featureName={t("groups")} />
      <IonContent role="main">
        <div className="group-page">
          {links.invitation ? (
            <GroupJoinPanel
              controller={browser.controller}
              links={browser.groupLinks}
              invitation={links.invitation}
            />
          ) : (
            <>
              <h2>{t("chooseGroup")}</h2>
              {readFailed.current && (
                <p role="alert">{t("groupsLoadFailed")}</p>
              )}
              {saveFailed && candidate === null && (
                <p role="alert">{t("groupsSaveFailed")}</p>
              )}
              {connections.length > 0 && (
                <IonList>
                  {connections.map((connection) => (
                    <IonItem
                      button
                      key={connection.id}
                      onClick={() =>
                        setCandidate({ connection, invitation: null })
                      }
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
                  const submitted = link.trim();
                  setLink("");
                  try {
                    let invitation: HostedInvitationLink | null = null;
                    try {
                      invitation = parseHostedInvitationLink(submitted);
                    } catch {
                      /* Public connection links have no invitation capability. */
                    }
                    setCandidate(
                      invitation
                        ? { connection: invitation.connection, invitation }
                        : {
                            connection: parseConnectionLink(submitted),
                            invitation: null,
                          },
                    );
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
            </>
          )}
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
            try {
              browser.controller.select(confirmed.connection);
              if (confirmed.invitation)
                browser.groupLinks.begin(confirmed.invitation);
              else {
                browser.groupLinks.clear();
                navigate("/");
              }
            } catch {
              setSaveFailed(true);
            }
          }
        }}
        title={t("openGroup")}
      >
        {candidate && (
          <div className="group-confirmation">
            <h2>{candidate.connection.name}</h2>
            <p>
              {t(candidate.invitation ? "groupJoinConfirm" : "groupConfirm")}
            </p>
            <p className="group-origin">
              {hostedProjectOrigin(candidate.connection.projectReference)}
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
