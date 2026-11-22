import { useEffect, useState, useSyncExternalStore } from "react";
import { IonButton, IonContent, IonPage } from "@ionic/react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BudgetCollection,
  type BudgetSharingSession,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import { BudgetSharingBoundary } from "./BudgetSharingBoundary.js";
import { useNavigation } from "./useNavigation.js";
import "./Sharing.scss";
import "./BudgetSharing.scss";

export function BudgetSharingRequests({
  sharing,
  budgets,
}: {
  sharing: BudgetSharingSession;
  budgets: BudgetCollection;
}) {
  const state = useSyncExternalStore(budgets.subscribe, budgets.getSnapshot),
    { t } = useTranslation();
  const [result, setResult] = useState<ReturnType<
      BudgetSharingSession["readRecovery"]
    > | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const location = useLocation(),
    { navigate } = useNavigation();
  function read() {
    try {
      setResult(sharing.readRecovery());
      setFailure(null);
    } catch (error) {
      setResult(null);
      setFailure(error);
    }
  }
  useEffect(() => {
    if (location.pathname !== "/sharing-requests") return;
    try {
      setResult(sharing.readRecovery());
      setFailure(null);
    } catch (error) {
      setResult(null);
      setFailure(error);
    }
  }, [sharing, location.pathname]);
  return (
    <section
      className="sharing-shell"
      aria-label={t("budgetSharingRecoveryTitle")}
    >
      <p>{t("budgetSharingRecoveryHelp")}</p>
      <IonButton onClick={read}>{t("budgetSharingRecoveryCheck")}</IonButton>
      {failure !== null && (
        <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
      )}
      {result?.recoveryError && <p role="alert">{t("sharingRecoveryError")}</p>}
      {result && !result.recoveryError && result.budgets.length === 0 && (
        <p>{t("budgetSharingRecoveryEmpty")}</p>
      )}
      {result?.budgets.map((item, index) => (
        <article className="sharing-notice" key={item.budgetId}>
          <h2>
            {state.rows.find((row) => row.id === item.budgetId)?.name ??
              t("budgetSharingRecoveryMissing", { number: index + 1 })}
          </h2>
          {item.requests > 0 && (
            <p>{t("budgetSharingRecoveryCount", { count: item.requests })}</p>
          )}
          {item.recoveryError && (
            <p role="alert">{t("sharingRecoveryError")}</p>
          )}
          <IonButton
            onClick={() => navigate(`/budgets/${item.budgetId}/sharing`)}
          >
            {t("budgetSharingRecoveryOpen")}
          </IonButton>
        </article>
      ))}
    </section>
  );
}
export function BudgetSharingRequestsPage() {
  const { t } = useTranslation();
  return (
    <IonPage>
      <AppHeader contextName={t("budgetSharingRecoveryTitle")} />
      <IonContent role="main">
        <BudgetSharingBoundary>
          {(ready) => (
            <BudgetSharingRequests
              sharing={ready.sharing}
              budgets={ready.budgets}
            />
          )}
        </BudgetSharingBoundary>
      </IonContent>
    </IonPage>
  );
}
