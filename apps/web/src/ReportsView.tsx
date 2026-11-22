import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  IonButton,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonList,
} from "@ionic/react";
import {
  optionsOutline,
  refreshOutline,
  addOutline,
  removeOutline,
  barChartOutline,
  pencilOutline,
  trashOutline,
  checkmarkOutline,
  walletOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import {
  DateUtils,
  prepareReportForecast,
  prepareUnresolvedReport,
  prepareCashflowReport,
  prepareSankeyReport,
  reportBalanceNavigation,
  reportNavigation,
  readReportRoute,
  prepareCategoryReport,
  projectCategoryReport,
  reportBalancePeriod,
  plannerForecastEnd,
  defaultAccountColor,
  errorTranslationKey,
  type BrowserSession,
  type BudgetOccurrenceCollection,
  type AccountCollection,
  type CategoryCollection,
  type FlowCollection,
  type CollectionConvergence,
  type SavedChartPreferences,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { useNavigation } from "./useNavigation.js";
import { Toolbar } from "./components/Toolbar.js";
import { IconButton } from "./components/IconButton.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { SankeyReportChart } from "./reports/SankeyReportChart.js";
import { SankeyReportSettings } from "./reports/SankeyReportSettings.js";
import { CashflowReportChart } from "./reports/CashflowReportChart.js";
import { CashflowReportLegend } from "./reports/CashflowReportLegend.js";
import { findCashflowNode } from "./reports/cashflow-chart.js";
import { UnresolvedReportChart } from "./reports/UnresolvedReportChart.js";
import { UnresolvedReportLegend } from "./reports/UnresolvedReportLegend.js";
import { CategoryReportChart } from "./reports/CategoryReportChart.js";
import { CategoryReportLegend } from "./reports/CategoryReportLegend.js";
import {
  categoryChartColors,
  findCategoryNode,
} from "./reports/category-chart.js";
import { ReportPeriodNavigator } from "./reports/ReportPeriodNavigator.js";
import { ReportLayout } from "./reports/ReportLayout.js";
import { AccountBalanceLegend } from "./reports/AccountBalanceLegend.js";
import {
  AccountBalanceChart,
  type BalanceChartFocus,
} from "./reports/AccountBalanceChart.js";
import { useReportEditors } from "./reports/useReportEditors.js";
import "./ReportsView.scss";
import { useReportZoom } from "./reports/useReportZoom.js";

type ChartChoices = Extract<SavedChartPreferences, { version: 1 }>;
const reportLabels = {
  "cashflow-sankey": "reportSankey",
  "cashflow-bars": "reportCashflowBars",
  "account-balance": "reportAccountBalances",
  category: "reportCategory",
  "unresolved-expenses": "reportUnresolvedExpenses",
} as const;
const noUnresolvedChoices: NonNullable<ChartChoices["unresolvedExpenses"]> =
  Object.freeze({});
const noHidden = Object.freeze([]);
const noSankeyChoices: NonNullable<ChartChoices["sankey"]> = Object.freeze({});
const noCashflowChoices: NonNullable<ChartChoices["cashFlowBars"]> =
  Object.freeze({});
const noCategoryChoices: NonNullable<ChartChoices["category"]> = Object.freeze(
  {},
);
function PreferenceFailure({ retry }: { retry(): void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="budget-notice">
      <p>{t("preferences_save", { ns: "errors" })}</p>
      <IonButton onClick={retry}>{t("retry")}</IonButton>
    </div>
  );
}
function LiveStatus({ convergence }: { convergence: CollectionConvergence }) {
  const state = useSyncExternalStore(
    convergence.subscribe,
    convergence.getSnapshot,
  );
  const { t } = useTranslation();
  return state.error ? (
    <div role="status" className="budget-notice">
      <p>{t("liveUpdatesInterrupted")}</p>
      <IonButton onClick={convergence.retry}>{t("retry")}</IonButton>
    </div>
  ) : null;
}

export function ReportsView({
  controller,
  store,
  accountStore,
  categoryStore,
  flowStore,
  convergence,
  currency,
}: {
  controller: BrowserSession;
  store: BudgetOccurrenceCollection;
  accountStore: AccountCollection;
  categoryStore: CategoryCollection;
  flowStore: FlowCollection;
  convergence: CollectionConvergence | null;
  currency: string;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const { request } = useApiRequest();
  const { navigate } = useNavigation();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [today, setToday] = useState(() =>
    DateUtils.toDateOnlyString(new Date(), session.timeZone),
  );
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("ion-palette-dark"),
  );
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setDark(root.classList.contains("ion-palette-dark")),
    );
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    const update = () =>
      setToday(DateUtils.toDateOnlyString(new Date(), session.timeZone));
    const timer = setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [session.timeZone]);
  const saved = preferences.chartPreferences ?? {};
  const location = useLocation();
  const routeReport = readReportRoute(location.pathname)?.reportId;
  const storedReport = "report" in saved ? saved.report : undefined;
  const reportId =
    routeReport === "category" ||
    routeReport === "account-balance" ||
    routeReport === "unresolved-expenses" ||
    routeReport === "cashflow-bars" ||
    routeReport === "cashflow-sankey"
      ? routeReport
      : storedReport === "category" ||
          storedReport === "unresolved-expenses" ||
          storedReport === "cashflow-bars" ||
          storedReport === "cashflow-sankey"
        ? storedReport
        : "account-balance";
  useEffect(() => {
    if (routeReport !== reportId)
      navigate(`/budgets/${state.budgetId}/reports/${reportId}`, true);
  }, [routeReport, reportId, state.budgetId, navigate]);
  const categoryChoices =
    "category" in saved
      ? (saved.category ?? noCategoryChoices)
      : noCategoryChoices;
  const period =
    "period" in saved ? (saved.period ?? "payperiod") : "payperiod";
  const unresolvedChoices =
    "unresolvedExpenses" in saved
      ? (saved.unresolvedExpenses ?? noUnresolvedChoices)
      : noUnresolvedChoices;
  const cashflowChoices =
    "cashFlowBars" in saved
      ? (saved.cashFlowBars ?? noCashflowChoices)
      : noCashflowChoices;
  const sankeyChoices =
    "sankey" in saved ? (saved.sankey ?? noSankeyChoices) : noSankeyChoices;
  const settingKey =
    reportId === "cashflow-sankey"
      ? "sankey"
      : reportId === "cashflow-bars"
        ? "cashFlowBars"
        : reportId === "category"
          ? "category"
          : reportId === "unresolved-expenses"
            ? "unresolvedExpenses"
            : "accountBalance";
  const hidden =
    "version" in saved
      ? (saved[settingKey]?.hiddenAccounts ?? noHidden)
      : noHidden;
  const legend = "legend" in saved ? saved.legend : undefined;
  const planner = preferences.plannerPreferences ?? {};
  const until = plannerForecastEnd(
    today,
    "forecastYears" in planner ? (planner.forecastYears ?? 1) : 1,
  );
  const [selection, setSelection] = useState({
    reportId,
    period,
    until,
    offset: 0,
  });
  const offset =
    selection.reportId === reportId &&
    selection.period === period &&
    selection.until === until
      ? selection.offset
      : 0;
  const [settings, setSettings] = useState(false);
  const [reportPicker, setReportPicker] = useState(false);
  const pendingReport = useRef<keyof typeof reportLabels | null>(null);
  const [sankeyKey, setSankeyKey] = useState<string | null>(null);
  const [sankeyHover, setSankeyHover] = useState<string | null>(null);
  const [cashflowKey, setCashflowKey] = useState<string | null>(null);
  const [cashflowHover, setCashflowHover] = useState<string | null>(null);
  const [unresolvedKey, setUnresolvedKey] = useState<string | null>(null);
  const [unresolvedHover, setUnresolvedHover] = useState<string | null>(null);
  const [categoryKey, setCategoryKey] = useState<string | null>(null);
  const [categoryHover, setCategoryHover] = useState<string | null>(null);

  const zoom = useReportZoom();
  const [focus, setFocus] = useState<BalanceChartFocus | null>(null);
  const focusChart = useCallback(
    (value: BalanceChartFocus | null) =>
      setFocus((previous) =>
        previous?.date === value?.date &&
        previous?.accountId === value?.accountId &&
        previous?.reveal === value?.reveal
          ? previous
          : value,
      ),
    [],
  );
  const [preferenceFailure, setPreferenceFailure] = useState<{
    retry(): void;
  } | null>(null);
  const savePreference = (
    change: (value: ChartChoices) => ChartChoices,
    onSaved?: () => void,
  ): boolean => {
    try {
      const current = session.getPreferences().chartPreferences ?? {};
      session.saveChartPreferences(change({ ...current, version: 1 }));
      setPreferenceFailure(null);
      onSaved?.();
      return true;
    } catch {
      setPreferenceFailure({
        retry: () => {
          savePreference(change, onSaved);
        },
      });
      return false;
    }
  };
  const prepared = useMemo(() => {
    try {
      return {
        value: state.presentation
          ? prepareReportForecast(state.presentation, {
              until,
              locale: preferences.formatLocale,
              dark,
            })
          : null,
        error: null,
      };
    } catch (error) {
      return { value: null, error };
    }
  }, [state.presentation, until, preferences.formatLocale, dark]);
  const selected = useMemo(() => {
    try {
      if (!prepared.value) return { value: null, error: null };
      if (reportId === "unresolved-expenses") {
        const unresolved = prepareUnresolvedReport(prepared.value, {
          period,
          today,
          offset,
          locale: preferences.formatLocale,
          hiddenAccounts: hidden,
          showDateRangeExpenses: unresolvedChoices.showDateRangeExpenses,
        });
        return {
          value: {
            cashflow: null,
            sankey: null,
            navigation: unresolved.navigation,
            unresolved,
            category: null,
            colors: null,
            balances: null,
          },
          error: null,
        };
      }
      if (reportId === "cashflow-bars") {
        const cashflow = prepareCashflowReport(prepared.value, {
          period,
          today,
          offset,
          hiddenAccounts: hidden,
          locale: preferences.formatLocale,
        });
        return {
          value: {
            navigation: cashflow.navigation,
            cashflow,
            sankey: null,
            unresolved: null,
            category: null,
            colors: null,
            balances: null,
          },
          error: null,
        };
      }
      if (reportId === "cashflow-sankey") {
        const sankey = prepareSankeyReport(prepared.value, {
          period,
          today,
          offset,
          locale: preferences.formatLocale,
          preferences: sankeyChoices,
        });
        return {
          value: {
            navigation: sankey.navigation,
            sankey,
            cashflow: null,
            unresolved: null,
            category: null,
            colors: null,
            balances: null,
          },
          error: null,
        };
      }
      if (reportId === "category") {
        const navigation = reportNavigation(
          {
            openOccurrences: prepared.value.openOccurrences,
            history: prepared.value.history,
          },
          {
            period,
            baseDate: today,
            offset,
            dataType: "expenses",
            checkFutureData: true,
          },
          prepared.value.dateFacts,
        );
        const source = prepareCategoryReport(prepared.value, {
          range: navigation.range,
          locale: preferences.formatLocale,
          hiddenAccounts: hidden,
        });
        const display = {
          displayLevels: categoryChoices.displayLevels,
          showIndividualEvents: categoryChoices.showIndividualEvents,
          includeEventName: categoryChoices.includeEventName,
        };
        return {
          value: {
            navigation,
            cashflow: null,
            sankey: null,
            category: projectCategoryReport(source, display),
            colors: categoryChartColors(source, dark),
            balances: null,
            unresolved: null,
          },
          error: null,
        };
      }
      const navigation = reportBalanceNavigation(
        { period, baseDate: today, offset, forecastEnd: until },
        prepared.value.dateFacts,
      );
      const balances = reportBalancePeriod(prepared.value.balances, {
        range: navigation.range,
        locale: preferences.formatLocale,
        hiddenAccounts: hidden,
      });
      return {
        value: {
          navigation,
          balances,
          cashflow: null,
          sankey: null,
          category: null,
          colors: null,
          unresolved: null,
        },
        error: null,
      };
    } catch (error) {
      return { value: null, error };
    }
  }, [
    prepared.value,
    reportId,
    categoryChoices,
    unresolvedChoices,
    sankeyChoices,
    dark,
    period,
    today,
    offset,
    until,
    preferences.formatLocale,
    hidden,
  ]);
  const colors = useMemo(
    () =>
      new Map(
        prepared.value?.accounts.map((account, index) => [
          account.id,
          defaultAccountColor(index, dark),
        ]) ?? [],
      ),
    [prepared.value, dark],
  );
  const [inspect, setInspect] = useState<{
    focus: BalanceChartFocus;
    open: boolean;
  } | null>(null);
  const pendingInspect = useRef<string | null>(null);
  const error = prepared.error ?? selected.error ?? state.error;
  const balances = selected.value?.balances;
  const categoryReport = selected.value?.category;
  const cashflow = selected.value?.cashflow;
  const sankey = selected.value?.sankey;
  const sankeyChosen = sankey
    ? findCashflowNode(sankey.legend, sankeyKey)
    : null;
  const sankeyPointed = sankey
    ? findCashflowNode(sankey.legend, sankeyHover)
    : null;
  const cashflowChosen = cashflow
    ? findCashflowNode(cashflow.nodes, cashflowKey)
    : null;
  const cashflowPointed = cashflow
    ? findCashflowNode(cashflow.nodes, cashflowHover)
    : null;
  const unresolved = selected.value?.unresolved;
  const unresolvedChosen =
    unresolved?.bills.find((bill) => bill.key === unresolvedKey) ?? null;
  const categoryChosen = categoryReport
    ? findCategoryNode(categoryReport.nodes, categoryKey)
    : null;
  useEffect(() => {
    setSankeyKey(null);
    setSankeyHover(null);
    setCashflowKey(null);
    setCashflowHover(null);
    setCategoryKey(null);
    setCategoryHover(null);
    setUnresolvedKey(null);
    setUnresolvedHover(null);
  }, [reportId, period, offset]);
  useEffect(() => {
    if (unresolvedKey && !unresolvedChosen) setUnresolvedKey(null);
  }, [unresolvedKey, unresolvedChosen]);
  useEffect(() => {
    if (categoryKey && !categoryChosen) setCategoryKey(null);
  }, [categoryKey, categoryChosen]);
  useEffect(() => {
    if (cashflowKey && !cashflowChosen) setCashflowKey(null);
  }, [cashflowKey, cashflowChosen]);
  useEffect(() => {
    if (sankeyKey && !sankeyChosen) setSankeyKey(null);
  }, [sankeyKey, sankeyChosen]);
  const chosenGroup = categoryChosen ?? cashflowChosen ?? sankeyChosen;
  const navigation = selected.value?.navigation;
  const blocked =
    state.closed ||
    state.status !== "ready" ||
    state.recoveryError ||
    state.refreshing ||
    state.error !== null ||
    state.pending.length > 0 ||
    state.scopeRevision < state.latestRevision;
  const writable = state.permission === "owner" || state.permission === "edit";
  const chosenEvent =
    reportId === "unresolved-expenses"
      ? (unresolvedChosen?.row ?? null)
      : chosenGroup?.kind === "event"
        ? chosenGroup.events[0]!
        : null;
  const editors = useReportEditors({
    controller,
    store,
    accountStore,
    categoryStore,
    flowStore,
    currency,
    dark,
    forecast: prepared.value,
  });
  const {
    openOccurrence,
    openAccount,
    openCategoryNode,
    openResolution,
    createFlow,
  } = editors;
  const inspectRows = inspect
    ? (prepared.value?.rows.filter(
        (row) =>
          row.kind === "occurrence" &&
          row.payOnDate === inspect.focus.date &&
          (inspect.focus.accountId === null ||
            row.occurrence.accountId === inspect.focus.accountId ||
            row.occurrence.transferToAccountId === inspect.focus.accountId),
      ) ?? [])
    : [];
  return (
    <div className="page-layout reports-page">
      <Toolbar className="reports-toolbar">
        <IconButton
          ionIcon={barChartOutline}
          ariaLabel={t("reportSelect")}
          onClick={() => setReportPicker(true)}
        />
        <span className="eb-toolbar-title" role="heading" aria-level={2}>
          {t(reportLabels[reportId])}
        </span>
        {navigation && (
          <ReportPeriodNavigator
            title={DateUtils.formatCompactDateRange(
              navigation.range,
              preferences.formatLocale,
              preferences.dateFormat ?? "short",
            )}
            period={period}
            canPrevious={navigation.canNavigatePrevious}
            canNext={navigation.canNavigateNext}
            atToday={offset === 0}
            disabled={false}
            failure={
              preferenceFailure && (
                <PreferenceFailure retry={preferenceFailure.retry} />
              )
            }
            onPrevious={() => {
              setSelection({ reportId, period, until, offset: offset - 1 });
              focusChart(null);
            }}
            onNext={() => {
              setSelection({ reportId, period, until, offset: offset + 1 });
              focusChart(null);
            }}
            onToday={() => {
              setSelection({ reportId, period, until, offset: 0 });
              focusChart(null);
            }}
            onPeriod={(value) => {
              if (!savePreference((current) => ({ ...current, period: value })))
                return false;
              setSelection({ reportId, period: value, until, offset: 0 });
              focusChart(null);
              return true;
            }}
          />
        )}
        {(reportId === "category" ||
          reportId === "unresolved-expenses" ||
          reportId === "cashflow-bars" ||
          reportId === "cashflow-sankey") && (
          <div className="report-category-actions">
            <IconButton
              ionIcon={addOutline}
              ariaLabel={t("createFlow")}
              disabled={Boolean(blocked) || !writable}
              onClick={createFlow}
            />
            <IconButton
              ionIcon={walletOutline}
              ariaLabel={t("addTransaction")}
              disabled={
                Boolean(blocked) ||
                !writable ||
                chosenEvent?.kind !== "occurrence"
              }
              onClick={() => {
                if (chosenEvent?.kind === "occurrence")
                  openOccurrence(chosenEvent.key, true);
              }}
            />
            <IconButton
              ionIcon={checkmarkOutline}
              ariaLabel={t("resolveOccurrence")}
              disabled={
                Boolean(blocked) ||
                !writable ||
                chosenEvent?.kind !== "occurrence"
              }
              onClick={() => {
                openResolution(chosenEvent, "resolve");
              }}
            />
            <IconButton
              ionIcon={pencilOutline}
              ariaLabel={t("reportOpenSelection")}
              disabled={Boolean(blocked) || !(chosenGroup || unresolvedChosen)}
              onClick={() => {
                if (unresolvedChosen) openOccurrence(unresolvedChosen.key);
                else if (chosenGroup) openCategoryNode(chosenGroup);
              }}
            />
            <IconButton
              ionIcon={trashOutline}
              ariaLabel={t("reportDeleteSelection")}
              disabled={
                Boolean(blocked) ||
                !writable ||
                (reportId === "unresolved-expenses"
                  ? !unresolvedChosen
                  : !chosenGroup ||
                    (chosenGroup.kind === "event"
                      ? chosenEvent?.kind !== "occurrence"
                      : !chosenGroup.liveId))
              }
              onClick={() => {
                if (unresolvedChosen)
                  openResolution(unresolvedChosen.row, "skip");
                else if (chosenGroup) openCategoryNode(chosenGroup, true);
              }}
            />
          </div>
        )}
        <div className="eb-toolbar-right">
          <IconButton
            ionIcon={refreshOutline}
            ariaLabel={t("reportsRefresh")}
            disabled={state.refreshing || state.closed}
            onClick={() => {
              void request(store.refresh, { context: t("reportsRefresh") });
            }}
          />
          <IconButton
            ionIcon={optionsOutline}
            ariaLabel={t("reportSettings")}
            disabled={!prepared.value}
            onClick={() => setSettings(true)}
          />
        </div>
      </Toolbar>
      {convergence && <LiveStatus convergence={convergence} />}
      {state.recoveryError && (
        <div role="alert" className="budget-notice">
          <p>{t("budgetRecoveryError")}</p>
          <IonButton onClick={store.recover}>{t("retry")}</IonButton>
        </div>
      )}
      {state.pending
        .filter((value) => value.status === "uncertain")
        .map((value) => (
          <div role="status" className="budget-notice" key={value.requestId}>
            <p>{t("occurrenceUnconfirmed")}</p>
            <IonButton
              disabled={state.recoveryError}
              onClick={() => {
                if (value.operation === "occurrence.move")
                  navigate(`/budgets/${state.budgetId}/planner`);
                else
                  void request(() => store.retry(value.requestId), {
                    context: t("retry"),
                  });
              }}
            >
              {t(value.operation === "occurrence.move" ? "planner" : "retry")}
            </IonButton>
          </div>
        ))}
      {preferenceFailure && (
        <PreferenceFailure retry={preferenceFailure.retry} />
      )}
      {error && (
        <div role="alert" className="budget-notice">
          <p>{t(errorTranslationKey(error), { ns: "errors" })}</p>
          <IonButton
            disabled={state.refreshing}
            onClick={() => {
              void request(store.refresh, { context: t("reportsRefresh") });
            }}
          >
            {t("retry")}
          </IonButton>
        </div>
      )}
      {sankey ? (
        <ReportLayout
          className="report-layout-category"
          width={legend?.width ?? 400}
          height={legend?.height ?? 200}
          onSaveSize={(value) =>
            savePreference((current) => ({ ...current, legend: value }))
          }
          legend={
            <CashflowReportLegend
              report={{ nodes: sankey.legend, net: sankey.net }}
              variant="sankey"
              eventNames={{
                income: !sankey.levels.incomeItems,
                expense: !sankey.levels.expenseItems,
              }}
              currency={currency}
              locale={preferences.formatLocale}
              fontScale={preferences.fontScale ?? 1}
              dark={dark}
              selected={sankeyChosen}
              hovered={sankeyPointed}
              onSelect={(node) => setSankeyKey(node?.key ?? null)}
              onHover={setSankeyHover}
              onOpen={openCategoryNode}
            />
          }
        >
          <SankeyReportChart
            report={sankey}
            preferences={sankeyChoices}
            currency={currency}
            locale={preferences.formatLocale}
            dark={dark}
            fontScale={preferences.fontScale ?? 1}
            zoom={zoom.level}
            selected={sankeyChosen}
            hovered={sankeyPointed}
            onSelect={setSankeyKey}
            onHover={setSankeyHover}
            onOpen={openCategoryNode}
            onScrollContainer={zoom.attach}
          />
        </ReportLayout>
      ) : cashflow ? (
        <ReportLayout
          className="report-layout-category"
          width={legend?.width ?? 400}
          height={legend?.height ?? 200}
          onSaveSize={(value) =>
            savePreference((current) => ({ ...current, legend: value }))
          }
          legend={
            <CashflowReportLegend
              report={cashflow}
              currency={currency}
              locale={preferences.formatLocale}
              fontScale={preferences.fontScale ?? 1}
              dark={dark}
              selected={cashflowChosen}
              hovered={cashflowPointed}
              onSelect={(node) => setCashflowKey(node?.key ?? null)}
              onHover={setCashflowHover}
              onOpen={openCategoryNode}
            />
          }
        >
          <CashflowReportChart
            dateFormat={preferences.dateFormat ?? "short"}
            report={cashflow}
            normalize={cashflowChoices.normalizeBarHeights ?? true}
            showTrend={cashflowChoices.showTrendLine ?? true}
            currency={currency}
            locale={preferences.formatLocale}
            dark={dark}
            fontScale={preferences.fontScale ?? 1}
            zoom={zoom.level}
            selected={cashflowChosen}
            hovered={cashflowPointed}
            onSelect={setCashflowKey}
            onHover={setCashflowHover}
            onOpen={editors.openReportEvent}
            onScrollContainer={zoom.attach}
          />
        </ReportLayout>
      ) : unresolved ? (
        <ReportLayout
          className="report-layout-category"
          width={legend?.width ?? 400}
          height={legend?.height ?? 200}
          onSaveSize={(value) =>
            savePreference((current) => ({ ...current, legend: value }))
          }
          legend={
            <UnresolvedReportLegend
              report={unresolved}
              currency={currency}
              locale={preferences.formatLocale}
              fontScale={preferences.fontScale ?? 1}
              dark={dark}
              selected={unresolvedKey}
              hovered={unresolvedHover}
              onSelect={setUnresolvedKey}
              onHover={setUnresolvedHover}
              onOpen={openOccurrence}
              onOpenAccount={openAccount}
            />
          }
        >
          <UnresolvedReportChart
            dateFormat={preferences.dateFormat ?? "short"}
            report={unresolved}
            normalize={unresolvedChoices.normalizeBarHeights ?? true}
            current={offset === 0}
            currency={currency}
            locale={preferences.formatLocale}
            fontScale={preferences.fontScale ?? 1}
            zoom={zoom.level}
            selected={unresolvedKey}
            hovered={unresolvedHover}
            onSelect={setUnresolvedKey}
            onHover={setUnresolvedHover}
            onOpen={openOccurrence}
            onScrollContainer={zoom.attach}
          />
        </ReportLayout>
      ) : categoryReport && selected.value?.colors ? (
        <ReportLayout
          className="report-layout-category"
          width={legend?.width ?? 400}
          height={legend?.height ?? 200}
          onSaveSize={(value) =>
            savePreference((current) => ({ ...current, legend: value }))
          }
          legend={
            <CategoryReportLegend
              fontScale={preferences.fontScale ?? 1}
              report={categoryReport}
              colors={selected.value.colors}
              currency={currency}
              locale={preferences.formatLocale}
              selected={categoryChosen}
              hovered={categoryHover}
              onHover={setCategoryHover}
              onSelect={(node) =>
                setCategoryKey(node.key === categoryKey ? null : node.key)
              }
              onOpen={openCategoryNode}
            />
          }
        >
          <CategoryReportChart
            dateFormat={preferences.dateFormat ?? "short"}
            fontScale={preferences.fontScale ?? 1}
            report={categoryReport}
            colors={selected.value.colors}
            currency={currency}
            locale={preferences.formatLocale}
            dark={dark}
            zoom={zoom.level}
            selected={categoryChosen}
            hovered={categoryHover}
            onHover={setCategoryHover}
            onSelect={(node) =>
              setCategoryKey(node.key === categoryKey ? null : node.key)
            }
            onOpen={openCategoryNode}
            onClear={() => {
              setCategoryKey(null);
              setCategoryHover(null);
            }}
            onScrollContainer={zoom.attach}
          />
        </ReportLayout>
      ) : balances && prepared.value ? (
        <ReportLayout
          width={legend?.width ?? 400}
          height={legend?.height ?? 200}
          onSaveSize={(value) =>
            savePreference((current) => ({ ...current, legend: value }))
          }
          legend={
            <AccountBalanceLegend
              dateFormat={preferences.dateFormat ?? "short"}
              period={balances}
              accounts={prepared.value.accounts}
              colors={colors}
              currency={currency}
              locale={preferences.formatLocale}
              blocked={Boolean(blocked)}
              onFocus={focusChart}
              onOpenAccount={openAccount}
              onOpenOccurrence={openOccurrence}
            />
          }
        >
          <AccountBalanceChart
            dateFormat={preferences.dateFormat ?? "short"}
            period={balances}
            hasAccounts={prepared.value.accounts.length > 0}
            currency={currency}
            locale={preferences.formatLocale}
            colors={colors}
            zoom={zoom.level}
            onScrollContainer={zoom.attach}
            focus={focus}
            onFocus={focusChart}
            onInspect={(value) => {
              pendingInspect.current = null;
              setInspect({ focus: value, open: true });
            }}
          />
        </ReportLayout>
      ) : (
        !error && <DelayedSpinner inline message={t("reportsOpening")} />
      )}
      <StandardModalLayout
        isOpen={reportPicker}
        title={t("reportSelect")}
        onClose={() => {
          setReportPicker(false);
          const value = pendingReport.current;
          pendingReport.current = null;
          if (value) navigate(`/budgets/${state.budgetId}/reports/${value}`);
        }}
      >
        {preferenceFailure && (
          <PreferenceFailure retry={preferenceFailure.retry} />
        )}
        <IonList>
          {(
            [
              "account-balance",
              "category",
              "unresolved-expenses",
              "cashflow-bars",
              "cashflow-sankey",
            ] as const
          ).map((value) => (
            <IonItem
              key={value}
              button
              onClick={() => {
                savePreference(
                  (current) => ({ ...current, report: value }),
                  () => {
                    pendingReport.current = value;
                    setReportPicker(false);
                  },
                );
              }}
            >
              <IonLabel>{t(reportLabels[value])}</IonLabel>
            </IonItem>
          ))}
        </IonList>
      </StandardModalLayout>
      <StandardModalLayout
        isOpen={settings}
        title={t(
          sankey
            ? "reportSankeySettings"
            : cashflow
              ? "reportCashflowSettings"
              : "reportSettings",
        )}
        onClose={() => setSettings(false)}
      >
        {preferenceFailure && (
          <PreferenceFailure retry={preferenceFailure.retry} />
        )}
        <div className="report-zoom-controls">
          <IconButton
            ionIcon={removeOutline}
            ariaLabel={t("reportZoomOut")}
            disabled={zoom.level <= 0.5}
            onClick={() => zoom.change(zoom.level - 0.25)}
          />
          <IonButton disabled={zoom.level === 1} onClick={zoom.reset}>
            {t("reportResetZoom")}
          </IonButton>
          <IconButton
            ionIcon={addOutline}
            ariaLabel={t("reportZoomIn")}
            disabled={zoom.level >= 3}
            onClick={() => zoom.change(zoom.level + 0.25)}
          />
        </div>
        {sankey && (
          <SankeyReportSettings
            preferences={sankeyChoices}
            report={sankey}
            locale={preferences.formatLocale}
            onChange={(change) =>
              savePreference((current) => ({
                ...current,
                sankey: change(current.sankey ?? {}),
              }))
            }
          />
        )}
        {categoryReport && (
          <IonList>
            {(
              [
                ["accounts", "reportShowAccounts"],
                ["categories", "reportShowCategories"],
                ["subcategories", "reportShowSubcategories"],
                ["items", "reportShowFlows"],
              ] as const
            ).map(([key, label]) => (
              <IonItem key={key}>
                <IonCheckbox
                  checked={categoryReport.levels[key]}
                  onIonChange={(event) => {
                    const value = event.detail.checked;
                    savePreference((current) => ({
                      ...current,
                      category: {
                        ...current.category,
                        displayLevels: {
                          ...current.category?.displayLevels,
                          [key]: value,
                        },
                      },
                    }));
                  }}
                >
                  {t(label)}
                </IonCheckbox>
              </IonItem>
            ))}
            {(
              [
                ["showIndividualEvents", "reportShowEvents"],
                ["includeEventName", "reportIncludeEventName"],
              ] as const
            ).map(([key, label]) => (
              <IonItem key={key}>
                <IonCheckbox
                  checked={categoryReport[key]}
                  onIonChange={(event) => {
                    const value = event.detail.checked;
                    savePreference((current) => ({
                      ...current,
                      category: { ...current.category, [key]: value },
                    }));
                  }}
                >
                  {t(label)}
                </IonCheckbox>
              </IonItem>
            ))}
            <IonButton
              onClick={() =>
                savePreference((current) => ({ ...current, category: {} }))
              }
            >
              {t("reportResetCategory")}
            </IonButton>
          </IonList>
        )}
        {cashflow && (
          <IonList>
            <IonItem>
              <IonCheckbox
                checked={cashflowChoices.showTrendLine ?? true}
                onIonChange={(event) => {
                  const value = event.detail.checked;
                  savePreference((current) => ({
                    ...current,
                    cashFlowBars: {
                      ...current.cashFlowBars,
                      showTrendLine: value,
                    },
                  }));
                }}
              >
                {t("reportTrendLine")}
              </IonCheckbox>
            </IonItem>
            <IonItem>
              <IonCheckbox
                checked={cashflowChoices.normalizeBarHeights ?? true}
                onIonChange={(event) => {
                  const value = event.detail.checked;
                  savePreference((current) => ({
                    ...current,
                    cashFlowBars: {
                      ...current.cashFlowBars,
                      normalizeBarHeights: value,
                    },
                  }));
                }}
              >
                {t("reportNormalizeHeights")}
              </IonCheckbox>
            </IonItem>
            <p>{t("reportNormalizeExplanation")}</p>
          </IonList>
        )}
        {unresolved && (
          <IonList>
            <IonItem>
              <IonCheckbox
                checked={unresolvedChoices.showDateRangeExpenses ?? false}
                onIonChange={(event) => {
                  const value = event.detail.checked;
                  savePreference((current) => ({
                    ...current,
                    unresolvedExpenses: {
                      ...current.unresolvedExpenses,
                      showDateRangeExpenses: value,
                    },
                  }));
                }}
              >
                {t("reportShowDateRangeExpenses")}
              </IonCheckbox>
            </IonItem>
            <IonItem>
              <IonCheckbox
                checked={unresolvedChoices.normalizeBarHeights ?? true}
                onIonChange={(event) => {
                  const value = event.detail.checked;
                  savePreference((current) => ({
                    ...current,
                    unresolvedExpenses: {
                      ...current.unresolvedExpenses,
                      normalizeBarHeights: value,
                    },
                  }));
                }}
              >
                {t("reportNormalizeHeights")}
              </IonCheckbox>
            </IonItem>
            <p>{t("reportNormalizeExplanation")}</p>
          </IonList>
        )}
        <h3>{t("reportVisibleAccounts")}</h3>
        <IonList>
          {prepared.value?.accounts.map((row) => (
            <IonItem key={row.id}>
              <IonCheckbox
                checked={
                  !hidden.some(
                    (value) =>
                      value.kind === "account" &&
                      value.budgetId === row.budgetId &&
                      value.accountId === row.id,
                  )
                }
                onIonChange={(event) => {
                  const visible = event.detail.checked;
                  savePreference((current) => ({
                    ...current,
                    [settingKey]: {
                      ...current[settingKey],
                      hiddenAccounts: [
                        ...(current[settingKey]?.hiddenAccounts ?? []).filter(
                          (value) =>
                            value.budgetId !== row.budgetId ||
                            value.accountId !== row.id,
                        ),
                        ...(visible
                          ? []
                          : [
                              {
                                kind: "account" as const,
                                budgetId: row.budgetId,
                                accountId: row.id,
                              },
                            ]),
                      ],
                    },
                  }));
                }}
              >
                {row.name}
              </IonCheckbox>
            </IonItem>
          ))}
        </IonList>
      </StandardModalLayout>
      {inspect && (
        <StandardModalLayout
          isOpen={inspect.open}
          title={t("reportEventsOn", {
            date: DateUtils.formatDate(
              inspect.focus.date,
              preferences.formatLocale,
              preferences.dateFormat ?? "short",
            ),
          })}
          onClose={() => {
            setInspect(null);
            const key = pendingInspect.current;
            pendingInspect.current = null;
            if (key) openOccurrence(key);
          }}
        >
          {inspectRows.length === 0 ? (
            <p>{t("reportNoEvents")}</p>
          ) : (
            <IonList>
              {inspectRows.map((row) => (
                <IonItem
                  key={row.key}
                  button
                  disabled={blocked}
                  onClick={() => {
                    pendingInspect.current = row.key;
                    setInspect({ ...inspect, open: false });
                  }}
                >
                  <IonLabel>{row.name}</IonLabel>
                </IonItem>
              ))}
            </IonList>
          )}
        </StandardModalLayout>
      )}
      {editors.dialogs}
    </div>
  );
}
