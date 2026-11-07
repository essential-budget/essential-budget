import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton } from "@ionic/react";
import { Trash } from "lucide-react";
import {
  addOutline,
  optionsOutline,
  pencilOutline,
  refreshOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  filterFlowRows,
  flowGridRows,
  moveFlowOrder,
  type AccountCollection,
  type CategoryCollection,
  type FlowCollection,
  type FlowEntity,
  type CollectionConvergence,
  type BrowserSession,
} from "@essential-budget/platform";
import { FlowFormDialog } from "./FlowFormDialog.js";
import { FlowDeleteDialog } from "./FlowDeleteDialog.js";
import { OverflowToolbar } from "./components/OverflowToolbar.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { FlowsEmptyState } from "./components/FlowsEmptyState.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { useApiRequest } from "./useApiRequest.js";
import "./AccountsPage.scss";
const FlowsGrid = lazy(() => import("./grid/FlowsGrid.js"));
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
export function FlowsView({
  controller,
  accountStore,
  categoryStore,
  store,
  currency,
  query,
  convergence,
  onFilteredCount,
}: {
  controller: BrowserSession;
  accountStore: AccountCollection;
  categoryStore: CategoryCollection;
  store: FlowCollection;
  currency: string;
  query: string;
  onFilteredCount(count: number): void;
  convergence: CollectionConvergence | null;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const accounts = useSyncExternalStore(
    accountStore.subscribe,
    accountStore.getSnapshot,
  );
  const categories = useSyncExternalStore(
    categoryStore.subscribe,
    categoryStore.getSnapshot,
  );
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const [selected, setSelected] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Readonly<FlowEntity> | null>(null);
  const [dialog, setDialog] = useState<{
    flow: Readonly<FlowEntity> | null;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [orderConflict, setOrderConflict] = useState(false);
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
  const rows = filterFlowRows(
    flowGridRows(state.rows, accounts.confirmed, categories.confirmed),
    query,
  );
  useEffect(() => {
    onFilteredCount(query.trim() ? rows.length : 0);
  }, [query, rows.length, onFilteredCount]);
  const row = state.confirmed.find((value) => value.id === selected);
  const blocked =
    state.closed ||
    state.permission === null ||
    state.recoveryError ||
    state.pending.length > 0 ||
    accounts.closed ||
    categories.closed ||
    accounts.recoveryError ||
    categories.recoveryError;
  const writable = state.permission === "owner" || state.permission === "edit";
  const open = (id: string) => {
    const flow = state.confirmed.find((value) => value.id === id);
    if (flow && !blocked) setDialog({ flow });
  };
  return (
    <div className="page-layout accounts-page-layout">
      <OverflowToolbar
        leftItems={[
          {
            id: "grid",
            ionIcon: optionsOutline,
            label: t("gridSettings"),
            disabled: rows.length === 0,
            onClick: () => setSettingsOpen(true),
          },
          {
            id: "refresh",
            ionIcon: refreshOutline,
            label: t("refreshFlows"),
            disabled:
              state.refreshing ||
              state.pending.some((value) => value.status === "saving"),
            onClick: () => {
              void request(store.refresh, { context: t("refreshFlows") });
            },
          },
        ]}
        rightItems={[
          {
            id: "create",
            ionIcon: addOutline,
            label: t("createFlow"),
            disabled: !writable || blocked,
            onClick: () => setDialog({ flow: null }),
          },
          {
            id: "edit",
            ionIcon: pencilOutline,
            label: t(writable ? "editFlow" : "viewFlow"),
            disabled: !row || blocked,
            onClick: () => {
              if (row) open(row.id);
            },
          },
          {
            id: "delete",
            icon: Trash,
            label: t("deleteFlow"),
            disabled: !row || !writable || blocked,
            onClick: () => {
              if (row) setDeleting(row);
            },
          },
        ]}
      />
      {convergence && <LiveStatus convergence={convergence} />}
      {orderConflict && (
        <p role="status" className="budget-notice">
          {t("flowOrderChanged")}
        </p>
      )}
      {state.recoveryError && (
        <div role="alert" className="budget-notice">
          <p>{t("budgetRecoveryError")}</p>
          <IonButton onClick={store.recover}>{t("retry")}</IonButton>
        </div>
      )}
      {state.error && (
        <p role="alert" className="budget-notice">
          {t(errorTranslationKey(state.error), { ns: "errors" })}
        </p>
      )}
      {state.pending
        .filter((value) => value.status === "uncertain")
        .map((value) => (
          <div role="status" className="budget-notice" key={value.requestId}>
            <p>
              {t(
                value.operation === "flow.delete"
                  ? "flowDeleteUnconfirmed"
                  : "flowUnconfirmed",
              )}
            </p>
            <IonButton
              disabled={state.recoveryError}
              onClick={() => {
                void request(() => store.retry(value.requestId), {
                  context: t("retry"),
                });
              }}
            >
              {t("retry")}
            </IonButton>
          </div>
        ))}
      {rows.length === 0 ? (
        query.trim() ? (
          <EmptyListMessage
            title={t("searchResults")}
            description={t("noFlowResults")}
            testId="empty-flow-results"
          />
        ) : (
          <FlowsEmptyState />
        )
      ) : (
        <div className="grid-container">
          <Suspense fallback={<DelayedSpinner inline />}>
            <FlowsGrid
              rows={rows}
              categories={categories.rows}
              darkBackground={dark}
              selected={selected}
              onSelect={setSelected}
              onEdit={open}
              onReorder={async (id, index) => {
                // A drag retains this rendered review, but dispatch checks the live owner.
                const current = store.getSnapshot();
                if (
                  current.closed ||
                  current.recoveryError ||
                  current.pending.length ||
                  (current.permission !== "owner" &&
                    current.permission !== "edit")
                )
                  return false;
                const order = moveFlowOrder(
                  state.confirmed,
                  rows.map((row) => row.id),
                  id,
                  index,
                );
                if (!order) return false;
                setOrderConflict(false);
                const result = await request(
                  () =>
                    store.mutate({
                      command: "flow.reorder",
                      requestId: crypto.randomUUID(),
                      budgetId: state.budgetId,
                      order,
                    }),
                  {
                    context: t("flowReorder"),
                    onError: (error) => {
                      if (error.code === "version_conflict") {
                        setOrderConflict(true);
                        // Refresh failures retain the collection's existing explicit retry state.
                        void store.refresh().catch(() => {});
                      }
                    },
                  },
                );
                return result.ok && !store.getSnapshot().closed;
              }}
              disabled={blocked || !writable || Boolean(dialog || deleting)}
              settingsOpen={settingsOpen}
              onSettingsClose={() => setSettingsOpen(false)}
            />
          </Suspense>
        </div>
      )}
      {dialog && (
        <FlowFormDialog
          key={dialog.flow?.id ?? "create"}
          controller={controller}
          store={store}
          accountStore={accountStore}
          categoryStore={categoryStore}
          dark={dark}
          flow={dialog.flow}
          currency={currency}
          onClose={() => setDialog(null)}
          onDelete={() => {
            if (dialog.flow) {
              setDeleting(dialog.flow);
              setDialog(null);
            }
          }}
        />
      )}
      {deleting && (
        <FlowDeleteDialog
          key={deleting.id}
          controller={controller}
          store={store}
          flow={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
