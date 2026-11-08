import { useEffect, useRef, useState } from "react";
import { IonButton, IonText } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetCommandSchema,
  errorTranslationKey,
  platformError,
  type BrowserSession,
  type BudgetCollection,
  type BudgetCommand,
  type BudgetOwnership,
  type BudgetViewRow,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import "./BudgetDeleteDialog.scss";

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
  const [ownership, setOwnership] = useState<BudgetOwnership | null>(null);
  const [reading, setReading] = useState(true);
  const [readEpoch, setReadEpoch] = useState(0);
  const [readError, setReadError] = useState<unknown>(null);
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState(false);
  const command = useRef<BudgetCommand | null>(null);
  useEffect(() => {
    const owner = new AbortController();
    setReading(true);
    setOwnership(null);
    setReadError(null);
    void requestOrThrow(
      ({ signal }) => {
        const ready = controller.ready();
        return ready.data.readBudgetOwnership(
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
        if (!owner.signal.aborted) setOwnership(value);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setReadError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [controller, store, row.id, readEpoch, requestOrThrow, t]);
  const coowners = ownership !== null && ownership.ownerCount > 1;
  const save = async (signal: AbortSignal) => {
    if (conflict) throw platformError("version_conflict");
    if (!ownership || reading || coowners) throw platformError("retry_later");
    command.current ??= budgetCommandSchema.parse({
      command: "budget.delete",
      requestId: crypto.randomUUID(),
      budgetId: row.id,
      expectedVersion: row.version,
    });
    const value = command.current;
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
            if (error.code === "denied" || error.code === "not_found")
              void store.refresh().catch(() => {});
          }
        },
        onVersionConflict: () => {
          setConflict(true);
          void store.refresh().catch(() => {});
        },
      },
    );
  };
  return (
    <StandardModalLayout
      isOpen
      title={t(coowners ? "cannotDeleteBudget" : "deleteBudget")}
      className="budget-delete-dialog"
      onClose={onClose}
      busy={reading}
      saveDisabled={conflict || ownership === null || readError !== null}
      {...(!coowners ? { onSave: save } : {})}
    >
      {reading ? (
        <p role="status">{t("budgetCheckingOwners")}</p>
      ) : readError !== null ? (
        <>
          <p role="alert">
            {t(errorTranslationKey(readError), { ns: "errors" })}
          </p>
          <IonButton onClick={() => setReadEpoch((value) => value + 1)}>
            {t("retry")}
          </IonButton>
        </>
      ) : coowners ? (
        <div className="budget-delete-warning ion-padding">
          <IonText color="danger">
            <p>
              <strong>
                {t("budgetOwnerCount", { count: ownership.ownerCount })}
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
      ) : (
        <p>{t("deleteBudgetConfirm", { name: row.name })}</p>
      )}
      {uncertain && <p role="status">{t("budgetUnconfirmed")}</p>}
      {conflict && <p role="status">{t("budgetConflictHelp")}</p>}
    </StandardModalLayout>
  );
}
