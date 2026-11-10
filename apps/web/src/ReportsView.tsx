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
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  prepareReportForecast,
  reportBalanceNavigation,
  reportBalancePeriod,
  plannerForecastEnd,
  defaultAccountColor,
  transactionFormBaseline,
  budgetOccurrencesSchema,
  plannerPeriodUnits,
  errorTranslationKey,
  platformError,
  type BrowserSession,
  type BudgetOccurrenceCollection,
  type AccountCollection,
  type CategoryCollection,
  type FlowCollection,
  type CollectionConvergence,
  type SavedChartPreferences,
  type AccountEntity,
  type FlowEntity,
  type BudgetOccurrences,
  type TransactionFormBaseline,
  type PlannerOccurrenceRow,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { useNavigation } from "./useNavigation.js";
import { Toolbar } from "./components/Toolbar.js";
import { IconButton } from "./components/IconButton.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { AccountFormDialog } from "./AccountFormDialog.js";
import { FlowFormDialog } from "./FlowFormDialog.js";
import { OccurrenceFormDialog } from "./OccurrenceFormDialog.js";
import { ReportPeriodNavigator } from "./reports/ReportPeriodNavigator.js";
import { ReportLayout } from "./reports/ReportLayout.js";
import { AccountBalanceLegend } from "./reports/AccountBalanceLegend.js";
import {
  AccountBalanceChart,
  type BalanceChartFocus,
} from "./reports/AccountBalanceChart.js";
import "./ReportsView.scss";
import { useReportZoom } from "./reports/useReportZoom.js";

type ChartChoices = Extract<SavedChartPreferences, { version: 1 }>;
const noHidden = Object.freeze([]);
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
  const period =
    "period" in saved ? (saved.period ?? "payperiod") : "payperiod";
  const hidden =
    "accountBalance" in saved
      ? (saved.accountBalance?.hiddenAccounts ?? noHidden)
      : noHidden;
  const legend = "legend" in saved ? saved.legend : undefined;
  const planner = preferences.plannerPreferences ?? {};
  const until = plannerForecastEnd(
    today,
    "forecastYears" in planner ? (planner.forecastYears ?? 1) : 1,
  );
  const [selection, setSelection] = useState({ period, until, offset: 0 });
  const offset =
    selection.period === period && selection.until === until
      ? selection.offset
      : 0;
  const [settings, setSettings] = useState(false);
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
  ): boolean => {
    try {
      const current = session.getPreferences().chartPreferences ?? {};
      session.saveChartPreferences(change({ ...current, version: 1 }));
      setPreferenceFailure(null);
      return true;
    } catch {
      setPreferenceFailure({
        retry: () => {
          savePreference(change);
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
      const navigation = reportBalanceNavigation(
        { period, baseDate: today, offset, forecastEnd: until },
        prepared.value.dateFacts,
      );
      const balances = reportBalancePeriod(prepared.value.balances, {
        range: navigation.range,
        locale: preferences.formatLocale,
        hiddenAccounts: hidden,
      });
      return { value: { navigation, balances }, error: null };
    } catch (error) {
      return { value: null, error };
    }
  }, [
    prepared.value,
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
  const [account, setAccount] = useState<Readonly<AccountEntity> | null>(null);
  const [flow, setFlow] = useState<Readonly<FlowEntity> | null>(null);
  const [parentFlowId, setParentFlowId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    original: BudgetOccurrences;
    transactions: TransactionFormBaseline;
    period: PlannerOccurrenceRow["badgePeriod"];
  } | null>(null);
  const [inspect, setInspect] = useState<{
    focus: BalanceChartFocus;
    open: boolean;
  } | null>(null);
  const pendingInspect = useRef<string | null>(null);
  const [editorClosed, setEditorClosed] = useState(0);
  useEffect(() => {
    if (editorClosed === 0) return;
    const frame = requestAnimationFrame(() => {
      void request(store.refresh, { context: t("reportsRefresh") });
    });
    return () => cancelAnimationFrame(frame);
  }, [editorClosed, request, store, t]);
  const blocked =
    state.closed ||
    state.status !== "ready" ||
    state.recoveryError ||
    state.refreshing ||
    state.error !== null ||
    state.pending.length > 0 ||
    state.scopeRevision < state.latestRevision;
  const openOccurrence = (key: string) => {
    if (blocked) return;
    void request(
      async () => {
        const current = store.getSnapshot();
        if (current.closed || current.permission === null)
          throw platformError("denied");
        if (
          current.refreshing ||
          current.error ||
          current.recoveryError ||
          current.pending.length ||
          current.scopeRevision < current.latestRevision
        )
          throw platformError("retry_later");
        const row = prepared.value?.rows.find(
          (value) => value.kind === "occurrence" && value.key === key,
        );
        if (!row || row.kind !== "occurrence") throw platformError("not_found");
        const original = budgetOccurrencesSchema.parse(current.data),
          occurrence = row.occurrence;
        const transactions = transactionFormBaseline(original, {
          budgetId: current.budgetId,
          flowId: occurrence.flowId,
          scheduleId: occurrence.scheduleId,
          position: occurrence.position,
          dueDate: occurrence.dueDate,
        });
        const days = occurrence.period
          ? DateUtils.getDaysDifference(
              occurrence.period.end,
              occurrence.period.start,
            ) + 1
          : 0;
        setEditing({
          original,
          transactions,
          period: days > 1 ? plannerPeriodUnits(days) : null,
        });
      },
      {
        context: t(
          state.permission === "view" ? "viewOccurrence" : "editOccurrence",
        ),
      },
    );
  };
  const openAccount = (id: string) => {
    const current = accountStore.getSnapshot();
    if (
      current.closed ||
      current.permission === null ||
      current.recoveryError ||
      current.pending.length
    )
      return;
    const row = current.confirmed.find((value) => value.id === id);
    if (row) setAccount(row);
  };
  useEffect(() => {
    if (!parentFlowId || editing) return;
    const frame = requestAnimationFrame(() => {
      const current = flowStore.getSnapshot();
      if (
        !current.closed &&
        current.permission !== null &&
        !current.recoveryError &&
        !current.pending.length
      ) {
        const row = current.confirmed.find(
          (value) => value.id === parentFlowId,
        );
        if (row) setFlow(row);
      }
      setParentFlowId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [parentFlowId, editing, flowStore]);
  const error = prepared.error ?? selected.error ?? state.error;
  const balances = selected.value?.balances;
  const navigation = selected.value?.navigation;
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
        <span className="eb-toolbar-title" role="heading" aria-level={2}>
          {t("reportAccountBalances")}
        </span>
        {navigation && (
          <ReportPeriodNavigator
            title={DateUtils.formatCompactDateRange(
              navigation.range,
              preferences.formatLocale,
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
              setSelection({ period, until, offset: offset - 1 });
              focusChart(null);
            }}
            onNext={() => {
              setSelection({ period, until, offset: offset + 1 });
              focusChart(null);
            }}
            onToday={() => {
              setSelection({ period, until, offset: 0 });
              focusChart(null);
            }}
            onPeriod={(value) => {
              if (!savePreference((current) => ({ ...current, period: value })))
                return false;
              setSelection({ period: value, until, offset: 0 });
              focusChart(null);
              return true;
            }}
          />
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
      {balances && prepared.value ? (
        <ReportLayout
          width={legend?.width ?? 400}
          height={legend?.height ?? 200}
          onSaveSize={(value) =>
            savePreference((current) => ({ ...current, legend: value }))
          }
          legend={
            <AccountBalanceLegend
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
        isOpen={settings}
        title={t("reportSettings")}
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
                    accountBalance: {
                      ...current.accountBalance,
                      hiddenAccounts: [
                        ...(
                          current.accountBalance?.hiddenAccounts ?? []
                        ).filter(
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
      {account && (
        <AccountFormDialog
          store={accountStore}
          account={account}
          currency={currency}
          onClose={() => {
            setAccount(null);
            setEditorClosed((value) => value + 1);
          }}
        />
      )}
      {flow && (
        <FlowFormDialog
          controller={controller}
          store={flowStore}
          accountStore={accountStore}
          categoryStore={categoryStore}
          flow={flow}
          currency={currency}
          dark={dark}
          onClose={() => {
            setFlow(null);
            setEditorClosed((value) => value + 1);
          }}
        />
      )}
      {editing && (
        <OccurrenceFormDialog
          store={store}
          baseline={editing.transactions.occurrence}
          original={editing.original}
          transactionBaseline={editing.transactions}
          period={editing.period}
          currency={currency}
          onClose={() => {
            setEditing(null);
            setEditorClosed((value) => value + 1);
          }}
          onParent={() =>
            setParentFlowId(editing.transactions.occurrence.flowId)
          }
        />
      )}
    </div>
  );
}
