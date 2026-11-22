import {
  IonButton,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonList,
  IonRange,
} from "@ionic/react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type {
  SankeyReport,
  SavedChartPreferences,
} from "@essential-budget/platform";
import {
  sankeyDimensionControls,
  changeSankeyDimension,
} from "./sankey-settings.js";
import { useReportMobile } from "./useReportMobile.js";

type Preferences = NonNullable<
  Extract<SavedChartPreferences, { version: 1 }>["sankey"]
>;
export function SankeyReportSettings({
  preferences,
  report,
  locale,
  onChange,
}: {
  preferences: Preferences;
  report: SankeyReport;
  locale: string;
  onChange(change: (current: Preferences) => Preferences): void;
}) {
  const { t } = useTranslation();
  const mobile = useReportMobile(),
    prefix = useId();
  const dimensions = sankeyDimensionControls(preferences, mobile);
  const names = {
    nodePaddingEm: "reportNodeSpacing",
    nodeWidthEm: "reportNodeWidth",
    columnSpacingEm: "reportColumnSpacing",
  } as const;
  return (
    <div className="report-sankey-settings">
      <IonList>
        {(
          [
            ["showInnerLabels", "reportInnerLabels", true],
            ["showAmountsInDiagram", "reportAmounts", false],
            ["showPercentagesInDiagram", "reportPercentages", true],
          ] as const
        ).map(([key, label, fallback]) => (
          <IonItem key={key}>
            <IonCheckbox
              checked={preferences[key] ?? fallback}
              onIonChange={(event) => {
                const value = event.detail.checked;
                onChange((current) => ({ ...current, [key]: value }));
              }}
            >
              {t(label)}
            </IonCheckbox>
          </IonItem>
        ))}
        {(preferences.showPercentagesInDiagram ?? true) && (
          <IonItem>
            <IonRange
              labelPlacement="stacked"
              label={t("reportPercentDecimals", {
                count: preferences.percentDecimals ?? 1,
              })}
              min={0}
              max={4}
              step={1}
              snaps
              ticks
              value={preferences.percentDecimals ?? 1}
              onIonChange={(event) => {
                const value = event.detail.value;
                if (
                  typeof value === "number" &&
                  Number.isInteger(value) &&
                  value >= 0 &&
                  value <= 4
                )
                  onChange((current) => ({
                    ...current,
                    percentDecimals: value,
                  }));
              }}
            />
          </IonItem>
        )}
        {dimensions.map((control) => (
          <IonItem key={control.key}>
            <IonRange
              min={0}
              max={100}
              step={5}
              value={control.percent}
              labelPlacement="stacked"
              label={t(names[control.key], {
                percent: new Intl.NumberFormat(locale, {
                  style: "percent",
                }).format(control.percent / 100),
              })}
              onIonChange={(event) => {
                const value = event.detail.value;
                if (typeof value !== "number") return;
                onChange(
                  (current) =>
                    changeSankeyDimension(
                      current,
                      control.key,
                      value,
                      mobile,
                    ) ?? current,
                );
              }}
            />
          </IonItem>
        ))}
        <IonItem>
          <IonCheckbox
            checked={report.levels.accounts}
            onIonChange={(event) => {
              const value = event.detail.checked;
              onChange((current) => ({
                ...current,
                displayLevels: { ...current.displayLevels, accounts: value },
              }));
            }}
          >
            {t("reportShowAccounts")}
          </IonCheckbox>
        </IonItem>
      </IonList>
      {(["income", "expense"] as const).map((direction) => {
        const levels =
          direction === "income"
            ? ([
                "incomeCategories",
                "incomeSubcategories",
                "incomeItems",
              ] as const)
            : ([
                "expenseCategories",
                "expenseSubcategories",
                "expenseItems",
              ] as const);
        const individual =
          direction === "income"
            ? "showIndividualIncomeEvents"
            : "showIndividualExpenseEvents";
        const includeName =
          direction === "income"
            ? "includeIncomeEventName"
            : "includeExpenseEventName";
        return (
          <div
            key={direction}
            role="group"
            aria-labelledby={`${prefix}-${direction}`}
          >
            <h3 id={`${prefix}-${direction}`}>
              {t(
                direction === "income"
                  ? "reportCashflowIncome"
                  : "reportCashflowExpense",
              )}
            </h3>
            <IonList>
              {levels.map((key, index) => (
                <IonItem key={key}>
                  <IonCheckbox
                    checked={report.levels[key]}
                    onIonChange={(event) => {
                      const value = event.detail.checked;
                      onChange((current) => ({
                        ...current,
                        displayLevels: {
                          ...current.displayLevels,
                          [key]: value,
                        },
                      }));
                    }}
                  >
                    {t(
                      (
                        [
                          "reportShowCategories",
                          "reportShowSubcategories",
                          "reportShowFlows",
                        ] as const
                      )[index]!,
                    )}
                  </IonCheckbox>
                </IonItem>
              ))}
              <IonItem>
                <IonCheckbox
                  checked={report[individual]}
                  disabled={report.detail === "aggregate"}
                  onIonChange={(event) => {
                    const value = event.detail.checked;
                    onChange((current) => ({
                      ...current,
                      [individual]: value,
                    }));
                  }}
                >
                  {t("reportShowEvents")}
                </IonCheckbox>
              </IonItem>
              {report[individual] && (
                <IonItem>
                  <IonCheckbox
                    checked={report[includeName]}
                    onIonChange={(event) => {
                      const value = event.detail.checked;
                      onChange((current) => ({
                        ...current,
                        [includeName]: value,
                      }));
                    }}
                  >
                    {t("reportIncludeEventName")}
                  </IonCheckbox>
                </IonItem>
              )}
            </IonList>
          </div>
        );
      })}
      <p>
        <IonLabel>{t("reportSankeyDetailHelp")}</IonLabel>
      </p>
      <IonButton onClick={() => onChange(() => ({}))}>
        {t("reportResetSankey")}
      </IonButton>
    </div>
  );
}
