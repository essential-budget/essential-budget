import { useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  platformError,
  type BudgetCollection,
  type BudgetSharingOwner,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useSharingWrite } from "./useSharingWrite.js";

export function BudgetSharingVisibility({
  budgets,
  owner,
}: {
  budgets: BudgetCollection;
  owner: BudgetSharingOwner;
}) {
  const state = useSyncExternalStore(budgets.subscribe, budgets.getSnapshot),
    { t } = useTranslation();
  const memberState = useSyncExternalStore(
    owner.members.subscribe,
    owner.members.getSnapshot,
  );
  const budget = state.details[owner.budgetId],
    row = state.rows.find((value) => value.id === owner.budgetId);
  const action = useSharingWrite(() => owner.members.getSnapshot().closed);
  const [choice, setChoice] = useState<{
    requestId: string;
    expectedVersion: number;
    visible: boolean;
  } | null>(null);
  const pending = state.pending.filter(
    (entry) => entry.resource === owner.budgetId,
  );
  const allowed =
    !!budget &&
    row?.permission === "owner" &&
    !row.pending &&
    !state.error &&
    !state.recoveryError &&
    !state.refreshing &&
    !action.busy &&
    pending.length === 0 &&
    !memberState.closed &&
    memberState.status === "ready" &&
    memberState.permission === "owner" &&
    !memberState.refreshing &&
    !memberState.refreshRequired &&
    !memberState.recoveryError &&
    memberState.pending.length === 0;
  const changed = !!choice && budget?.version !== choice.expectedVersion;
  async function save(signal: AbortSignal) {
    if (!choice || !allowed || changed) throw platformError("retry_later");
    await action.perform(async () => {
      const result = await budgets.mutate({
        command: "budget.update",
        requestId: choice.requestId,
        budgetId: owner.budgetId,
        expectedVersion: choice.expectedVersion,
        patch: { shareDetailsVisibleToAll: choice.visible },
      });
      await owner.refreshObserved().catch(() => {});
      return result;
    }, signal);
  }
  return (
    <section
      className="budget-sharing-section"
      aria-label={t("budgetSharingVisibility")}
    >
      <h2>{t("budgetSharingVisibility")}</h2>
      <p>{t("budgetSharingVisibilityHelp")}</p>
      {action.saved && <p role="status">{t("budgetSharingSaved")}</p>}
      {action.failure && (
        <p role="alert">
          {t(errorTranslationKey(action.failure), { ns: "errors" })}
        </p>
      )}
      {state.recoveryError && (
        <div role="alert">
          <p>{t("sharingRecoveryError")}</p>
          <IonButton onClick={budgets.recover}>{t("retry")}</IonButton>
        </div>
      )}
      {pending.map((entry) => (
        <div role="status" className="sharing-notice" key={entry.requestId}>
          <p>{t("budgetSharingRecoverSettings")}</p>
          <p>
            {t(
              entry.status === "saving" ? "sharingSaving" : "sharingUncertain",
            )}
          </p>
          {entry.status === "uncertain" && (
            <IonButton
              disabled={action.busy || state.recoveryError}
              onClick={() => {
                void action
                  .perform(async () => {
                    const receipt = await budgets.retry(entry.requestId);
                    await owner.refreshObserved().catch(() => {});
                    return receipt;
                  })
                  .catch(() => {});
              }}
            >
              {t("sharingRetryOriginal")}
            </IonButton>
          )}
        </div>
      ))}
      {row?.permission === "owner" && budget && (
        <label className="budget-sharing-visibility-toggle">
          <input
            type="checkbox"
            checked={budget.shareDetailsVisibleToAll}
            disabled={!allowed}
            onChange={(event) => {
              if (!allowed) return;
              action.reset();
              setChoice({
                requestId: crypto.randomUUID(),
                expectedVersion: budget.version,
                visible: event.currentTarget.checked,
              });
            }}
          />
          {t("budgetSharingShowDetails")}
        </label>
      )}
      <StandardModalLayout
        isOpen={choice !== null}
        onClose={() => setChoice(null)}
        title={t("budgetSharingConfirmVisibility")}
        onSave={save}
        saveDisabled={!allowed || changed}
        busy={action.busy}
        saveLabel={t("budgetSharingConfirm")}
        className="sharing-modal budget-sharing-visibility-modal"
      >
        {choice && (
          <p>
            {t(
              choice.visible
                ? "budgetSharingShowDetails"
                : "budgetSharingHideDetails",
            )}
          </p>
        )}
        {changed && <p role="alert">{t("budgetSharingChanged")}</p>}
      </StandardModalLayout>
    </section>
  );
}
