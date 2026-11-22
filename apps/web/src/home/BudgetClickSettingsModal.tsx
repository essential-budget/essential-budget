import { useRef, useState, type MouseEvent } from "react";
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonRadio,
  IonRadioGroup,
} from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetDestinationSchema,
  errorTranslationKey,
  type BudgetDestination,
} from "@essential-budget/platform";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { useLocaleSession } from "../LocaleProvider.js";
import "./BudgetClickSettingsModal.scss";

const charts = [
  ["account-balance", "reportAccountBalances"],
  ["category", "reportCategory"],
  ["unresolved-expenses", "reportUnresolvedExpenses"],
  ["cashflow-bars", "reportCashflowBars"],
  ["cashflow-sankey", "reportSankey"],
] as const;
export function BudgetClickSettingsModal({ onClose }: { onClose(): void }) {
  const { t } = useTranslation(),
    { session, preferences } = useLocaleSession();
  const [error, setError] = useState<unknown>(null);
  const main = useRef<HTMLIonRadioGroupElement>(null),
    report = useRef<HTMLIonRadioGroupElement>(null);
  const destination: BudgetDestination = preferences.budgetDestination ?? {
    kind: "planner",
  };
  const chart =
    destination.kind === "report" ? destination.report : "account-balance";
  const unavailable =
    destination.kind === "report" &&
    !charts.some(([id]) => id === destination.report);
  function activateRow(event: MouseEvent<HTMLIonItemElement>) {
    if (event.target instanceof Element && event.target.closest("ion-radio"))
      return;
    event.currentTarget.querySelector("ion-radio")?.click();
  }
  function save(raw: unknown) {
    try {
      const next = budgetDestinationSchema.parse(raw);
      const current = session.getPreferences().budgetDestination ?? {
        kind: "planner",
      };
      if (JSON.stringify(next) !== JSON.stringify(current))
        session.saveBudgetDestination(next);
      setError(null);
    } catch (failure) {
      // Ionic owns the radio's immediate selection; restore its last committed value on storage failure.
      const current = session.getPreferences().budgetDestination ?? {
        kind: "planner",
      };
      if (main.current) main.current.value = current.kind;
      if (report.current)
        report.current.value =
          current.kind === "report" ? current.report : "account-balance";
      setError(failure);
    }
  }
  return (
    <StandardModalLayout
      isOpen
      title={t("homeBudgetSettings")}
      onClose={onClose}
      className="budget-click-settings"
    >
      {error !== null && (
        <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
      )}
      {unavailable && <p role="status">{t("homeDestinationUnavailable")}</p>}
      <IonList inset>
        <IonListHeader>
          <IonLabel>{t("homeBudgetPrompt")}</IonLabel>
        </IonListHeader>
        <IonRadioGroup
          ref={main}
          value={destination.kind}
          onIonChange={(event) =>
            save(
              event.detail.value === "report"
                ? { kind: "report", report: chart }
                : { kind: event.detail.value },
            )
          }
        >
          {(
            [
              ["planner", "homePlannerGrid"],
              ["calendar", "homePlannerCalendar"],
              ["report", "homeCharts"],
            ] as const
          ).map(([kind, label]) => (
            <IonItem key={kind} onClick={activateRow}>
              <IonRadio value={kind} slot="start" aria-label={t(label)} />
              <IonLabel>{t(label)}</IonLabel>
            </IonItem>
          ))}
        </IonRadioGroup>
        {destination.kind === "report" && (
          <>
            <IonListHeader>
              <IonLabel>{t("homeChartPrompt")}</IonLabel>
            </IonListHeader>
            <IonRadioGroup
              ref={report}
              value={chart}
              onIonChange={(event) =>
                save({ kind: "report", report: event.detail.value })
              }
            >
              {charts.map(([id, label]) => (
                <IonItem
                  key={id}
                  className="budget-click-chart"
                  onClick={activateRow}
                >
                  <IonRadio value={id} slot="start" aria-label={t(label)} />
                  <IonLabel>{t(label)}</IonLabel>
                </IonItem>
              ))}
            </IonRadioGroup>
          </>
        )}
      </IonList>
    </StandardModalLayout>
  );
}
