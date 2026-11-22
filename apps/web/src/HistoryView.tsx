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
import {
  IonButton,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonList,
} from "@ionic/react";
import {
  eyeOutline,
  arrowUndoOutline,
  trashOutline,
  filterOutline,
  optionsOutline,
  refreshOutline,
  downloadOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  budgetOccurrencesSchema,
  defaultHistoryGridLayout,
  historyGridRows,
  historyGridStatuses,
  historyViewBaseline,
  historyReportTable,
  type ReportExportInput,
  type ReportExportSetup,
  platformError,
  errorTranslationKey,
  type BrowserSession,
  type BudgetOccurrenceCollection,
  type CollectionConvergence,
  type BudgetOccurrences,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { useHistorySearch } from "./useHistorySearch.js";
import { HistoryDetailDialog } from "./HistoryDetailDialog.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { OverflowToolbar } from "./components/OverflowToolbar.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { ReportExportDialog } from "./ReportExportDialog.js";
import "./HistoryView.scss";
const HistoryGrid = lazy(() => import("./grid/HistoryGrid.js"));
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
export function HistoryView({
  controller,
  store,
  convergence,
  currency,
  query,
  createReport,
  onFilteredCount,
}: {
  controller: BrowserSession;
  store: BudgetOccurrenceCollection;
  convergence: CollectionConvergence | null;
  currency: string;
  query: string;
  createReport?: (() => ReportExportSetup) | undefined;
  onFilteredCount(count: number): void;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const { request } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [mobile] = useState(() => matchMedia("(max-width: 767px)").matches);
  const layout = useMemo(
    () => preferences.gridLayouts?.history ?? defaultHistoryGridLayout(mobile),
    [preferences.gridLayouts, mobile],
  );
  const statuses = useMemo(() => historyGridStatuses(layout), [layout]);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [settings, setSettings] = useState<"grid" | "status" | null>(null);
  const [preferenceFailure, setPreferenceFailure] = useState<
    (() => boolean) | null
  >(null);
  const [dialog, setDialog] = useState<{
    original: BudgetOccurrences;
    id: string;
    action: "view" | "undo" | "delete";
    epoch: number;
  } | null>(null);
  const epoch = useRef(0);
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("ion-palette-dark"),
  );
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setDark(root.classList.contains("ion-palette-dark")),
    );
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  const search = useHistorySearch({
    controller,
    state,
    query,
    statuses,
    currency,
    locale: preferences.formatLocale,
    timeZone: session.timeZone,
    attempt,
  });
  const rows = useMemo(
    () => historyGridRows(search.value?.items ?? [], session.timeZone, dark),
    [search.value, session.timeZone, dark],
  );
  useEffect(() => {
    onFilteredCount(query.trim() ? rows.length : 0);
  }, [query, rows.length, onFilteredCount]);
  const writable = state.permission === "owner" || state.permission === "edit";
  const readable =
    !state.closed &&
    state.status === "ready" &&
    !state.error &&
    state.data !== null &&
    state.scopeRevision >= state.latestRevision &&
    !search.loading &&
    search.error === null;
  const chosen = rows.find((row) => row.id === selected);
  const blocked =
    !readable ||
    state.refreshing ||
    state.recoveryError ||
    state.pending.length > 0;
  const reportBlocked =
    blocked ||
    state.permission === null ||
    !search.value ||
    search.value.scopeRevision !== state.scopeRevision;
  function captureReport(kind: "csv" | "xlsx"): ReportExportInput {
    const current = store.getSnapshot();
    if (current.permission === null) throw platformError("denied");
    if (reportBlocked || current !== state || !search.value)
      throw platformError("retry_later");
    const table = historyReportTable({
      title: t("history"),
      currency,
      formatLocale: preferences.formatLocale,
      dateFormat: preferences.dateFormat ?? "short",
      timeZone: session.timeZone,
      layout,
      rows: search.value.items,
      labels: {
        columns: {
          status: t("historyAction"),
          name: t("gridFlow"),
          category: t("gridCategory"),
          account: t("gridAccount"),
          amount: t("historyAmount"),
          due: t("plannerDue"),
          paid: t("historyPaid"),
          actionDate: t("historyActionDate"),
        },
        statuses: {
          resolved: t("historyResolved"),
          deleted: t("historyDeleted"),
        },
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
            worksheet: t("reportExportHistoryWorksheet"),
            income: t("categoryIncomeGroup"),
            expense: t("categoryExpenseGroup"),
            difference: t("reportExportDifference"),
          },
        };
  }
  const closeDialog = useCallback((target: number) => {
    if (epoch.current !== target) return;
    epoch.current += 1;
    setDialog(null);
  }, []);
  useEffect(
    () => () => {
      epoch.current += 1;
    },
    [],
  );
  const open = (id: string, action: "view" | "undo" | "delete") => {
    if (!readable || (action !== "view" && (!writable || blocked))) return;
    void request(
      async () => {
        const current = store.getSnapshot();
        if (current.closed || current.permission === null)
          throw platformError("denied");
        if (
          current.error ||
          current.scopeRevision < current.latestRevision ||
          current.scopeRevision !== search.value?.scopeRevision
        )
          throw platformError("retry_later");
        const original = budgetOccurrencesSchema.parse(current.data);
        historyViewBaseline(original, id);
        setDialog({ original, id, action, epoch: ++epoch.current });
      },
      {
        context: t(
          action === "undo"
            ? "historyUndo"
            : action === "delete"
              ? "historyRemove"
              : "historyView",
        ),
      },
    );
  };
  const refresh = useCallback(() => {
    void request(
      async () => {
        await store.refresh();
        setAttempt((value) => value + 1);
      },
      { context: t("historyRefresh") },
    );
  }, [request, store, t]);
  const refreshDialog = () => {
    const target = dialog;
    if (!target) return;
    void request(
      async ({ signal }) => {
        await store.refresh();
        if (signal.aborted || epoch.current !== target.epoch) return;
        const current = store.getSnapshot();
        if (current.closed || current.permission === null)
          throw platformError("denied");
        if (current.error || current.scopeRevision < current.latestRevision)
          throw platformError("retry_later");
        const original = budgetOccurrencesSchema.parse(current.data);
        historyViewBaseline(original, target.id);
        setDialog({
          original,
          id: target.id,
          action: "view",
          epoch: ++epoch.current,
        });
        setAttempt((value) => value + 1);
      },
      { context: t("historyRefresh") },
    );
  };
  function saveStatuses(next: typeof statuses): boolean {
    try {
      const current =
        session.getPreferences().gridLayouts?.history ??
        defaultHistoryGridLayout(mobile);
      session.saveHistoryGrid({ ...current, statuses: next });
      setPreferenceFailure(null);
      return true;
    } catch {
      setPreferenceFailure(() => () => saveStatuses(next));
      return false;
    }
  }
  const preferenceNotice = preferenceFailure && (
    <div role="alert" className="budget-notice">
      <p>{t("preferences_save", { ns: "errors" })}</p>
      <IonButton onClick={() => preferenceFailure()}>{t("retry")}</IonButton>
    </div>
  );
  const error = state.error ?? search.error;
  return (
    <div className="history-view">
      <OverflowToolbar
        leftItems={[
          {
            id: "view",
            label: t("historyView"),
            ionIcon: eyeOutline,
            disabled: !chosen || !readable,
            onClick: () => {
              if (chosen) open(chosen.id, "view");
            },
          },
          {
            id: "undo",
            label: t("historyUndo"),
            ionIcon: arrowUndoOutline,
            disabled: !chosen || !writable || blocked,
            onClick: () => {
              if (chosen) open(chosen.id, "undo");
            },
          },
          {
            id: "delete",
            label: t("historyRemove"),
            ionIcon: trashOutline,
            disabled: !chosen || !writable || blocked,
            onClick: () => {
              if (chosen) open(chosen.id, "delete");
            },
          },
        ]}
        rightItems={[
          {
            id: "export",
            ionIcon: downloadOutline,
            label: t("reportExportTitle"),
            disabled: !createReport || reportBlocked,
            onClick: () => setExporting(true),
          },
          {
            id: "filter",
            label: t("historyFilter"),
            ionIcon: filterOutline,
            disabled: false,
            onClick: () => setSettings("status"),
          },
          {
            id: "settings",
            label: t("gridSettings"),
            ionIcon: optionsOutline,
            disabled: false,
            onClick: () => setSettings("grid"),
          },
          {
            id: "refresh",
            label: t("historyRefresh"),
            ionIcon: refreshOutline,
            disabled: state.refreshing,
            onClick: refresh,
          },
        ]}
      />
      {convergence && <LiveStatus convergence={convergence} />}
      {state.recoveryError && (
        <div role="alert" className="budget-notice">
          <p>{t("budgetRecoveryError")}</p>
          <IonButton onClick={store.recover}>{t("retry")}</IonButton>
        </div>
      )}
      {state.pending
        .filter((value) => value.status === "uncertain")
        .map((value) => {
          const original = store.getPendingIntent(value.requestId);
          return (
            <div role="status" className="budget-notice" key={value.requestId}>
              <p>
                {original?.command === "history.delete"
                  ? t("historyRemoveUnconfirmed", {
                      name: original.baseline.history.name,
                    })
                  : t("occurrenceUnconfirmed")}
              </p>
              <IonButton
                disabled={state.recoveryError || !writable || state.closed}
                onClick={() => {
                  void request(() => store.retry(value.requestId), {
                    context: t("retry"),
                  });
                }}
              >
                {t("retry")}
              </IonButton>
            </div>
          );
        })}
      {settings !== "status" && preferenceNotice}
      {error !== null && (
        <div role="alert" className="budget-notice">
          <p>{t(errorTranslationKey(error), { ns: "errors" })}</p>
          <IonButton disabled={state.refreshing} onClick={refresh}>
            {t("retry")}
          </IonButton>
        </div>
      )}
      {(search.loading || (!state.data && !error)) && (
        <DelayedSpinner inline message={t("historyOpening")} />
      )}
      {!search.loading &&
      !error &&
      search.value &&
      rows.length === 0 &&
      settings !== "grid" ? (
        <EmptyListMessage
          testId="history-empty"
          title={t(
            statuses.length === 0
              ? "historyNoStatuses"
              : query.trim()
                ? "historyNoResults"
                : statuses.length === 1
                  ? statuses[0] === "resolved"
                    ? "historyNoResolved"
                    : "historyNoDeleted"
                  : "historyEmpty",
          )}
          description={t(
            statuses.length === 0
              ? "historyNoStatusesDescription"
              : query.trim()
                ? "historyNoResultsDescription"
                : "historyEmptyDescription",
          )}
        />
      ) : (
        (search.value || settings === "grid") && (
          <Suspense
            fallback={<DelayedSpinner inline message={t("historyOpening")} />}
          >
            <div className="history-grid-container">
              <HistoryGrid
                rows={rows}
                layout={layout}
                mobile={mobile}
                currency={currency}
                selected={selected}
                onSelect={setSelected}
                onOpen={(id) => open(id, "view")}
                disabled={!readable}
                settingsOpen={settings === "grid"}
                onSettingsClose={() => setSettings(null)}
              />
            </div>
          </Suspense>
        )
      )}
      {settings === "status" && (
        <StandardModalLayout
          isOpen
          title={t("historyFilter")}
          onClose={() => setSettings(null)}
          className="history-filter-dialog"
        >
          {preferenceNotice}
          <IonList inset>
            {(["resolved", "deleted"] as const).map((status) => (
              <IonItem key={status} lines="full">
                <IonCheckbox
                  slot="start"
                  checked={statuses.includes(status)}
                  aria-label={t(
                    status === "resolved"
                      ? "historyResolved"
                      : "historyDeleted",
                  )}
                  onIonChange={(event) => {
                    const next = event.detail.checked
                      ? [...statuses, status]
                      : statuses.filter((value) => value !== status);
                    if (!saveStatuses([...new Set(next)]))
                      event.target.checked = statuses.includes(status);
                  }}
                />
                <IonLabel>
                  {t(
                    status === "resolved"
                      ? "historyResolved"
                      : "historyDeleted",
                  )}
                </IonLabel>
              </IonItem>
            ))}
          </IonList>
        </StandardModalLayout>
      )}
      {exporting && createReport && (
        <ReportExportDialog
          create={createReport}
          capture={captureReport}
          canCapture={!reportBlocked}
          onClose={() => setExporting(false)}
        />
      )}
      {dialog && (
        <HistoryDetailDialog
          key={dialog.epoch}
          controller={controller}
          store={store}
          original={dialog.original}
          historyId={dialog.id}
          initialAction={dialog.action}
          currency={currency}
          dark={dark}
          onClose={() => closeDialog(dialog.epoch)}
          onRefresh={refreshDialog}
        />
      )}
    </div>
  );
}
