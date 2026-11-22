import { IonButton, IonText } from "@ionic/react";
import { walletOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  errorTranslationKey,
  type occurrenceResolutionContext,
  type BudgetOccurrenceCollection,
  type BudgetOccurrences,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { Icon } from "./components/Icon.js";
import { useOccurrenceResolution } from "./useOccurrenceResolution.js";
import "./OccurrenceResolutionAction.scss";

export function OccurrenceResolutionAction({
  store,
  original,
  context,
  action,
  currency,
  onClose,
  onAddTransaction,
}: {
  store: BudgetOccurrenceCollection;
  original: BudgetOccurrences;
  context: ReturnType<typeof occurrenceResolutionContext>;
  action: "resolve" | "skip";
  currency: string;
  onClose(): void;
  onAddTransaction(): void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const resolution = useOccurrenceResolution({
    store,
    original,
    context,
    action,
    onClose,
  });
  const { baseline } = context;
  const empty = action === "resolve" && context.confirmEmpty;
  const title = t(
    empty
      ? "resolveNoTransactions"
      : action === "resolve"
        ? "resolveOccurrence"
        : "deleteOccurrence",
  );
  const visible =
    empty ||
    action === "skip" ||
    resolution.error !== null ||
    !context.originalsEditable;
  const review = resolution.reviewed;
  const row = review?.context.baseline;
  return (
    <>
      {!visible && (
        <p role="status" className="budget-notice">
          {t("occurrenceResolving")}
        </p>
      )}
      {visible && (
        <StandardModalLayout
          isOpen
          title={title}
          onClose={onClose}
          busy={
            resolution.saving || resolution.reading || resolution.showConflict
          }
          className="occurrence-resolution-dialog"
        >
          <div className="occurrence-resolution-content ion-padding">
            {empty ? (
              <p className="occurrence-empty-help">
                {t("resolveNoTransactionsHelp")}
              </p>
            ) : (
              action === "skip" && (
                <>
                  <IonText>
                    <p>
                      {t("deleteOccurrenceQuestion", { name: context.name })}
                    </p>
                  </IonText>
                  <IonText>
                    <p>
                      {t("deleteOccurrencePosition", {
                        position: baseline.occurrence.position,
                      })}
                    </p>
                  </IonText>
                  {context.keepsPaymentBalance && (
                    <div
                      className="occurrence-delete-warning"
                      data-testid="delete-with-transactions-warning"
                    >
                      <Icon
                        ionIcon={walletOutline}
                        style={{ color: "var(--ion-color-warning)" }}
                      />
                      <IonText color="dark">
                        <p>
                          <strong>{t("deleteOccurrenceBalanceTitle")}</strong>{" "}
                          {t("deleteOccurrenceBalanceHelp")}
                        </p>
                      </IonText>
                    </div>
                  )}
                </>
              )
            )}
            {!context.originalsEditable && (
              <p role="alert">{t("occurrenceResolutionProtected")}</p>
            )}
            {resolution.uncertain && (
              <p role="status">{t("occurrenceUnconfirmed")}</p>
            )}
            {resolution.error !== null &&
              !resolution.uncertain &&
              !resolution.conflict && (
                <p role="alert">
                  {t(errorTranslationKey(resolution.error), { ns: "errors" })}
                </p>
              )}
            {resolution.state.error && (
              <div role="alert">
                <p>
                  {t(errorTranslationKey(resolution.state.error), {
                    ns: "errors",
                  })}
                </p>
                <IonButton
                  disabled={resolution.state.refreshing || resolution.saving}
                  onClick={resolution.refresh}
                >
                  {t("retry")}
                </IonButton>
              </div>
            )}
            {resolution.state.recoveryError && (
              <div role="alert">
                <p>{t("budgetRecoveryError")}</p>
                <IonButton onClick={store.recover}>{t("retry")}</IonButton>
              </div>
            )}
            {resolution.conflict ? (
              <IonButton onClick={resolution.openConflict}>
                {t("updateConflict")}
              </IonButton>
            ) : (
              <div
                className={
                  action === "skip"
                    ? "modal-action-buttons occurrence-delete-actions"
                    : "occurrence-resolution-actions"
                }
              >
                {empty && (
                  <IonButton
                    disabled={
                      resolution.blocked ||
                      resolution.uncertain ||
                      !context.originalsEditable
                    }
                    onClick={onAddTransaction}
                  >
                    {t("addTransaction")}
                  </IonButton>
                )}
                <IonButton
                  className={action === "skip" ? "responsive-button" : ""}
                  color={
                    action === "skip" ? "danger" : empty ? "medium" : "primary"
                  }
                  disabled={resolution.blocked || !context.originalsEditable}
                  onClick={() => {
                    void resolution.run();
                  }}
                >
                  {t(
                    resolution.uncertain
                      ? "retry"
                      : action === "skip"
                        ? "deleteOccurrenceConfirm"
                        : empty
                          ? "resolveAnyway"
                          : "resolveOccurrence",
                  )}
                </IonButton>
              </div>
            )}
          </div>
        </StandardModalLayout>
      )}
      {resolution.showConflict && (
        <VersionConflictModal
          name={context.name}
          description={t("occurrenceResolutionChanged")}
          serverName={review?.context.name ?? null}
          busy={resolution.reading || resolution.saving}
          retryDisabled={
            !review?.context.originalsEditable || Boolean(resolution.blocked)
          }
          error={resolution.reviewError}
          onClose={resolution.closeConflict}
          onRefresh={() => {
            void resolution.review();
          }}
          onRetry={() => {
            if (review) void resolution.run(review);
          }}
          onUseServerVersion={onClose}
          preview={
            row && (
              <div className="occurrence-resolution-preview">
                <dl>
                  <dt>{t("occurrenceName")}</dt>
                  <dd>{review.context.name}</dd>
                  <dt>{t("scheduleAmount")}</dt>
                  <dd>
                    {NumberUtils.formatCurrency(
                      row.occurrence.change?.amount ??
                        row.occurrence.schedule.amount,
                      currency,
                      preferences.formatLocale,
                    )}
                  </dd>
                  <dt>{t("occurrencePayOn")}</dt>
                  <dd>
                    {DateUtils.formatDate(
                      row.occurrence.change?.payOnDate ??
                        row.occurrence.dueDate,
                      preferences.formatLocale,
                      preferences.dateFormat ?? "short",
                    )}
                  </dd>
                  <dt>{t("gridAccount")}</dt>
                  <dd>
                    {review.original.accounts.find(
                      (account) => account.id === row.posting.accountId,
                    )?.name ?? t("occurrenceReferenceMissing")}
                  </dd>
                  {row.posting.transferToAccountId && (
                    <>
                      <dt>{t("flowToAccount")}</dt>
                      <dd>
                        {review.original.accounts.find(
                          (account) =>
                            account.id === row.posting.transferToAccountId,
                        )?.name ?? t("occurrenceReferenceMissing")}
                      </dd>
                    </>
                  )}
                  <dt>{t("gridCategory")}</dt>
                  <dd>{row.category.name}</dd>
                  <dt>{t("transactions")}</dt>
                  <dd>{row.transactions.length}</dd>
                </dl>
                {row.transactions.map((payment) => (
                  <p key={payment.id}>
                    {t(
                      payment.description
                        ? "transactionSummaryDescription"
                        : "transactionSummary",
                      {
                        date: DateUtils.formatDate(
                          payment.date,
                          preferences.formatLocale,
                          preferences.dateFormat ?? "short",
                        ),
                        amount: NumberUtils.formatCurrency(
                          payment.amount,
                          currency,
                          preferences.formatLocale,
                        ),
                        description: payment.description ?? "",
                      },
                    )}
                  </p>
                ))}
                {!review.context.originalsEditable && (
                  <p role="alert">{t("occurrenceResolutionProtected")}</p>
                )}
              </div>
            )
          }
        />
      )}
    </>
  );
}
