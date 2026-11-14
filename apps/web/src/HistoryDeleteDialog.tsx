import { IonButton, IonText } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  errorTranslationKey,
  historyDeletionIntent,
  historyDeletionBlocker,
  type HistoryDeletionContext,
  type BudgetOccurrenceCollection,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { useHistoryMutation } from "./useHistoryMutation.js";
import { useLocaleSession } from "./LocaleProvider.js";
import "./HistoryDeleteDialog.scss";

function DeletionSummary({
  context,
  currency,
}: {
  context: HistoryDeletionContext;
  currency: string;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const history = context.baseline.history;
  const blocker = historyDeletionBlocker(context);
  return (
    <>
      <p>
        <strong>{history.name}</strong>
      </p>
      <p>
        {DateUtils.formatDate(
          history.dueDate,
          preferences.formatLocale,
          preferences.dateFormat ?? "short",
        )}
      </p>
      <p>
        {NumberUtils.formatCurrency(
          history.amount,
          currency,
          preferences.formatLocale,
        )}
      </p>
      <p>{t("historyPaymentCount", { count: context.transactions.length })}</p>
      <IonText color="danger">
        <p>{t("historyRemovePermanent")}</p>
      </IonText>
      <p>{t("historyRemoveClosed")}</p>
      <p>{t("historyRemoveBalances")}</p>
      {blocker && (
        <p role="alert">
          {t(
            blocker === "version-limit"
              ? "historyUndoVersionLimit"
              : "historyRemoveProtected",
          )}
        </p>
      )}
    </>
  );
}

/** Explicit removal keeps original archive context and offers no balance reversal. */
export function HistoryDeleteDialog({
  store,
  context,
  currency,
  readCurrent,
  onClose,
  onCommitted,
  onUseCurrent,
}: {
  store: BudgetOccurrenceCollection;
  context: HistoryDeletionContext;
  currency: string;
  readCurrent(signal: AbortSignal): Promise<HistoryDeletionContext>;
  onClose(): void;
  onCommitted(): void;
  onUseCurrent(): void;
}) {
  const { t } = useTranslation();
  const mutation = useHistoryMutation({
    store,
    context,
    readCurrent,
    onClose,
    onCommitted,
    prepare: historyDeletionIntent,
    actionLabel: "historyRemove",
    reviewLabel: "historyRemoveReview",
  });
  const review = mutation.reviewed;
  return (
    <>
      <StandardModalLayout
        isOpen
        title={t("historyRemoveTitle", { name: context.baseline.history.name })}
        onClose={onClose}
        busy={mutation.saving || mutation.reading || mutation.showConflict}
        className="history-delete-dialog readable-fonts"
      >
        <div className="ion-padding history-delete-content">
          <DeletionSummary context={context} currency={currency} />
          {mutation.uncertain && (
            <p role="status">
              {t("historyRemoveUnconfirmed", {
                name: context.baseline.history.name,
              })}
            </p>
          )}
          {mutation.error !== null &&
            !mutation.uncertain &&
            !mutation.conflict && (
              <p role="alert">
                {t(errorTranslationKey(mutation.error), { ns: "errors" })}
              </p>
            )}
          {mutation.state.recoveryError && (
            <div role="alert">
              <p>{t("budgetRecoveryError")}</p>
              <IonButton onClick={store.recover}>{t("retry")}</IonButton>
            </div>
          )}
          {mutation.conflict ? (
            <IonButton onClick={mutation.openConflict}>
              {t("updateConflict")}
            </IonButton>
          ) : (
            <div className="modal-action-buttons">
              <IonButton
                className="responsive-button"
                fill="outline"
                disabled={mutation.saving || mutation.reading}
                onClick={onClose}
              >
                {t("cancel")}
              </IonButton>
              <IonButton
                className="responsive-button"
                color="danger"
                disabled={
                  mutation.blocked || historyDeletionBlocker(context) !== null
                }
                onClick={() => {
                  void mutation.run();
                }}
              >
                {t(mutation.uncertain ? "retry" : "historyRemove")}
              </IonButton>
            </div>
          )}
        </div>
      </StandardModalLayout>
      {mutation.showConflict && (
        <VersionConflictModal
          name={context.baseline.history.name}
          description={t("historyRemoveChanged")}
          serverName={review?.baseline.history.name ?? null}
          busy={mutation.reading || mutation.saving}
          error={mutation.reviewError}
          retryDisabled={
            !review ||
            historyDeletionBlocker(review) !== null ||
            mutation.blocked
          }
          preview={
            review && <DeletionSummary context={review} currency={currency} />
          }
          onClose={mutation.closeConflict}
          onRefresh={() => {
            void mutation.review();
          }}
          onUseServerVersion={onUseCurrent}
          onRetry={() => {
            if (review) void mutation.run(review);
          }}
        />
      )}
    </>
  );
}
