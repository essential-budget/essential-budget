import { useEffect, useState } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  errorTranslationKey,
  type BrowserSession,
  type BudgetBackupScreen,
  type RetainedBudget,
  type RetainedBudgetsPage,
  type RetainedBudgetsRequest,
} from "@essential-budget/platform";
import { useBrowserSnapshot } from "./BrowserSessionProvider.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { BudgetBackupDialog } from "./BudgetBackupDialog.js";

interface Props {
  controller: BrowserSession;
  create(budgetId: string, retained?: boolean): BudgetBackupScreen;
  onClose(): void;
}

export function RetainedBudgetsDialog(props: Props) {
  const state = useBrowserSnapshot(props.controller);
  return state.status === "ready" ? (
    <RetainedBudgetsList
      key={`${state.context.connectionId}:${state.context.userId}:${state.context.generation}`}
      {...props}
    />
  ) : null;
}

function RetainedBudgetsList({ controller, create, onClose }: Props) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const { requestOrThrow } = useApiRequest();
  const [cursor, setCursor] = useState<RetainedBudgetsRequest["cursor"]>(null);
  const [epoch, setEpoch] = useState(0);
  const [page, setPage] = useState<RetainedBudgetsPage | null>(null);
  const [selected, setSelected] = useState<RetainedBudget | null>(null);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const owner = new AbortController();
    setReading(true);
    setPage(null);
    setError(null);
    void requestOrThrow(
      ({ signal }) => {
        const ready = controller.ready();
        return ready.data.listRetainedBudgets(
          ready.context,
          { limit: 10, cursor },
          { signal },
        );
      },
      {
        context: t("retainedBudgetsTitle"),
        signal: owner.signal,
        showErrorToast: false,
      },
    )
      .then((value) => {
        if (!owner.signal.aborted) setPage(value);
      })
      .catch((failure: unknown) => {
        if (!owner.signal.aborted) setError(failure);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [controller, cursor, epoch, requestOrThrow, t]);
  if (selected)
    return (
      <BudgetBackupDialog
        key={selected.budgetId}
        budgetId={selected.budgetId}
        name={selected.name}
        retained
        create={create}
        onClose={() => {
          setSelected(null);
          setEpoch((value) => value + 1);
        }}
      />
    );
  return (
    <StandardModalLayout
      isOpen
      title={t("retainedBudgetsTitle")}
      className="retained-budgets-dialog"
      onClose={onClose}
    >
      <p>{t("retainedBudgetsHelp")}</p>
      <IonButton
        disabled={reading}
        onClick={() => {
          setCursor(null);
          setEpoch((value) => value + 1);
        }}
      >
        {t("budgetBackupRefresh")}
      </IonButton>
      {reading && <p role="status">{t("loading")}</p>}
      {error !== null && (
        <div role="alert">
          <p>{t(errorTranslationKey(error), { ns: "errors" })}</p>
          <IonButton onClick={() => setEpoch((value) => value + 1)}>
            {t("retry")}
          </IonButton>
        </div>
      )}
      {page && (
        <>
          {page.budgets.length === 0 && <p>{t("retainedBudgetsEmpty")}</p>}
          <ul className="budget-backup-list">
            {page.budgets.map((budget) => (
              <li className="budget-backup-card" key={budget.budgetId}>
                <div>
                  <strong>{budget.name}</strong>
                  <p>{budget.currency}</p>
                  <p>
                    {t("retainedBudgetDeletedAt", {
                      date: DateUtils.formatDateTime(
                        budget.deletedAt,
                        preferences.formatLocale,
                        session.timeZone,
                        preferences.dateFormat ?? "short",
                      ),
                    })}
                  </p>
                  <p>
                    {t("budgetDeleteBackups", {
                      count: budget.publishedBackups,
                    })}
                  </p>
                </div>
                <IonButton onClick={() => setSelected(budget)}>
                  {t("retainedBudgetOpen", { name: budget.name })}
                </IonButton>
              </li>
            ))}
          </ul>
          {page.nextCursor && (
            <IonButton onClick={() => setCursor(page.nextCursor)}>
              {t("retainedBudgetsOlder")}
            </IonButton>
          )}
        </>
      )}
    </StandardModalLayout>
  );
}
