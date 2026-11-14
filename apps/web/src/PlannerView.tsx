import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton, IonItem, IonLabel, IonList } from "@ionic/react";
import {
  addOutline,
  calendarOutline,
  gridOutline,
  optionsOutline,
  pencilOutline,
  refreshOutline,
  timeOutline,
  chevronBackOutline,
  chevronForwardOutline,
  todayOutline,
  checkmarkOutline,
  trashOutline,
  moveOutline,
  downloadOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import {
  DateUtils,
  createPlannerView,
  filterPlannerRows,
  plannerForecastEnd,
  plannerHeaderGroups,
  readPlannerRoute,
  resolvePlannerViewMode,
  plannerViewPath,
  advancePlannerNavigation,
  budgetOccurrencesSchema,
  transactionFormBaseline,
  occurrenceResolutionContext,
  occurrenceTransactionPrefill,
  platformError,
  plannerGridMoveTarget,
  plannerReportTable,
  type ReportExportInput,
  type ReportExportSetup,
  type TransactionFormDraft,
  type TransactionFormBaseline,
  type BudgetOccurrences,
  type OccurrenceFormBaseline,
  type PlannerOccurrenceRow,
  type PlannerNavigationMemory,
  type PlannerFocusRequest,
  errorTranslationKey,
  type BudgetOccurrenceCollection,
  type AccountCollection,
  type AccountEntity,
  type CategoryCollection,
  type FlowCollection,
  type FlowEntity,
  type BrowserSession,
  type CollectionConvergence,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { useNavigation } from "./useNavigation.js";
import {
  OverflowToolbar,
  type ToolbarItem,
} from "./components/OverflowToolbar.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { Icon } from "./components/Icon.js";
import { DatePicker } from "./components/DatePicker.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { AccountFormDialog } from "./AccountFormDialog.js";
import { FlowFormDialog } from "./FlowFormDialog.js";
import { OccurrenceResolutionAction } from "./OccurrenceResolutionAction.js";
import { OccurrenceFormDialog } from "./OccurrenceFormDialog.js";
import type { PlannerCalendarHandle } from "./planner/PlannerCalendar.js";
import { usePlannerMoves } from "./planner/usePlannerMoves.js";
import { PlannerMoveDialog } from "./planner/PlannerMoveDialog.js";
import { ReportExportDialog } from "./ReportExportDialog.js";
import { plannerHeaderLabel } from "./domain-labels.js";
import "./planner/PlannerPage.scss";
const PlannerGrid = lazy(() => import("./grid/PlannerGrid.js"));
const PlannerCalendar = lazy(() => import("./planner/PlannerCalendar.js"));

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

export function PlannerView({
  controller,
  store,
  accountStore,
  categoryStore,
  flowStore,
  currency,
  query,
  convergence,
  createReport,
  onFilteredCount,
}: {
  controller: BrowserSession;
  store: BudgetOccurrenceCollection;
  accountStore: AccountCollection;
  categoryStore: CategoryCollection;
  flowStore: FlowCollection;
  currency: string;
  query: string;
  convergence: CollectionConvergence | null;
  createReport?: (() => ReportExportSetup) | undefined;
  onFilteredCount(count: number): void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const flows = useSyncExternalStore(
    flowStore.subscribe,
    flowStore.getSnapshot,
  );
  const accounts = useSyncExternalStore(
    accountStore.subscribe,
    accountStore.getSnapshot,
  );
  const [accountDialog, setAccountDialog] =
    useState<Readonly<AccountEntity> | null>(null);
  const openAccount = useCallback(
    (id: string) => {
      const current = accountStore.getSnapshot();
      if (
        current.closed ||
        current.permission === null ||
        current.recoveryError ||
        current.pending.length
      )
        return;
      const account = current.confirmed.find((row) => row.id === id);
      if (account) setAccountDialog(account);
    },
    [accountStore],
  );
  const { session, preferences } = useLocaleSession();
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const location = useLocation();
  const { navigate } = useNavigation();
  const [today, setToday] = useState(() =>
    DateUtils.toDateOnlyString(new Date(), session.timeZone),
  );
  const saved = preferences.plannerPreferences ?? {};
  const mode = resolvePlannerViewMode(
    readPlannerRoute(location.pathname)?.viewMode,
    saved,
  );
  const years = "forecastYears" in saved ? (saved.forecastYears ?? 1) : 1;
  const grouping = plannerHeaderGroups[preferences.plannerHeaderType ?? 1]!;
  const [preferenceFailure, setPreferenceFailure] = useState<{
    retry(): void;
  } | null>(null);
  function persistChoice(action: () => void) {
    try {
      action();
      setPreferenceFailure(null);
      return true;
    } catch {
      setPreferenceFailure({
        retry: () => {
          persistChoice(action);
        },
      });
      return false;
    }
  }
  const [selected, setSelected] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [focus, setFocus] = useState<PlannerFocusRequest | null>(null);
  const navigationMemory = useRef<PlannerNavigationMemory>({
    search: null,
    applied: false,
    mode: null,
    focusPending: false,
  });
  const [settings, setSettings] = useState<
    "forecast" | "grid" | "calendar" | null
  >(null);
  const [title, setTitle] = useState("");
  const [calendarView, setCalendarView] = useState<
    "dayGridMonth" | "dayGridWeek" | "dayGridDay"
  >("dayGridMonth");
  const maxEvents =
    preferences.maxEventsPerDay === undefined ? 5 : preferences.maxEventsPerDay;
  const [calendarDate, setCalendarDate] = useState(today);
  const [dialog, setDialog] = useState<{
    flow: Readonly<FlowEntity> | null;
  } | null>(null);
  const [editorClosed, setEditorClosed] = useState(0);
  const [occurrenceDialog, setOccurrenceDialog] = useState<{
    baseline: OccurrenceFormBaseline;
    original: BudgetOccurrences;
    transactions: TransactionFormBaseline;
    prefill?: TransactionFormDraft | null;
    period: PlannerOccurrenceRow["badgePeriod"];
  } | null>(null);
  const [resolution, setResolution] = useState<{
    original: BudgetOccurrences;
    context: ReturnType<typeof occurrenceResolutionContext>;
    period: PlannerOccurrenceRow["badgePeriod"];
    action: "resolve" | "skip";
  } | null>(null);
  useEffect(() => {
    if (editorClosed === 0) return;
    // Reconcile after React and Ionic finish removing the dismissed overlay.
    const frame = requestAnimationFrame(() => {
      void request(store.refresh, { context: t("plannerRefresh") });
    });
    return () => cancelAnimationFrame(frame);
  }, [editorClosed, request, store, t]);
  const calendar = useRef<PlannerCalendarHandle>(null);
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("ion-palette-dark"),
  );
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setDark(root.classList.contains("ion-palette-dark")),
    );
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    const updateDay = () =>
      setToday(DateUtils.toDateOnlyString(new Date(), session.timeZone));
    document.addEventListener("visibilitychange", updateDay);
    const timer = setInterval(updateDay, 60_000);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", updateDay);
      clearInterval(timer);
    };
  }, [session.timeZone]);
  const projection = useMemo(() => {
    try {
      return {
        view: state.presentation
          ? createPlannerView(
              state.presentation,
              {
                from: null,
                until: plannerForecastEnd(today, years),
                locale: preferences.formatLocale,
              },
              grouping,
              preferences.dateFormat ?? "short",
            )
          : null,
        error: null,
      };
    } catch (error) {
      return { view: null, error };
    }
  }, [
    state.presentation,
    today,
    years,
    preferences.formatLocale,
    preferences.dateFormat,
    grouping,
  ]);
  const rows = useMemo(
    () =>
      filterPlannerRows(
        projection.view?.rows ?? [],
        query,
        preferences.formatLocale,
      ),
    [projection.view, query, preferences.formatLocale],
  );
  const events = useMemo(
    () => rows.filter((row) => row.kind === "occurrence"),
    [rows],
  );
  const chosen = events.find((row) => row.id === selected);
  const movement = usePlannerMoves(
    store,
    state.data,
    preferences.formatLocale,
    (target) => {
      setSelected(target.eventId);
      setFocus((prior) => ({
        id: target.eventId,
        date: target.payOnDate,
        revision: (prior?.revision ?? 0) + 1,
      }));
    },
  );
  useEffect(() => {
    const next = advancePlannerNavigation(navigationMemory.current, {
      search: location.search,
      mode,
      ready: state.status === "ready" && projection.error === null,
      selected,
      rows:
        projection.view?.rows.filter((row) => row.kind === "occurrence") ?? [],
    });
    navigationMemory.current = next.memory;
    const target = next.focus;
    if (!target) return;
    setSelected(target.id);
    setFocus((prior) => ({ ...target, revision: (prior?.revision ?? 0) + 1 }));
  }, [location.search, mode, state.status, projection, selected]);
  useEffect(() => {
    onFilteredCount(query.trim() ? events.length : 0);
  }, [query, events.length, onFilteredCount]);
  const blocked =
    state.status !== "ready" ||
    flows.closed ||
    flows.permission === null ||
    flows.recoveryError ||
    flows.pending.length > 0;
  const writable = flows.permission === "owner" || flows.permission === "edit";
  const openFlow = (id: string) => {
    const flow = flowStore.getSnapshot().confirmed.find((row) => row.id === id);
    if (flow && !blocked) setDialog({ flow });
  };
  const occurrenceBlocked =
    movement.review !== null ||
    resolution !== null ||
    state.closed ||
    state.status !== "ready" ||
    state.recoveryError ||
    state.pending.length > 0 ||
    state.scopeRevision < state.latestRevision;
  const resolutionBlocked =
    occurrenceBlocked || state.refreshing || state.error !== null;
  const reportBlocked =
    resolutionBlocked ||
    state.permission === null ||
    !projection.view ||
    projection.error !== null;
  function captureReport(kind: "csv" | "xlsx"): ReportExportInput {
    const current = store.getSnapshot();
    if (current.permission === null) throw platformError("denied");
    if (reportBlocked || current !== state || !projection.view)
      throw platformError("retry_later");
    const table = plannerReportTable({
      budgetId: current.budgetId,
      title: t("planner"),
      currency,
      formatLocale: preferences.formatLocale,
      preferences: saved,
      view: { accounts: projection.view.accounts, rows },
      labels: {
        columns: {
          type: t("categoryTypeField"),
          category: t("gridCategory"),
          name: t("flowName"),
          account: t("gridAccount"),
          amount: t("scheduleAmount"),
          due: t("plannerDue"),
          status: t("plannerPaid"),
          automatic: t("flowAutoPay"),
        },
        directions: {
          income: t("categoryIncome"),
          expense: t("categoryExpense"),
          transfer: t("categoryTransfer"),
        },
        yes: t("reportExportYes"),
        no: t("reportExportNo"),
        paid: t("plannerPaid"),
        group: (grouping, start) =>
          plannerHeaderLabel(
            grouping,
            start,
            t,
            preferences.formatLocale,
            preferences.dateFormat ?? "short",
          ),
      },
    });
    const captured = {
      budgetId: current.budgetId,
      scopeRevision: current.scopeRevision,
      table,
    };
    return kind === "csv"
      ? { ...captured, kind }
      : {
          ...captured,
          kind,
          labels: {
            worksheet: t("planner"),
            income: t("categoryIncomeGroup"),
            expense: t("categoryExpenseGroup"),
            difference: t("reportExportDifference"),
          },
        };
  }
  const occurrenceWritable =
    state.permission === "owner" || state.permission === "edit";
  const openOccurrence = (id: string) => {
    if (occurrenceBlocked) return;
    const row = projection.view?.occurrences.find((value) => value.id === id);
    if (!row) return;
    void request(
      async () => {
        const current = store.getSnapshot();
        const occurrence = row.occurrence;
        const original = budgetOccurrencesSchema.parse(current.data);
        const transactions = transactionFormBaseline(original, {
          budgetId: current.budgetId,
          flowId: occurrence.flowId,
          scheduleId: occurrence.scheduleId,
          position: occurrence.position,
          dueDate: occurrence.dueDate,
        });
        setOccurrenceDialog({
          baseline: transactions.occurrence,
          original,
          transactions,
          period: row.badgePeriod,
        });
      },
      { context: t(occurrenceWritable ? "editOccurrence" : "viewOccurrence") },
    );
  };
  const openResolution = (action: "resolve" | "skip") => {
    if (!chosen || resolutionBlocked || !occurrenceWritable) return;
    const row = projection.view?.occurrences.find(
      (value) => value.id === chosen.id,
    );
    if (!row) return;
    void request(
      async () => {
        const current = store.getSnapshot();
        if (
          current.closed ||
          (current.permission !== "owner" && current.permission !== "edit")
        )
          throw platformError("denied");
        if (
          current.refreshing ||
          current.error ||
          current.recoveryError ||
          current.pending.length ||
          current.scopeRevision < current.latestRevision
        )
          throw platformError("retry_later");
        const original = budgetOccurrencesSchema.parse(current.data);
        const target = row.occurrence;
        const context = occurrenceResolutionContext(original, {
          budgetId: current.budgetId,
          flowId: target.flowId,
          scheduleId: target.scheduleId,
          position: target.position,
          dueDate: target.dueDate,
        });
        setResolution({ original, context, period: row.badgePeriod, action });
      },
      {
        context: t(
          action === "resolve" ? "resolveOccurrence" : "deleteOccurrence",
        ),
      },
    );
  };
  const changeMode = () => {
    const next = mode === "grid" ? "calendar" : "grid";
    persistChoice(() => {
      session.savePlannerPreferences({
        ...session.getPreferences().plannerPreferences,
        version: 1,
        viewMode: next,
      });
      navigate(plannerViewPath(state.budgetId, next), true);
    });
  };
  const left: ToolbarItem[] = [
    {
      id: "view",
      ionIcon: mode === "grid" ? calendarOutline : gridOutline,
      label: t(mode === "grid" ? "plannerCalendarView" : "plannerGridView"),
      disabled: false,
      onClick: changeMode,
    },
    {
      id: "forecast",
      ionIcon: timeOutline,
      label: t("plannerForecastYears", { count: years }),
      disabled: false,
      onClick: () => setSettings("forecast"),
    },
    {
      id: "settings",
      ionIcon: optionsOutline,
      label: t(mode === "grid" ? "gridSettings" : "plannerCalendarOptions"),
      disabled: false,
      onClick: () => setSettings(mode === "grid" ? "grid" : "calendar"),
    },
    {
      id: "refresh",
      ionIcon: refreshOutline,
      label: t("plannerRefresh"),
      disabled: state.refreshing,
      onClick: () => {
        void request(store.refresh, { context: t("plannerRefresh") });
      },
    },
  ];
  if (mode === "calendar")
    left.push(
      {
        id: "previous",
        ionIcon: chevronBackOutline,
        label: t("plannerPrevious"),
        disabled: false,
        onClick: () => calendar.current?.previous(),
      },
      {
        id: "today",
        ionIcon: todayOutline,
        label: t("plannerToday"),
        disabled: false,
        onClick: () => calendar.current?.gotoDate(today),
      },
      {
        id: "next",
        ionIcon: chevronForwardOutline,
        label: t("plannerNext"),
        disabled: false,
        onClick: () => calendar.current?.next(),
      },
    );
  const error = projection.error ?? state.error;
  const preferenceNotice = preferenceFailure && (
    <div role="alert" className="budget-notice">
      <p>{t("preferences_save", { ns: "errors" })}</p>
      <IonButton onClick={preferenceFailure.retry}>{t("retry")}</IonButton>
    </div>
  );
  return (
    <div className="page-layout planner-page-layout">
      <OverflowToolbar
        leftItems={left}
        rightItems={[
          {
            id: "export",
            ionIcon: downloadOutline,
            label: t("reportExportTitle"),
            disabled: !createReport || reportBlocked,
            onClick: () => setExporting(true),
          },
          {
            id: "move",
            ionIcon: moveOutline,
            label: t("plannerMoveAction"),
            disabled: !chosen || resolutionBlocked || !occurrenceWritable,
            onClick: () => {
              if (chosen) movement.open(chosen.id, chosen.occurrence.payOnDate);
            },
          },
          {
            id: "create",
            ionIcon: addOutline,
            label: t("createFlow"),
            disabled: !writable || blocked,
            onClick: () => setDialog({ flow: null }),
          },
          {
            id: "resolve",
            ionIcon: checkmarkOutline,
            label: t("resolveOccurrence"),
            disabled: !chosen || resolutionBlocked || !occurrenceWritable,
            onClick: () => openResolution("resolve"),
          },
          {
            id: "delete",
            ionIcon: trashOutline,
            label: t("deleteOccurrence"),
            disabled: !chosen || resolutionBlocked || !occurrenceWritable,
            onClick: () => openResolution("skip"),
          },
          {
            id: "edit",
            ionIcon: pencilOutline,
            label: t(
              occurrenceWritable
                ? "editOccurrenceAction"
                : "viewOccurrenceAction",
            ),
            disabled: !chosen || occurrenceBlocked,
            onClick: () => {
              if (chosen) openOccurrence(chosen.id);
            },
          },
        ]}
      />
      {exporting && createReport && (
        <ReportExportDialog
          create={createReport}
          capture={captureReport}
          canCapture={!reportBlocked}
          onClose={() => setExporting(false)}
        />
      )}
      {mode === "calendar" && (
        <button
          type="button"
          className="planner-calendar-title"
          onClick={() => setSettings("calendar")}
          aria-label={t("plannerCalendarOptions")}
        >
          {title}
        </button>
      )}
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
                  void movement.retry(value.requestId);
                else
                  void request(() => store.retry(value.requestId), {
                    context: t("retry"),
                  });
              }}
            >
              {t("retry")}
            </IonButton>
          </div>
        ))}
      {!settings && preferenceNotice}
      {error && (
        <div role="alert" className="budget-notice">
          <p>
            {state.data
              ? t("plannerStale")
              : t(errorTranslationKey(error), { ns: "errors" })}
          </p>
          <IonButton
            disabled={state.refreshing}
            onClick={() => {
              void request(store.refresh, { context: t("plannerRefresh") });
            }}
          >
            {t("retry")}
          </IonButton>
        </div>
      )}
      {!projection.view ? (
        !error && <DelayedSpinner inline message={t("plannerOpening")} />
      ) : mode === "grid" && !events.length && settings !== "grid" ? (
        <EmptyListMessage
          title={t(query.trim() ? "plannerNoResults" : "plannerNoEvents")}
          description={t("plannerEventsDescription")}
          testId="planner-empty"
        />
      ) : (
        <div className="grid-container">
          <Suspense
            fallback={<DelayedSpinner inline message={t("plannerOpening")} />}
          >
            {mode === "grid" ? (
              <PlannerGrid
                budgetId={state.data!.budgetId}
                rows={rows}
                accounts={projection.view.accounts}
                categories={state.data!.categories}
                dark={dark}
                currency={currency}
                selected={chosen?.id ?? null}
                focus={focus?.id === chosen?.id ? focus : null}
                onSelect={setSelected}
                onOpenOccurrence={openOccurrence}
                movementWritable={!state.closed && occurrenceWritable}
                movementDisabled={
                  resolutionBlocked ||
                  !occurrenceWritable ||
                  occurrenceDialog !== null
                }
                onReorder={(id, index) => {
                  const target = plannerGridMoveTarget(rows, id, index);
                  return target
                    ? movement.move(target)
                    : Promise.resolve(false);
                }}
                settingsOpen={settings === "grid"}
                onSettingsClose={() => setSettings(null)}
                headerSettings={
                  <>
                    {preferenceNotice}
                    <IonList inset>
                      {([0, 3, 2, 1, 4, 5] as const).map((index) => (
                        <IonItem
                          key={plannerHeaderGroups[index]}
                          button
                          detail={false}
                          aria-current={
                            plannerHeaderGroups[index] === grouping
                              ? "true"
                              : undefined
                          }
                          onClick={() => {
                            persistChoice(() =>
                              session.savePlannerHeaderType(index),
                            );
                          }}
                        >
                          <IonLabel>
                            {t(`plannerHeader_${plannerHeaderGroups[index]}`)}
                          </IonLabel>
                          {plannerHeaderGroups[index] === grouping && (
                            <Icon
                              ionIcon={checkmarkOutline}
                              slot="end"
                              style={{ color: "var(--ion-color-primary)" }}
                            />
                          )}
                        </IonItem>
                      ))}
                    </IonList>
                  </>
                }
                accountsDisabled={
                  state.status !== "ready" ||
                  accounts.closed ||
                  accounts.permission === null ||
                  accounts.recoveryError ||
                  accounts.pending.length > 0
                }
                onOpenAccount={openAccount}
              />
            ) : (
              <PlannerCalendar
                ref={calendar}
                rows={events}
                categories={state.data!.categories}
                currency={currency}
                dark={dark}
                selected={chosen?.id ?? null}
                focus={focus?.id === chosen?.id ? focus : null}
                initialDate={calendarDate}
                today={today}
                viewMode={calendarView}
                onDateChange={setCalendarDate}
                maxEventsPerDay={maxEvents}
                onSelect={setSelected}
                onTitleChange={setTitle}
                movementWritable={!state.closed && occurrenceWritable}
                movementDisabled={
                  resolutionBlocked ||
                  !occurrenceWritable ||
                  occurrenceDialog !== null
                }
                onMove={movement.move}
              />
            )}
          </Suspense>
        </div>
      )}
      {movement.review && (
        <PlannerMoveDialog
          key={movement.review.id}
          store={store}
          review={movement.review}
          onApply={movement.move}
          onClose={movement.close}
        />
      )}
      {settings && settings !== "grid" && (
        <StandardModalLayout
          isOpen
          title={t(
            settings === "forecast"
              ? "plannerForecast"
              : "plannerCalendarOptions",
          )}
          onClose={() => setSettings(null)}
        >
          {preferenceNotice}
          <IonList inset>
            {settings === "forecast" &&
              [1, 2, 3, 4, 5].map((value) => (
                <IonItem
                  key={value}
                  button
                  onClick={() => {
                    if (
                      persistChoice(() =>
                        session.savePlannerPreferences({
                          ...session.getPreferences().plannerPreferences,
                          version: 1,
                          forecastYears: value,
                        }),
                      )
                    )
                      setSettings(null);
                  }}
                  aria-current={value === years ? "true" : undefined}
                >
                  <IonLabel>
                    {t("plannerForecastYears", { count: value })}
                  </IonLabel>
                </IonItem>
              ))}
            {settings === "calendar" && (
              <>
                {(["dayGridMonth", "dayGridWeek", "dayGridDay"] as const).map(
                  (value) => (
                    <IonItem
                      key={value}
                      button
                      onClick={() => {
                        setCalendarView(value);
                        calendar.current?.changeView(value);
                        setSettings(null);
                      }}
                      aria-current={value === calendarView ? "true" : undefined}
                    >
                      <IonLabel>{t(`plannerView_${value}`)}</IonLabel>
                    </IonItem>
                  ),
                )}
                <IonItem>
                  <DatePicker
                    value={calendarDate}
                    label={t("plannerGoToDate")}
                    clearable={false}
                    onChange={(value) => {
                      if (value) {
                        setCalendarDate(value);
                        calendar.current?.gotoDate(value);
                      }
                    }}
                  />
                </IonItem>
                {[3, 5, 10, 20, 30, null].map((value) => (
                  <IonItem
                    key={value ?? "all"}
                    button
                    onClick={() => {
                      if (
                        persistChoice(() => session.savePlannerMaxEvents(value))
                      )
                        setSettings(null);
                    }}
                    aria-current={value === maxEvents ? "true" : undefined}
                  >
                    <IonLabel>
                      {value === null
                        ? t("plannerAllEvents")
                        : t("plannerEventsPerDay", { count: value })}
                    </IonLabel>
                    {value === maxEvents && (
                      <Icon ionIcon={checkmarkOutline} slot="end" />
                    )}
                  </IonItem>
                ))}
              </>
            )}
          </IonList>
        </StandardModalLayout>
      )}
      {accountDialog && (
        <AccountFormDialog
          store={accountStore}
          account={accountDialog}
          currency={currency}
          onClose={() => {
            setAccountDialog(null);
            setEditorClosed((value) => value + 1);
          }}
        />
      )}
      {dialog && (
        <FlowFormDialog
          controller={controller}
          store={flowStore}
          accountStore={accountStore}
          categoryStore={categoryStore}
          flow={dialog.flow}
          currency={currency}
          dark={dark}
          onClose={() => {
            setDialog(null);
            setEditorClosed((value) => value + 1);
          }}
        />
      )}
      {resolution && (
        <OccurrenceResolutionAction
          store={store}
          original={resolution.original}
          context={resolution.context}
          action={resolution.action}
          currency={currency}
          onClose={() => {
            setResolution(null);
            setEditorClosed((value) => value + 1);
          }}
          onAddTransaction={() => {
            const pinned = resolution;
            void request(
              async () => {
                const current = store.getSnapshot();
                if (
                  current.closed ||
                  (current.permission !== "owner" &&
                    current.permission !== "edit")
                )
                  throw platformError("denied");
                const baseline = pinned.context.baseline.occurrence;
                const prefill = occurrenceTransactionPrefill(
                  pinned.original,
                  {
                    budgetId: baseline.budgetId,
                    flowId: baseline.flowId,
                    scheduleId: baseline.scheduleId,
                    position: baseline.position,
                    dueDate: baseline.dueDate,
                  },
                  currency,
                  preferences.formatLocale,
                );
                setOccurrenceDialog({
                  baseline,
                  original: pinned.original,
                  transactions: pinned.context.baseline,
                  period: pinned.period,
                  prefill,
                });
                setResolution(null);
              },
              { context: t("addTransaction") },
            );
          }}
        />
      )}
      {occurrenceDialog && (
        <OccurrenceFormDialog
          store={store}
          baseline={occurrenceDialog.baseline}
          original={occurrenceDialog.original}
          transactionBaseline={occurrenceDialog.transactions}
          transactionPrefill={occurrenceDialog.prefill ?? null}
          period={occurrenceDialog.period}
          currency={currency}
          onClose={() => {
            setOccurrenceDialog(null);
            setEditorClosed((value) => value + 1);
          }}
          onParent={() => openFlow(occurrenceDialog.baseline.flowId)}
        />
      )}
    </div>
  );
}
