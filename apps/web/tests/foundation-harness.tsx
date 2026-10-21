import { useState } from "react";
import { createRoot } from "react-dom/client";
import { IonApp, IonPage, IonContent, setupIonicReact } from "@ionic/react";
import { IonReactRouter } from "@ionic/react-router";
import { calculatorOutline, lockClosedOutline } from "ionicons/icons";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createLocaleSession } from "../src/localization.js";
import { DelayedSpinner } from "../src/components/DelayedSpinner.js";
import { LocalStartupProgress } from "../src/components/LocalStartupProgress.js";
import { localStartupProgressSchema } from "@essential-budget/platform";
import { AppHeader } from "../src/components/AppHeader.js";
import { PreferencesPage } from "../src/PreferencesPage.js";
import { StandardModalLayout } from "../src/StandardModalLayout.js";
import HomeCard from "../src/home/HomeCard.js";
import "@ionic/react/css/core.css";
import "@ionic/react/css/normalize.css";
import "@ionic/react/css/structure.css";
import "@ionic/react/css/typography.css";
import "@ionic/react/css/padding.css";
import "@ionic/react/css/float-elements.css";
import "@ionic/react/css/text-alignment.css";
import "@ionic/react/css/text-transformation.css";
import "@ionic/react/css/flex-utils.css";
import "@ionic/react/css/display.css";
import "@ionic/react/css/palettes/dark.class.css";
import "../src/theme/global.scss";
import "../src/styles.scss";
import "../src/home/HomePage.scss";

setupIonicReact({ mode: "md", animated: false });
const params = new URLSearchParams(location.search);
const session = await createLocaleSession({
  store: {
    read: () => ({
      language: params.get("language") === "es" ? "es" : "en",
      formatLocale: "en-US",
      theme: params.get("theme") === "dark" ? "dark" : "light",
      fontScale: Number(params.get("scale") ?? "1"),
    }),
    write: () => {},
  },
  browserLanguage: "en-US",
  timeZone: "UTC",
  development: false,
  reportMissing: () => {},
});
const state = params.get("state");
const progress = {
  read: async () => {
    if (state === "error") throw new Error("Synthetic unavailable progress");
    return localStartupProgressSchema.parse({ stage: state ?? "waiting" });
  },
};
const connection = {
  connectionId: "00000000-0000-4000-8000-000000000001",
  generation: 1,
  mode: "local" as const,
};
const items =
  state === "loading"
    ? null
    : state === "empty" || state === "error"
      ? []
      : [
          { id: "synthetic-1", label: "Household", icon: lockClosedOutline },
          { id: "synthetic-2", label: "Travel", icon: lockClosedOutline },
        ];
const root = document.getElementById("root");
if (!root) throw new Error("Fixture root missing");
function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <LocaleProvider session={session}>
      <IonApp>
        <IonReactRouter>
          {params.get("view") === "spinner" ? (
            <IonPage>
              <DelayedSpinner delay={0} />
            </IonPage>
          ) : params.get("view") === "startup" ? (
            <IonPage>
              <LocalStartupProgress
                connection={connection}
                progress={progress}
                onCancel={() => {}}
              />
            </IonPage>
          ) : params.get("view") === "settings" ? (
            <PreferencesPage />
          ) : (
            <IonPage>
              <AppHeader contextName="Dashboard" />
              <IonContent>
                <div className="home-page">
                  {params.get("view") === "modal" && (
                    <button id="open-comparison" onClick={() => setOpen(true)}>
                      Open comparison modal
                    </button>
                  )}
                  <div className="home-cards-grid">
                    <HomeCard
                      title="Budgets"
                      icon={calculatorOutline}
                      count={items?.length ?? 0}
                      items={items}
                      emptyTitle="No budgets yet"
                      emptyMessage="Create a budget to start tracking your finances."
                      ariaLabel="Go to Budgets"
                      onItemClick={() => {}}
                      onHeaderClick={() => {}}
                      onSettingsClick={() => {}}
                      emptyActionLabel="Create Budget"
                      onEmptyAction={() => {}}
                      {...(state === "error"
                        ? {
                            errorTitle: "Budgets unavailable",
                            errorMessage:
                              "Your budgets could not load. Try again.",
                            onRetry: () => {},
                          }
                        : {})}
                    />
                  </div>
                </div>
              </IonContent>
            </IonPage>
          )}
          <StandardModalLayout
            isOpen={open}
            onClose={() => {}}
            title="Budget settings"
            onSave={async () => {}}
          >
            <p className="ion-padding">Synthetic settings</p>
          </StandardModalLayout>
        </IonReactRouter>
      </IonApp>
    </LocaleProvider>
  );
}
createRoot(root).render(<Harness />);
