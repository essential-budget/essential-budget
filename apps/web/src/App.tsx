import { IonApp, IonContent, IonPage, IonRouterOutlet } from "@ionic/react";
import { IonReactRouter } from "@ionic/react-router";
import { Route, Redirect } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Runtime } from "@essential-budget/platform";
import type { LocaleSession } from "./localization.js";
import { LocaleProvider, useLocaleSession } from "./LocaleProvider.js";
import { useNavigation } from "./useNavigation.js";
import { PreferencesPage } from "./PreferencesPage.js";

function HomePage() {
  const { t } = useTranslation();
  const { session } = useLocaleSession();
  const { navigate } = useNavigation();
  return (
    <IonPage>
      <IonContent role="main">
        <div className="app-shell">
          <h1>{t("brand")}</h1>
          <p>{t("welcome")}</p>
          {session.readFailed && (
            <p role="alert">{t("preferences_load", { ns: "errors" })}</p>
          )}
          <button type="button" onClick={() => navigate("/preferences")}>
            {t("preferences")}
          </button>
        </div>
      </IonContent>
    </IonPage>
  );
}

export function App({
  runtime,
  session,
}: {
  runtime: Runtime;
  session: LocaleSession;
}) {
  return (
    <LocaleProvider session={session}>
      <IonApp data-runtime={runtime}>
        <IonReactRouter>
          <IonRouterOutlet>
            <Route exact path="/" component={HomePage} />
            <Route exact path="/preferences" component={PreferencesPage} />
            <Redirect to="/" />
          </IonRouterOutlet>
        </IonReactRouter>
      </IonApp>
    </LocaleProvider>
  );
}
