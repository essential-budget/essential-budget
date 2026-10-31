import { useState } from "react";
import { IonItem, IonLabel } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserSession,
} from "@essential-budget/platform";
import { useBrowserSnapshot } from "./BrowserSessionProvider.js";

export function BrowserMenuItems({
  controller,
  open,
}: {
  controller: BrowserSession;
  open(path: string): void;
}) {
  const state = useBrowserSnapshot(controller);
  const { t } = useTranslation();
  const [error, setError] = useState<unknown>(null);
  return (
    <>
      <IonItem button onClick={() => open("/groups")}>
        <IonLabel>{t("groups")}</IonLabel>
      </IonItem>
      {state.status !== "unselected" &&
        state.status !== "signed-out" &&
        state.status !== "checking-auth" && (
          <IonItem
            button
            onClick={() => {
              setError(null);
              void Promise.resolve()
                .then(() => controller.signOut())
                .then(
                  () => open("/"),
                  (error: unknown) => setError(error),
                );
            }}
          >
            <IonLabel>{t("signOut")}</IonLabel>
          </IonItem>
        )}
      {error !== null && (
        <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
      )}
    </>
  );
}
