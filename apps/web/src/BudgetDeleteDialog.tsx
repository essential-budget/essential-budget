import { useEffect, useRef, useState } from "react";
import { IonButton, IonText } from "@ionic/react";
import { trashOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  budgetCommandSchema,
  errorTranslationKey,
  platformError,
  type BrowserSession,
  type BudgetCollection,
  type BudgetCommand,
  type BudgetDeletionImpact,
  type BudgetViewRow,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import "./BudgetDeleteDialog.scss";

const affectedLabels = {
  accounts: "accounts",
  categories: "categories",
  flows: "flows",
  schedules: "budgetDeleteSchedules",
  occurrenceChanges: "budgetDeleteOccurrenceChanges",
  history: "history",
  transactions: "transactions",
  receipts: "budgetDeleteReceipts",
  shoppingLists: "budgetDeleteShoppingLists",
  recipes: "budgetDeleteRecipes",
  bankConnections: "budgetDeleteBankConnections",
  bankTransactions: "budgetDeleteBankTransactions",
} as const;
const blockerLabels = {
  unclassifiedData: "budgetDeleteBlockedData",
  unsupportedFiles: "budgetDeleteBlockedFiles",
  unsettledDeliveries: "budgetDeleteBlockedDeliveries",
  unsupportedWork: "budgetDeleteBlockedWork",
} as const;
export function BudgetDeleteDialog({
  controller,
  store,
  row,
  onClose,
}: {
  controller: BrowserSession;
  store: BudgetCollection;
  row: BudgetViewRow;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { requestOrThrow } = useApiRequest();
  const [review, setReview] = useState<BudgetDeletionImpact | null>(null);
  const [reading, setReading] = useState(true);
  const [readEpoch, setReadEpoch] = useState(0);
  const [readError, setReadError] = useState<unknown>(null);
  const [uncertain, setUncertain] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const command = useRef<BudgetCommand | null>(null);
  useEffect(() => {
    if (command.current !== null) return;
    const owner = new AbortController();
    setReading(true);
    setReview(null);
    setReadError(null);
    void requestOrThrow(
      ({ signal }) => {
        const ready = controller.ready();
        return ready.data.readBudgetDeletionImpact(
          ready.context,
          { budgetId: row.id },
          { signal },
        );
      },
      {
        context: t("deleteBudget"),
        signal: owner.signal,
        showErrorToast: false,
        onError: (error) => {
          if (error.code === "denied" || error.code === "not_found")
            void store.refresh().catch(() => {});
        },
      },
    )
      .then((value) => {
        if (!owner.signal.aborted) {
          setReview(value);
          setNeedsReview(false);
        }
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setReadError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [controller, store, row.id, readEpoch, requestOrThrow, t]);
  const coowners = review !== null && review.ownerCount > 1;
  const blocked =
    review !== null && Object.values(review.blockers).some(Boolean);
  const save = async (signal: AbortSignal) => {
    if (!uncertain) {
      if (needsReview) throw platformError("dependency_conflict");
      if (!review || reading || coowners || blocked)
        throw platformError("retry_later");
      command.current ??= budgetCommandSchema.parse({
        command: "budget.delete",
        requestId: crypto.randomUUID(),
        budgetId: row.id,
        expectedVersion: review.version,
        review: {
          scopeRevision: review.scopeRevision,
          resourceToken: review.resourceToken,
        },
      });
    }
    const value = command.current;
    if (!value) throw platformError("invalid_input");
    await requestOrThrow(
      () => (uncertain ? store.retry(value.requestId) : store.mutate(value)),
      {
        context: t("deleteBudget"),
        signal,
        showErrorToast: false,
        optimistic: true,
        onError: (error) => {
          if (error.code === "transport_outcome_unknown") setUncertain(true);
          else {
            command.current = null;
            setUncertain(false);
            if (error.code === "budget_has_coowners")
              setReadEpoch((value) => value + 1);
            if (error.code === "dependency_conflict") setNeedsReview(true);
            if (error.code === "denied" || error.code === "not_found")
              void store.refresh().catch(() => {});
          }
        },
        onVersionConflict: () => {
          setNeedsReview(true);
          void store.refresh().catch(() => {});
        },
      },
    );
  };
  return (
    <StandardModalLayout
      isOpen
      title={t(coowners || blocked ? "cannotDeleteBudget" : "deleteBudget")}
      className="budget-delete-dialog"
      onClose={onClose}
      busy={reading}
      saveLabel={t(uncertain ? "retry" : "deleteBudget")}
      saveIcon={trashOutline}
      saveDisabled={
        !uncertain &&
        (needsReview ||
          review === null ||
          readError !== null ||
          coowners ||
          blocked)
      }
      {...((!coowners && !blocked) || uncertain ? { onSave: save } : {})}
    >
      {reading ? (
        <p role="status">{t("budgetDeleteReading")}</p>
      ) : readError !== null ? (
        <>
          <p role="alert">
            {t(errorTranslationKey(readError), { ns: "errors" })}
          </p>
          <IonButton onClick={() => setReadEpoch((value) => value + 1)}>
            {t("retry")}
          </IonButton>
        </>
      ) : coowners && review ? (
        <div className="budget-delete-warning">
          <IonText color="danger">
            <p>
              <strong>
                {t("budgetOwnerCount", { count: review.ownerCount })}
              </strong>
            </p>
          </IonText>
          <IonText>
            <p>{t("budgetOnlyRemoveOwnAccess")}</p>
            <p>
              <strong>{t("budgetToDelete")}</strong>
            </p>
            <ol>
              <li>{t("budgetOtherOwnersLeave")}</li>
              <li>{t("budgetLastOwnerDelete")}</li>
            </ol>
          </IonText>
        </div>
      ) : review ? (
        <>
          <p>{t("deleteBudgetConfirm", { name: review.name })}</p>
          <section aria-label={t("budgetDeleteAffected")}>
            <h2>{t("budgetDeleteAffected")}</h2>
            <dl className="budget-delete-counts">
              {(
                Object.keys(affectedLabels) as Array<
                  keyof typeof affectedLabels
                >
              ).map((key) =>
                review.affected[key] > 0 ? (
                  <div key={key}>
                    <dt>{t(affectedLabels[key])}</dt>
                    <dd>{review.affected[key]}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            {Object.values(review.affected).every((count) => count === 0) && (
              <p>{t("budgetDeleteEmpty")}</p>
            )}
          </section>
          <p>
            {t("budgetDeleteBackups", {
              count: review.resources.publishedBackups,
            })}
          </p>
          <p>{t("budgetDeleteBackupHelp")}</p>
          {review.resources.publishedBackups === 0 && (
            <p>{t("budgetDeleteNoBackup")}</p>
          )}
          {review.resources.activeJobs > 0 && (
            <p>
              {t("budgetDeleteJobs", { count: review.resources.activeJobs })}
            </p>
          )}
          {review.resources.enabledJobSchedules > 0 && (
            <p>
              {t("budgetDeleteJobSchedules", {
                count: review.resources.enabledJobSchedules,
              })}
            </p>
          )}
          {blocked && (
            <div role="status" className="budget-delete-warning">
              {(
                Object.keys(blockerLabels) as Array<keyof typeof blockerLabels>
              ).map((key) =>
                review.blockers[key] ? (
                  <p key={key}>{t(blockerLabels[key])}</p>
                ) : null,
              )}
              <IonButton onClick={() => setReadEpoch((value) => value + 1)}>
                {t("budgetDeleteReviewAgain")}
              </IonButton>
            </div>
          )}
        </>
      ) : null}
      {uncertain && <p role="status">{t("budgetUnconfirmed")}</p>}
      {needsReview && !uncertain && (
        <div role="status">
          <p>{t("budgetDeleteChanged")}</p>
          <IonButton onClick={() => setReadEpoch((value) => value + 1)}>
            {t("budgetDeleteReviewAgain")}
          </IonButton>
        </div>
      )}
    </StandardModalLayout>
  );
}
