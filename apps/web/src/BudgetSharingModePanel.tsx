import { useId, useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetSharingModeCommandSchema,
  matchesBudgetSharingModeReview,
  platformError,
  type BudgetSharingModeCommand,
  type BudgetSharingModeReview,
  type BudgetSharingOwner,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { SharingRecovery } from "./SharingRecovery.js";
import { useSharingWrite } from "./useSharingWrite.js";

const modeLabels = {
  personal: "budgetSharingModePersonal",
  shared: "budgetSharingModeShared",
} as const;
type Choice = {
  command: BudgetSharingModeCommand;
  review: Readonly<BudgetSharingModeReview>;
};

export function BudgetSharingModePanel({
  owner,
}: {
  owner: BudgetSharingOwner["mode"];
}) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot),
    { t } = useTranslation(),
    titleId = useId();
  const action = useSharingWrite(() => owner.getSnapshot().closed),
    [choice, setChoice] = useState<Choice | null>(null);
  const waiting =
    action.busy || state.pending.some((entry) => entry.status === "saving");
  const allowed =
    state.status === "ready" &&
    !!state.review &&
    !state.closed &&
    !waiting &&
    !state.refreshing &&
    !state.refreshRequired &&
    !state.recoveryError &&
    state.pending.length === 0;
  const changed =
    !!choice &&
    !!state.review &&
    !matchesBudgetSharingModeReview(choice.command, state.review);
  function choose(mode: BudgetSharingModeCommand["mode"]) {
    if (!allowed || !state.review) return;
    action.reset();
    setChoice({
      review: state.review,
      command: budgetSharingModeCommandSchema.parse({
        command: "budget-sharing-mode.set",
        requestId: crypto.randomUUID(),
        budgetId: state.budgetId,
        mode,
        expectedVersion: state.review.expectedVersion,
        expectedScopeRevision: state.review.expectedScopeRevision,
      }),
    });
  }
  async function save(signal: AbortSignal) {
    if (!choice || !allowed || changed) throw platformError("retry_later");
    await action.perform(() => owner.set(choice.command), signal);
  }
  function describe(command: BudgetSharingModeCommand) {
    return t("budgetSharingModeRecover", { mode: t(modeLabels[command.mode]) });
  }
  if (
    state.closed ||
    (state.status === "denied" &&
      !state.pending.length &&
      !state.conflicts.length &&
      !state.recoveryError)
  )
    return null;
  return (
    <section className="budget-sharing-section" aria-labelledby={titleId}>
      <h2 id={titleId}>{t("budgetSharingModeTitle")}</h2>
      <p>{t("budgetSharingModeHelp")}</p>
      {state.mode && (
        <p>
          {t("budgetSharingModeCurrent", { mode: t(modeLabels[state.mode]) })}
        </p>
      )}
      {action.saved && <p role="status">{t("budgetSharingSaved")}</p>}
      <SharingRecovery
        state={{
          ...state,
          refreshRequired: state.refreshRequired && !state.refreshing,
        }}
        busy={waiting || state.closed}
        refresh={() => {
          void owner.refresh().catch(() => {});
        }}
        recover={owner.recover}
        retry={(requestId) => {
          void action.perform(() => owner.retry(requestId)).catch(() => {});
        }}
        dismiss={owner.dismissConflict}
        pending={state.pending.map((entry) => ({
          requestId: entry.command.requestId,
          status: entry.status,
          description: describe(entry.command),
          ...(entry.retryError ? { retryError: entry.retryError } : {}),
        }))}
        conflicts={state.conflicts.map((entry) => ({
          requestId: entry.command.requestId,
          description: describe(entry.command),
          error: entry.error,
        }))}
      />
      {state.review && (
        <div className="sharing-actions">
          <IonButton
            disabled={
              !allowed ||
              (state.review.currentMode === "personal" &&
                state.review.removedMembers === 0 &&
                state.review.cancelledInvitations === 0)
            }
            onClick={() => choose("personal")}
          >
            {t("budgetSharingModeMakePersonal")}
          </IonButton>
          <IonButton
            fill="outline"
            disabled={!allowed || state.review.currentMode === "shared"}
            onClick={() => choose("shared")}
          >
            {t("budgetSharingModeMakeShared")}
          </IonButton>
        </div>
      )}
      <StandardModalLayout
        initialFocus="close"
        isOpen={choice !== null}
        onClose={() => setChoice(null)}
        title={t("budgetSharingModeConfirm")}
        onSave={save}
        saveDisabled={!allowed || changed}
        busy={action.busy}
        saveLabel={t("budgetSharingConfirm")}
        className="sharing-modal budget-sharing-mode-modal"
      >
        {choice && (
          <>
            <p>
              {t(
                choice.command.mode === "personal"
                  ? "budgetSharingModePersonalHelp"
                  : "budgetSharingModeSharedHelp",
              )}
            </p>
            {choice.command.mode === "personal" && (
              <ul>
                <li>
                  {t("budgetSharingModeRemoveCount", {
                    count: choice.review.removedMembers,
                  })}
                </li>
                <li>
                  {t("budgetSharingModeCancelCount", {
                    count: choice.review.cancelledInvitations,
                  })}
                </li>
                <li>
                  {t("budgetSharingModeOwnerCount", {
                    count: choice.review.retainedOwners,
                  })}
                </li>
                <li>
                  {t("budgetSharingModeOwnerOfferCount", {
                    count: choice.review.retainedOwnerInvitations,
                  })}
                </li>
              </ul>
            )}
            {state.refreshing && <p role="status">{t("loading")}</p>}
            {!state.refreshing && !state.review && state.refreshRequired && (
              <p role="alert">{t("sharingRefreshRequired")}</p>
            )}
            {changed && <p role="alert">{t("budgetSharingChanged")}</p>}
          </>
        )}
      </StandardModalLayout>
    </section>
  );
}
