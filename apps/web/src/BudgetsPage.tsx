import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton, IonContent, IonPage } from "@ionic/react";
import {
  addOutline,
  openOutline,
  downloadOutline,
  pencilOutline,
  keyOutline,
  refreshOutline,
  optionsOutline,
  walletOutline,
  folderOutline,
  trashOutline,
  peopleOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BudgetCollection,
  type BudgetNavigationSession,
  groupBudgetGridRows,
  reorderBudgetGridRows,
  type BudgetViewRow,
  type BudgetEntity,
  type BrowserSession,
  type CollectionConvergence,
  type RecoverySetup,
  type BudgetBackupScreen,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";
import { AppHeader } from "./components/AppHeader.js";
import {
  OverflowToolbar,
  type ToolbarItem,
} from "./components/OverflowToolbar.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { BudgetDeleteDialog } from "./BudgetDeleteDialog.js";
import { useNavigation } from "./useNavigation.js";
import { useApiRequest } from "./useApiRequest.js";
import { RecoveryKeyDialog } from "./RecoveryKeyDialog.js";
import "./BudgetsPage.scss";
import { WelcomeModal } from "./WelcomeModal.js";
import { BudgetBackupDialog } from "./BudgetBackupDialog.js";
import { BudgetFormDialog } from "./BudgetFormDialog.js";
import { RetainedBudgetsDialog } from "./RetainedBudgetsDialog.js";

const BudgetsGrid = lazy(() => import("./grid/BudgetsGrid.js"));

type Dialog =
  | { mode: "create" }
  | { mode: "retained" }
  | { mode: "delete"; row: BudgetViewRow }
  | { mode: "edit"; row: BudgetViewRow; budget: Readonly<BudgetEntity> }
  | { mode: "recovery"; row: BudgetViewRow }
  | { mode: "backups"; row: BudgetViewRow };
function ConvergenceNotice({
  convergence,
}: {
  convergence: CollectionConvergence;
}) {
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
function BudgetList({
  controller,
  welcomeComplete,
  timezone,
  selectedBudgetId,
  navigation,
  store,
  convergence,
  recoverySetup,
  budgetBackupSetup,
  sharingAvailable,
}: {
  controller: BrowserSession;
  sharingAvailable: boolean;
  welcomeComplete: boolean;
  timezone: string;
  selectedBudgetId: string | null;
  store: BudgetCollection;
  navigation: BudgetNavigationSession;
  convergence: CollectionConvergence | undefined;
  recoverySetup?: (budgetId: string) => RecoverySetup;
  budgetBackupSetup?: (
    budgetId: string,
    retained?: boolean,
  ) => BudgetBackupScreen;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const nav = useSyncExternalStore(
    navigation.subscribe,
    navigation.getSnapshot,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    void navigation.refresh().catch(() => {});
  }, [navigation, state.readGeneration]);
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const { navigate } = useNavigation();
  const [selected, setSelected] = useState<string | null>(selectedBudgetId);
  const [welcome, setWelcome] = useState(() => state.rows.length === 0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const lastRead = useRef(state.readGeneration);
  useEffect(() => {
    if (lastRead.current === state.readGeneration) return;
    lastRead.current = state.readGeneration;
    if (!dialog || dialog.mode === "create" || dialog.mode === "retained")
      return;
    if (state.pending.some((entry) => entry.status === "saving")) return;
    const current = state.rows.find((value) => value.id === dialog.row.id);
    if (!current || current.permission !== "owner") setDialog(null);
  }, [dialog, state.rows, state.pending, state.readGeneration]);
  const row = state.rows.find((value) => value.id === selected);
  const blocked = state.recoveryError || state.pending.length > 0;
  const order =
    nav.navigation?.orderedBudgetIds ?? state.rows.map((value) => value.id);
  const reorderBlocked =
    blocked ||
    nav.refreshing ||
    nav.recoveryError ||
    nav.pending.length > 0 ||
    !nav.confirmed;
  const editable = row?.permission === "owner" && !row.pending && !blocked;
  const openSharing = (id: string) => {
    const current = store.getSnapshot().rows.find((value) => value.id === id);
    if (sharingAvailable && current && !current.pending)
      navigate(`/budgets/${id}/sharing`);
  };
  const leftItems: ToolbarItem[] = [
    ...(budgetBackupSetup
      ? [
          {
            id: "backups",
            ionIcon: downloadOutline,
            label: t("budgetBackupTitle"),
            disabled: !editable,
            onClick: () => {
              if (row) setDialog({ mode: "backups", row });
            },
          },
          {
            id: "retained",
            ionIcon: downloadOutline,
            label: t("retainedBudgetsTitle"),
            disabled: false,
            onClick: () => setDialog({ mode: "retained" }),
          },
        ]
      : []),
    ...(recoverySetup
      ? [
          {
            id: "recovery",
            ionIcon: keyOutline,
            label: t("recoveryTitle"),
            disabled: !editable,
            onClick: () => {
              if (row) setDialog({ mode: "recovery", row });
            },
          },
        ]
      : []),
    ...(sharingAvailable
      ? [
          {
            id: "sharing",
            ionIcon: peopleOutline,
            label: t("budgetSharingOpen"),
            disabled: !row || Boolean(row.pending),
            onClick: () => {
              if (row) openSharing(row.id);
            },
          },
        ]
      : []),
    {
      id: "grid",
      ionIcon: optionsOutline,
      label: t("gridSettings"),
      disabled: state.rows.length === 0,
      onClick: () => setSettingsOpen(true),
    },
    {
      id: "refresh",
      ionIcon: refreshOutline,
      label: t("refreshBudgets"),
      disabled:
        state.refreshing ||
        state.pending.some((entry) => entry.status === "saving"),
      onClick: () => {
        void request(
          () => Promise.all([store.refresh(), navigation.refresh()]),
          { context: t("refreshBudgets") },
        );
      },
    },
  ];
  const openBudget = (id: string) => {
    const current = state.rows.find((value) => value.id === id);
    if (
      !current ||
      current.pending ||
      blocked ||
      nav.recoveryError ||
      nav.pending.length
    )
      return;
    navigate(`/budgets/${id}/open`);
  };
  const rightItems: ToolbarItem[] = [
    {
      id: "open",
      ionIcon: openOutline,
      label: t("openBudget"),
      disabled:
        !row ||
        Boolean(row.pending) ||
        Boolean(blocked) ||
        nav.recoveryError ||
        nav.pending.length > 0,
      onClick: () => {
        if (row) openBudget(row.id);
      },
    },
    {
      id: "accounts",
      ionIcon: walletOutline,
      label: t("accounts"),
      disabled: !row || Boolean(row.pending) || Boolean(blocked),
      onClick: () => {
        if (row) navigate(`/budgets/${row.id}/accounts`);
      },
    },
    {
      id: "categories",
      ionIcon: folderOutline,
      label: t("categories"),
      disabled: !row || Boolean(row.pending) || Boolean(blocked),
      onClick: () => {
        if (row) navigate(`/budgets/${row.id}/categories`);
      },
    },
    {
      id: "create",
      ionIcon: addOutline,
      label: t("createBudget"),
      disabled: blocked,
      onClick: () => setDialog({ mode: "create" }),
    },
    {
      id: "edit",
      ionIcon: pencilOutline,
      label: t("editBudget"),
      disabled: !editable || !row || !state.details[row.id],
      onClick: () => {
        const budget = row ? state.details[row.id] : undefined;
        if (row && budget) setDialog({ mode: "edit", row, budget });
      },
    },
    {
      id: "delete",
      ionIcon: trashOutline,
      label: t("deleteBudget"),
      disabled: !editable,
      onClick: () => {
        if (row) setDialog({ mode: "delete", row });
      },
    },
  ];
  return (
    <>
      <OverflowToolbar leftItems={leftItems} rightItems={rightItems} />
      <IonContent role="main" className="budgets-content">
        {nav.error && (
          <div role="alert" className="budget-notice">
            <p>{t(errorTranslationKey(nav.error), { ns: "errors" })}</p>
            <IonButton
              disabled={
                nav.refreshing ||
                nav.pending.some((value) => value.status === "saving")
              }
              onClick={() => {
                void request(navigation.refresh, {
                  context: t("refreshBudgets"),
                });
              }}
            >
              {t("retry")}
            </IonButton>
          </div>
        )}
        {nav.recoveryError && (
          <div role="alert" className="budget-notice">
            <p>{t("budgetRecoveryError")}</p>
            <IonButton onClick={navigation.recover}>{t("retry")}</IonButton>
          </div>
        )}
        {nav.pending
          .filter((value) => value.status === "uncertain")
          .map((value) => (
            <div role="status" className="budget-notice" key={value.requestId}>
              <p>{t("budgetUnconfirmed")}</p>
              <IonButton
                disabled={nav.recoveryError}
                onClick={() => {
                  void request(() => navigation.retry(value.requestId), {
                    context: t("retry"),
                  });
                }}
              >
                {t("retry")}
              </IonButton>
            </div>
          ))}
        {convergence && <ConvergenceNotice convergence={convergence} />}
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
            <div key={value.requestId} role="status" className="budget-notice">
              <p>{t("budgetUnconfirmed")}</p>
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
        {welcome ? null : state.rows.length === 0 ? (
          <EmptyListMessage
            title={t("noBudgets")}
            description={t("noBudgetsHelp")}
            testId="empty-budgets"
          />
        ) : (
          <Suspense
            fallback={
              <p role="status" className="budget-notice">
                {t("loading")}
              </p>
            }
          >
            <BudgetsGrid
              rows={state.rows}
              details={state.details}
              order={order}
              selected={selected}
              onSelect={(id) =>
                setSelected((value) => (value === id ? null : id))
              }
              onOpen={openBudget}
              {...(sharingAvailable ? { onSharing: openSharing } : {})}
              disabled={Boolean(reorderBlocked)}
              settingsOpen={settingsOpen}
              onSettingsClose={() => setSettingsOpen(false)}
              onReorder={(id, index) => {
                if (reorderBlocked || !nav.confirmed) return;
                const orderedBudgetIds = reorderBudgetGridRows(
                  groupBudgetGridRows(state.rows, state.details, order),
                  order,
                  id,
                  index,
                );
                if (!orderedBudgetIds) return;
                void request(
                  () =>
                    navigation.mutate({
                      command: "budget.reorder",
                      requestId: crypto.randomUUID(),
                      expectedVersion: nav.confirmed!.version,
                      orderedBudgetIds,
                    }),
                  { context: t("gridReorder") },
                );
              }}
            />
          </Suspense>
        )}
      </IonContent>
      {welcome && (
        <WelcomeModal
          controller={controller}
          store={store}
          welcomeComplete={welcomeComplete}
          timezone={timezone}
          onClose={() => setWelcome(false)}
          onManual={() => {
            setWelcome(false);
            setDialog({ mode: "create" });
          }}
          onSample={(budgetId) => {
            setWelcome(false);
            setSelected(budgetId);
          }}
        />
      )}
      {dialog &&
        (dialog.mode === "retained" ? (
          budgetBackupSetup && (
            <RetainedBudgetsDialog
              controller={controller}
              create={budgetBackupSetup}
              onClose={() => setDialog(null)}
            />
          )
        ) : dialog.mode === "backups" ? (
          budgetBackupSetup && (
            <BudgetBackupDialog
              key={dialog.row.id}
              budgetId={dialog.row.id}
              name={dialog.row.name}
              create={budgetBackupSetup}
              onClose={() => setDialog(null)}
              {...(recoverySetup
                ? {
                    onRecovery: () =>
                      setDialog({ mode: "recovery", row: dialog.row }),
                  }
                : {})}
            />
          )
        ) : dialog.mode === "recovery" ? (
          recoverySetup && (
            <RecoveryKeyDialog
              key={dialog.row.id}
              budgetId={dialog.row.id}
              name={dialog.row.name}
              create={recoverySetup}
              onClose={() => setDialog(null)}
            />
          )
        ) : dialog.mode === "delete" ? (
          <BudgetDeleteDialog
            key={dialog.row.id}
            controller={controller}
            store={store}
            row={dialog.row}
            onClose={() => setDialog(null)}
          />
        ) : (
          <BudgetFormDialog
            key={dialog.mode === "create" ? "create" : dialog.row.id}
            store={store}
            budget={dialog.mode === "create" ? null : dialog.budget}
            onClose={() => setDialog(null)}
            {...(dialog.mode === "edit"
              ? {
                  onDelete: () =>
                    setDialog({ mode: "delete", row: dialog.row }),
                }
              : {})}
          />
        ))}
    </>
  );
}
function BudgetSession({ controller }: { controller: BrowserSession }) {
  const state = useBrowserSnapshot(controller);
  const ready = state.status === "ready" ? controller.ready() : null;
  return ready ? (
    <BudgetList
      controller={controller}
      sharingAvailable={Boolean(ready.budgetSharing)}
      welcomeComplete={ready.bootstrap.welcomeComplete}
      timezone={ready.bootstrap.timezone}
      selectedBudgetId={ready.bootstrap.selectedBudgetId}
      store={ready.budgets}
      navigation={ready.budgetNavigation}
      convergence={ready.convergence}
      {...(ready.recoverySetup ? { recoverySetup: ready.recoverySetup } : {})}
      {...(ready.budgetBackupSetup
        ? { budgetBackupSetup: ready.budgetBackupSetup }
        : {})}
    />
  ) : (
    <IonContent role="main">
      <SessionHome controller={controller} />
    </IonContent>
  );
}
export function BudgetsPage() {
  const browser = useBrowserSession();
  const { t } = useTranslation();
  return (
    <IonPage>
      <AppHeader contextName={t("budgets")} />
      {browser && <BudgetSession controller={browser.controller} />}
    </IonPage>
  );
}
