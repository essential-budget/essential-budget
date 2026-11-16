import { useEffect, useMemo, useSyncExternalStore } from "react";
import { IonButton, IonContent, IonPage } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { useLocation, useParams } from "react-router-dom";
import {
  budgetMembersRequestSchema,
  type BudgetCollection,
  type BudgetSharingSession,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import { BudgetSharingBoundary } from "./BudgetSharingBoundary.js";
import { BudgetMembersPanel } from "./BudgetMembersPanel.js";
import { BudgetInvitationsPanel } from "./BudgetInvitationsPanel.js";
import { BudgetSharingVisibility } from "./BudgetSharingVisibility.js";
import { BudgetSharingModePanel } from "./BudgetSharingModePanel.js";
import { useNavigation } from "./useNavigation.js";
import "./Sharing.scss";
import "./BudgetSharing.scss";

export function BudgetSharingView({
  sharing,
  budgets,
  budgetId,
  actorId,
}: {
  sharing: BudgetSharingSession;
  budgets: BudgetCollection;
  budgetId: string;
  actorId: string;
}) {
  const owner = useMemo(() => sharing.forBudget(budgetId), [sharing, budgetId]);
  const state = useSyncExternalStore(budgets.subscribe, budgets.getSnapshot),
    { t } = useTranslation();
  const location = useLocation(),
    { navigate } = useNavigation();
  useEffect(() => {
    if (location.pathname === `/budgets/${budgetId}/sharing`)
      void owner.refresh().catch(() => {});
  }, [owner, budgetId, location.pathname]);
  const row = state.rows.find((value) => value.id === budgetId);
  return (
    <div className="sharing-shell budget-sharing-page">
      <h1>{row?.name ?? t("budgetSharingBudgetUnavailable")}</h1>
      <div className="sharing-actions">
        <IonButton
          fill="outline"
          onClick={() => {
            void owner.refresh().catch(() => {});
          }}
        >
          {t("sharingRefresh")}
        </IonButton>
        <IonButton fill="clear" onClick={() => navigate("/sharing-requests")}>
          {t("budgetSharingRecoveryTitle")}
        </IonButton>
      </div>
      <BudgetSharingModePanel owner={owner.mode} />
      <BudgetMembersPanel owner={owner.members} actorId={actorId} />
      <BudgetInvitationsPanel owner={owner} />
      <BudgetSharingVisibility owner={owner} budgets={budgets} />
    </div>
  );
}
export function BudgetSharingPage() {
  const { budgetId } = useParams<{ budgetId: string }>(),
    { t } = useTranslation();
  const parsed = budgetMembersRequestSchema.safeParse({ budgetId });
  return (
    <IonPage>
      <AppHeader contextName={t("budgetSharingTitle")} />
      <IonContent role="main">
        {parsed.success ? (
          <BudgetSharingBoundary>
            {(ready) => (
              <BudgetSharingView
                key={parsed.data.budgetId}
                sharing={ready.sharing}
                budgets={ready.budgets}
                actorId={ready.context.userId}
                budgetId={parsed.data.budgetId}
              />
            )}
          </BudgetSharingBoundary>
        ) : (
          <p role="alert">{t("invalid_input", { ns: "errors" })}</p>
        )}
      </IonContent>
    </IonPage>
  );
}
