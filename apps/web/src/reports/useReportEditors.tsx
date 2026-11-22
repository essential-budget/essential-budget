import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonItem, IonLabel, IonList } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  transactionFormBaseline,
  budgetOccurrencesSchema,
  plannerPeriodUnits,
  historyViewBaseline,
  occurrenceResolutionContext,
  occurrenceTransactionPrefill,
  platformError,
  type BrowserSession,
  type BudgetOccurrenceCollection,
  type AccountCollection,
  type CategoryCollection,
  type FlowCollection,
  type CategoryEntity,
  type CategoryReportNode,
  type TransactionFormDraft,
  type AccountEntity,
  type FlowEntity,
  type BudgetOccurrences,
  type TransactionFormBaseline,
  type PlannerOccurrenceRow,
  type ReportForecast,
  type ReportViewRow,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { useApiRequest } from "../useApiRequest.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { AccountFormDialog } from "../AccountFormDialog.js";
import { CategoryFormDialog } from "../CategoryFormDialog.js";
import { AccountDeleteDialog } from "../AccountDeleteDialog.js";
import { CategoryDeleteDialog } from "../CategoryDeleteDialog.js";
import { FlowDeleteDialog } from "../FlowDeleteDialog.js";
import { HistoryDetailDialog } from "../HistoryDetailDialog.js";
import { OccurrenceResolutionAction } from "../OccurrenceResolutionAction.js";
import { FlowFormDialog } from "../FlowFormDialog.js";
import { OccurrenceFormDialog } from "../OccurrenceFormDialog.js";

/** Shared report entry points pin current authority and reuse the existing committed editors. */
export function useReportEditors({
  controller,
  store,
  accountStore,
  categoryStore,
  flowStore,
  currency,
  dark,
  forecast,
}: {
  controller: BrowserSession;
  store: BudgetOccurrenceCollection;
  accountStore: AccountCollection;
  categoryStore: CategoryCollection;
  flowStore: FlowCollection;
  currency: string;
  dark: boolean;
  forecast: ReportForecast | null;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const { request } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [account, setAccount] = useState<Readonly<AccountEntity> | null>(null);
  const [flow, setFlow] = useState<{
    value: Readonly<FlowEntity> | null;
  } | null>(null);
  const [category, setCategory] = useState<Readonly<CategoryEntity> | null>(
    null,
  );
  const [deletion, setDeletion] = useState<
    | { kind: "account"; value: Readonly<AccountEntity> }
    | { kind: "category"; value: Readonly<CategoryEntity> }
    | { kind: "flow"; value: Readonly<FlowEntity> }
    | null
  >(null);
  const [history, setHistory] = useState<{
    original: BudgetOccurrences;
    id: string;
    epoch: number;
  } | null>(null);
  const historyEpoch = useRef(0);
  const [group, setGroup] = useState<{
    node: CategoryReportNode;
    open: boolean;
  } | null>(null);
  const pendingGroupEvent = useRef<string | null>(null);
  const [queuedGroupEvent, setQueuedGroupEvent] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{
    epoch: number;
    original: BudgetOccurrences;
    context: ReturnType<typeof occurrenceResolutionContext>;
    period: PlannerOccurrenceRow["badgePeriod"];
    action: "resolve" | "skip";
  } | null>(null);
  const resolutionEpoch = useRef(0);
  const [parentFlowId, setParentFlowId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    original: BudgetOccurrences;
    transactions: TransactionFormBaseline;
    period: PlannerOccurrenceRow["badgePeriod"];
    prefill?: TransactionFormDraft | null;
  } | null>(null);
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
  const openOccurrence = useCallback(
    (key: string, payment = false) => {
      if (blocked) return;
      void request(
        async () => {
          const current = store.getSnapshot();
          if (
            current.closed ||
            current.permission === null ||
            (payment && current.permission === "view")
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
          const row = forecast?.rows.find(
            (value) => value.kind === "occurrence" && value.key === key,
          );
          if (!row || row.kind !== "occurrence")
            throw platformError("not_found");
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
            ...(payment
              ? {
                  prefill: occurrenceTransactionPrefill(
                    original,
                    {
                      budgetId: current.budgetId,
                      flowId: occurrence.flowId,
                      scheduleId: occurrence.scheduleId,
                      position: occurrence.position,
                      dueDate: occurrence.dueDate,
                    },
                    currency,
                    preferences.formatLocale,
                  ),
                }
              : {}),
          });
        },
        {
          context: t(
            state.permission === "view" ? "viewOccurrence" : "editOccurrence",
          ),
        },
      );
    },
    [
      blocked,
      request,
      store,
      forecast,
      currency,
      preferences.formatLocale,
      state.permission,
      t,
    ],
  );
  const openAccount = (id: string) => {
    const current = accountStore.getSnapshot();
    if (
      current.closed ||
      current.permission === null ||
      current.recoveryError ||
      current.refreshing ||
      current.error ||
      current.scopeRevision < current.latestRevision ||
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
        !current.refreshing &&
        !current.error &&
        current.scopeRevision >= current.latestRevision &&
        !current.pending.length
      ) {
        const row = current.confirmed.find(
          (value) => value.id === parentFlowId,
        );
        if (row) setFlow({ value: row });
      }
      setParentFlowId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [parentFlowId, editing, flowStore]);
  const writable = state.permission === "owner" || state.permission === "edit";
  const closeEditor = () => setEditorClosed((value) => value + 1);
  const openHistory = useCallback(
    (id: string) => {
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
          const original = budgetOccurrencesSchema.parse(current.data);
          historyViewBaseline(original, id);
          setHistory({ original, id, epoch: ++historyEpoch.current });
        },
        { context: t("historyView") },
      );
    },
    [blocked, request, store, t],
  );
  const refreshHistory = () => {
    const target = history;
    if (!target) return;
    void request(
      async ({ signal }) => {
        await store.refresh();
        if (signal.aborted || historyEpoch.current !== target.epoch) return;
        const current = store.getSnapshot();
        if (current.closed || current.permission === null)
          throw platformError("denied");
        if (current.error || current.scopeRevision < current.latestRevision)
          throw platformError("retry_later");
        const original = budgetOccurrencesSchema.parse(current.data);
        historyViewBaseline(original, target.id);
        setHistory({ original, id: target.id, epoch: ++historyEpoch.current });
      },
      { context: t("historyRefresh") },
    );
  };
  const openReportEvent = useCallback(
    (key: string) => {
      const row = forecast?.rows.find((value) => value.key === key);
      if (row?.kind === "history") openHistory(row.history.id);
      else if (row) openOccurrence(key);
      else
        void request(
          async () => {
            throw platformError("not_found");
          },
          { context: t("historyView") },
        );
    },
    [forecast, openHistory, openOccurrence, request, t],
  );
  // Preserve the chosen member across dismissal and a concurrent shared refresh.
  // The action consumes fresh authority only after the old overlay is gone.
  useEffect(() => {
    if (!queuedGroupEvent || group) return;
    if (state.closed || state.permission === null) {
      setQueuedGroupEvent(null);
      return;
    }
    if (blocked) return;
    const frame = requestAnimationFrame(() => {
      const current = store.getSnapshot();
      if (current.closed || current.permission === null) {
        setQueuedGroupEvent(null);
        return;
      }
      if (
        current.status !== "ready" ||
        current.refreshing ||
        current.recoveryError ||
        current.error ||
        current.pending.length ||
        current.scopeRevision < current.latestRevision ||
        current.scopeRevision !== state.scopeRevision
      )
        return;
      setQueuedGroupEvent(null);
      openReportEvent(queuedGroupEvent);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    queuedGroupEvent,
    group,
    blocked,
    state.closed,
    state.permission,
    state.scopeRevision,
    store,
    openReportEvent,
  ]);
  const openCategoryNode = (node: CategoryReportNode, remove = false) => {
    if (blocked || (remove && !writable)) return;
    if (node.kind === "event") {
      if (remove) openResolution(node.events[0]!, "skip");
      else openReportEvent(node.events[0]!.key);
      return;
    }
    if (!node.liveId) {
      if (!remove) {
        pendingGroupEvent.current = null;
        setQueuedGroupEvent(null);
        setGroup({ node, open: true });
      }
      return;
    }
    const current =
      node.kind === "account"
        ? accountStore.getSnapshot()
        : node.kind === "flow"
          ? flowStore.getSnapshot()
          : categoryStore.getSnapshot();
    if (
      current.closed ||
      current.permission === null ||
      current.refreshing ||
      current.error ||
      current.recoveryError ||
      current.pending.length ||
      current.scopeRevision < current.latestRevision ||
      (remove && current.permission === "view")
    )
      return;
    if (node.kind === "account") {
      const value = accountStore
        .getSnapshot()
        .confirmed.find((row) => row.id === node.liveId);
      if (value) {
        if (remove) setDeletion({ kind: "account", value });
        else setAccount(value);
      }
    } else if (node.kind === "flow") {
      const value = flowStore
        .getSnapshot()
        .confirmed.find((row) => row.id === node.liveId);
      if (value) {
        if (remove) setDeletion({ kind: "flow", value });
        else setFlow({ value });
      }
    } else {
      const value = categoryStore
        .getSnapshot()
        .confirmed.find((row) => row.id === node.liveId);
      if (value) {
        if (remove) setDeletion({ kind: "category", value });
        else setCategory(value);
      }
    }
  };
  const openResolution = (
    row: ReportViewRow | null,
    action: "resolve" | "skip",
  ) => {
    if (!row || row.kind !== "occurrence" || blocked || !writable) return;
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
        const context = occurrenceResolutionContext(original, {
          budgetId: current.budgetId,
          flowId: row.occurrence.flowId,
          scheduleId: row.occurrence.scheduleId,
          position: row.occurrence.position,
          dueDate: row.occurrence.dueDate,
        });
        const days = row.occurrence.period
          ? DateUtils.getDaysDifference(
              row.occurrence.period.end,
              row.occurrence.period.start,
            ) + 1
          : 0;
        setResolution({
          epoch: ++resolutionEpoch.current,
          original,
          context,
          action,
          period: days > 1 ? plannerPeriodUnits(days) : null,
        });
      },
      {
        context: t(
          action === "resolve" ? "resolveOccurrence" : "deleteOccurrence",
        ),
      },
    );
  };
  const createFlow = () => {
    const current = flowStore.getSnapshot();
    if (
      blocked ||
      current.closed ||
      (current.permission !== "owner" && current.permission !== "edit") ||
      current.refreshing ||
      current.error ||
      current.recoveryError ||
      current.pending.length ||
      current.scopeRevision < current.latestRevision
    )
      return;
    setFlow({ value: null });
  };
  useEffect(
    () => () => {
      historyEpoch.current += 1;
      resolutionEpoch.current += 1;
    },
    [],
  );
  return {
    openReportEvent,
    openOccurrence,
    openAccount,
    openCategoryNode,
    openResolution,
    createFlow,
    dialogs: (
      <>
        {group && (
          <StandardModalLayout
            isOpen={group.open}
            title={group.node.name}
            onClose={() => {
              setGroup(null);
              const key = pendingGroupEvent.current;
              pendingGroupEvent.current = null;
              setQueuedGroupEvent(key);
            }}
          >
            <p>{t("reportRecordedGroup")}</p>
            <IonList>
              {group.node.events.map((row) => (
                <IonItem
                  key={row.key}
                  button
                  disabled={Boolean(blocked)}
                  onClick={() => {
                    pendingGroupEvent.current = row.key;
                    setGroup({ ...group, open: false });
                  }}
                >
                  <IonLabel>
                    {t("reportLabelValue", {
                      label: row.name,
                      value: DateUtils.formatDate(
                        row.payOnDate,
                        preferences.formatLocale,
                        preferences.dateFormat ?? "short",
                      ),
                    })}
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>
          </StandardModalLayout>
        )}
        {history && (
          <HistoryDetailDialog
            key={history.epoch}
            controller={controller}
            store={store}
            original={history.original}
            historyId={history.id}
            currency={currency}
            dark={dark}
            initialAction="view"
            onClose={() => {
              if (historyEpoch.current !== history.epoch) return;
              historyEpoch.current += 1;
              setHistory(null);
            }}
            onRefresh={refreshHistory}
          />
        )}
        {category && (
          <CategoryFormDialog
            store={categoryStore}
            category={category}
            parent={null}
            dark={dark}
            onClose={() => {
              setCategory(null);
              closeEditor();
            }}
          />
        )}
        {deletion?.kind === "account" && (
          <AccountDeleteDialog
            controller={controller}
            store={accountStore}
            account={deletion.value}
            onClose={() => {
              setDeletion(null);
              closeEditor();
            }}
          />
        )}
        {deletion?.kind === "category" && (
          <CategoryDeleteDialog
            controller={controller}
            store={categoryStore}
            category={deletion.value}
            onClose={() => {
              setDeletion(null);
              closeEditor();
            }}
          />
        )}
        {deletion?.kind === "flow" && (
          <FlowDeleteDialog
            controller={controller}
            store={flowStore}
            flow={deletion.value}
            onClose={() => {
              setDeletion(null);
              closeEditor();
            }}
          />
        )}
        {resolution && (
          <OccurrenceResolutionAction
            key={resolution.epoch}
            store={store}
            original={resolution.original}
            context={resolution.context}
            action={resolution.action}
            currency={currency}
            onClose={() => {
              if (resolutionEpoch.current !== resolution.epoch) return;
              resolutionEpoch.current += 1;
              setResolution(null);
              closeEditor();
            }}
            onAddTransaction={() => {
              const pinned = resolution;
              if (resolutionEpoch.current !== pinned.epoch) return;
              void request(
                async () => {
                  const current = store.getSnapshot();
                  if (
                    current.closed ||
                    (current.permission !== "owner" &&
                      current.permission !== "edit")
                  )
                    throw platformError("denied");
                  const prefill = occurrenceTransactionPrefill(
                    pinned.original,
                    {
                      budgetId: current.budgetId,
                      flowId: pinned.context.baseline.occurrence.flowId,
                      scheduleId: pinned.context.baseline.occurrence.scheduleId,
                      position: pinned.context.baseline.occurrence.position,
                      dueDate: pinned.context.baseline.occurrence.dueDate,
                    },
                    currency,
                    preferences.formatLocale,
                  );
                  setEditing({
                    original: pinned.original,
                    transactions: pinned.context.baseline,
                    period: pinned.period,
                    prefill,
                  });
                  resolutionEpoch.current += 1;
                  setResolution(null);
                },
                { context: t("addTransaction") },
              );
            }}
          />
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
            flow={flow.value}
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
            transactionPrefill={editing.prefill ?? null}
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
      </>
    ),
  };
}
