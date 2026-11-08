import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton } from "@ionic/react";
import {
  addOutline,
  optionsOutline,
  pencilOutline,
  refreshOutline,
  trashOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  filterAccountRows,
  moveAccountOrder,
  type AccountCollection,
  type BrowserSession,
  type AccountEntity,
  type CollectionConvergence,
} from "@essential-budget/platform";
import { AccountDeleteDialog } from "./AccountDeleteDialog.js";
import { AccountFormDialog } from "./AccountFormDialog.js";
import { OverflowToolbar } from "./components/OverflowToolbar.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { AccountsEmptyState } from "./components/AccountsEmptyState.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { useApiRequest } from "./useApiRequest.js";
import "./AccountsPage.scss";
const AccountsGrid = lazy(() => import("./grid/AccountsGrid.js"));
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
export function AccountsView({
  controller,
  store,
  currency,
  query,
  convergence,
  onFilteredCount,
}: {
  controller: BrowserSession;
  store: AccountCollection;
  currency: string;
  query: string;
  onFilteredCount(count: number): void;
  convergence: CollectionConvergence | null;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{
    account: Readonly<AccountEntity> | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<Readonly<AccountEntity> | null>(
    null,
  );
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
  const rows = filterAccountRows(state.rows, query);
  useEffect(() => {
    onFilteredCount(query.trim() ? rows.length : 0);
  }, [query, rows.length, onFilteredCount]);
  const row = state.confirmed.find((value) => value.id === selected);
  const blocked =
    state.closed ||
    state.permission === null ||
    state.recoveryError ||
    state.pending.length > 0;
  const writable = state.permission === "owner" || state.permission === "edit";
  const open = (id: string) => {
    const account = state.confirmed.find((value) => value.id === id);
    if (account && !blocked) setDialog({ account });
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
            label: t("refreshAccounts"),
            disabled:
              state.refreshing ||
              state.pending.some((value) => value.status === "saving"),
            onClick: () => {
              void request(store.refresh, { context: t("refreshAccounts") });
            },
          },
        ]}
        rightItems={[
          {
            id: "delete",
            ionIcon: trashOutline,
            label: t("deleteAccount"),
            disabled:
              !writable ||
              !row ||
              blocked ||
              Boolean(row.bankAccountId && state.permission !== "owner"),
            onClick: () => {
              if (row) setDeleting(row);
            },
          },
          {
            id: "create",
            ionIcon: addOutline,
            label: t("createAccount"),
            disabled: !writable || blocked,
            onClick: () => setDialog({ account: null }),
          },
          {
            id: "edit",
            ionIcon: pencilOutline,
            label: t(writable ? "editAccount" : "viewAccount"),
            disabled: !row || blocked,
            onClick: () => {
              if (row) open(row.id);
            },
          },
        ]}
      />
      {convergence && <LiveStatus convergence={convergence} />}
      {orderConflict && (
        <p role="alert" className="budget-notice">
          {t("accountOrderChanged")}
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
                value.operation === "account.delete"
                  ? "accountDeleteUnconfirmed"
                  : "accountUnconfirmed",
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
            description={t("noAccountResults")}
            testId="empty-account-results"
          />
        ) : (
          <AccountsEmptyState />
        )
      ) : (
        <div className="grid-container">
          <Suspense fallback={<DelayedSpinner inline />}>
            <AccountsGrid
              rows={rows}
              currency={currency}
              darkBackground={dark}
              selected={selected}
              onSelect={setSelected}
              onEdit={open}
              onReorder={(id, index) => {
                if (blocked || !writable) return;
                const order = moveAccountOrder(
                  state.confirmed,
                  rows.map((row) => row.id),
                  id,
                  index,
                );
                if (!order) return;
                setOrderConflict(false);
                void request(
                  () =>
                    store.mutate({
                      command: "account.reorder",
                      requestId: crypto.randomUUID(),
                      budgetId: state.budgetId,
                      order,
                    }),
                  {
                    context: t("accountReorder"),
                    onError: (error) => {
                      if (error.code === "version_conflict") {
                        setOrderConflict(true);
                        // The collection exposes a failed refresh with its retry control.
                        void store.refresh().catch(() => {});
                      }
                    },
                  },
                );
              }}
              disabled={blocked || !writable}
              settingsOpen={settingsOpen}
              onSettingsClose={() => setSettingsOpen(false)}
            />
          </Suspense>
        </div>
      )}
      {deleting && (
        <AccountDeleteDialog
          controller={controller}
          store={store}
          account={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
      {dialog && (
        <AccountFormDialog
          key={dialog.account?.id ?? "create"}
          store={store}
          account={dialog.account}
          currency={currency}
          onClose={() => setDialog(null)}
          {...(dialog.account
            ? {
                onDelete: () => {
                  setDeleting(dialog.account);
                  setDialog(null);
                },
              }
            : {})}
        />
      )}
    </div>
  );
}
