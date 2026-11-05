import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton, IonContent, IonInput, IonPage } from "@ionic/react";
import {
  addOutline,
  downloadOutline,
  pencilOutline,
  keyOutline,
  refreshOutline,
  trashOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  budgetCommandSchema,
  errorTranslationKey,
  platformError,
  type BudgetCollection,
  type BudgetCommand,
  type BudgetViewRow,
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
import { Toolbar } from "./components/Toolbar.js";
import { IconButton } from "./components/IconButton.js";
import { EmptyListMessage } from "./components/EmptyListMessage.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { RecoveryKeyDialog } from "./RecoveryKeyDialog.js";
import "./BudgetsPage.scss";
import { WelcomeModal } from "./WelcomeModal.js";
import { BudgetBackupDialog } from "./BudgetBackupDialog.js";

type Dialog =
  | { mode: "create" }
  | { mode: "rename" | "delete"; row: BudgetViewRow }
  | { mode: "recovery"; row: BudgetViewRow }
  | { mode: "backups"; row: BudgetViewRow };
function BudgetDialog({
  store,
  dialog,
  onClose,
}: {
  store: BudgetCollection;
  dialog: Exclude<Dialog, { mode: "recovery" | "backups" }>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { requestOrThrow } = useApiRequest();
  const [name, setName] = useState(
    dialog.mode === "create" ? "" : dialog.row.name,
  );
  const [currency, setCurrency] = useState(
    dialog.mode === "create" ? "USD" : dialog.row.currency,
  );
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState(false);
  const command = useRef<BudgetCommand | null>(null);
  const title = t(
    dialog.mode === "create"
      ? "createBudget"
      : dialog.mode === "rename"
        ? "renameBudget"
        : "deleteBudget",
  );
  return (
    <StandardModalLayout
      isOpen
      title={title}
      onClose={onClose}
      dirty={
        dialog.mode !== "delete" &&
        (dialog.mode === "create" ? Boolean(name) : name !== dialog.row.name)
      }
      onSave={async (signal) => {
        if (conflict) throw platformError("version_conflict");
        if (!command.current) {
          const requestId = crypto.randomUUID();
          const parsed = budgetCommandSchema.safeParse(
            dialog.mode === "create"
              ? {
                  command: "budget.create",
                  requestId,
                  input: { name, currency: currency.trim().toUpperCase() },
                }
              : dialog.mode === "rename"
                ? {
                    command: "budget.update",
                    requestId,
                    budgetId: dialog.row.id,
                    expectedVersion: dialog.row.version,
                    patch: { name },
                  }
                : {
                    command: "budget.delete",
                    requestId,
                    budgetId: dialog.row.id,
                    expectedVersion: dialog.row.version,
                  },
          );
          if (!parsed.success) throw platformError("invalid_input");
          command.current = parsed.data;
        }
        const value = command.current;
        await requestOrThrow(
          () =>
            uncertain ? store.retry(value.requestId) : store.mutate(value),
          {
            context: title,
            signal,
            showErrorToast: false,
            optimistic: true,
            onError: (error) => {
              if (error.code === "transport_outcome_unknown")
                setUncertain(true);
              else {
                command.current = null;
                setUncertain(false);
              }
            },
            onVersionConflict: () => {
              setConflict(true);
              void store.refresh().catch(() => {});
            },
          },
        );
      }}
    >
      {dialog.mode === "delete" ? (
        <p>{t("deleteBudgetConfirm", { name: dialog.row.name })}</p>
      ) : (
        <div className="budget-dialog-fields">
          <IonInput
            label={t("budgetName")}
            labelPlacement="stacked"
            fill="outline"
            value={name}
            disabled={uncertain || conflict}
            onIonInput={(event) => setName(event.detail.value ?? "")}
            required
          />
          {dialog.mode === "create" && (
            <IonInput
              label={t("budgetCurrency")}
              labelPlacement="stacked"
              fill="outline"
              value={currency}
              disabled={uncertain}
              maxlength={3}
              onIonInput={(event) => setCurrency(event.detail.value ?? "")}
              required
            />
          )}
        </div>
      )}
      {uncertain && <p role="status">{t("budgetUnconfirmed")}</p>}
      {conflict && <p role="status">{t("budgetConflictHelp")}</p>}
    </StandardModalLayout>
  );
}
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
  store,
  convergence,
  recoverySetup,
  budgetBackupSetup,
}: {
  controller: BrowserSession;
  welcomeComplete: boolean;
  timezone: string;
  selectedBudgetId: string | null;
  store: BudgetCollection;
  convergence: CollectionConvergence | undefined;
  recoverySetup?: (budgetId: string) => RecoverySetup;
  budgetBackupSetup?: (budgetId: string) => BudgetBackupScreen;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const [selected, setSelected] = useState<string | null>(selectedBudgetId);
  const [welcome, setWelcome] = useState(() => state.rows.length === 0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const lastRead = useRef(state.readGeneration);
  useEffect(() => {
    if (lastRead.current === state.readGeneration) return;
    lastRead.current = state.readGeneration;
    if (!dialog || dialog.mode === "create") return;
    if (state.pending.some((entry) => entry.status === "saving")) return;
    const current = state.rows.find((value) => value.id === dialog.row.id);
    if (!current || current.permission !== "owner") setDialog(null);
  }, [dialog, state.rows, state.pending, state.readGeneration]);
  const row = state.rows.find((value) => value.id === selected);
  const blocked = state.recoveryError || state.pending.length > 0;
  const editable = row?.permission === "owner" && !row.pending && !blocked;
  return (
    <>
      <Toolbar
        title={t("budgets")}
        rightContent={
          <>
            <IconButton
              ionIcon={refreshOutline}
              ariaLabel={t("refreshBudgets")}
              disabled={
                state.refreshing ||
                state.pending.some((entry) => entry.status === "saving")
              }
              onClick={() => {
                void request(store.refresh, { context: t("refreshBudgets") });
              }}
            />
            <IconButton
              ionIcon={addOutline}
              ariaLabel={t("createBudget")}
              disabled={blocked}
              onClick={() => setDialog({ mode: "create" })}
            />
            <IconButton
              ionIcon={pencilOutline}
              ariaLabel={t("renameBudget")}
              disabled={!editable}
              onClick={() => {
                if (row) setDialog({ mode: "rename", row });
              }}
            />
            {budgetBackupSetup && (
              <IconButton
                ionIcon={downloadOutline}
                ariaLabel={t("budgetBackupTitle")}
                disabled={!editable}
                onClick={() => {
                  if (row) setDialog({ mode: "backups", row });
                }}
              />
            )}
            {recoverySetup && (
              <IconButton
                ionIcon={keyOutline}
                ariaLabel={t("recoveryTitle")}
                disabled={!editable}
                onClick={() => {
                  if (row) setDialog({ mode: "recovery", row });
                }}
              />
            )}
            <IconButton
              ionIcon={trashOutline}
              ariaLabel={t("deleteBudget")}
              disabled={!editable}
              onClick={() => {
                if (row) setDialog({ mode: "delete", row });
              }}
            />
          </>
        }
      />
      <IonContent role="main">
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
          <table className="budgets-grid" aria-label={t("budgets")}>
            <thead>
              <tr>
                <th scope="col">{t("budgetName")}</th>
                <th scope="col">{t("budgetAccess")}</th>
              </tr>
            </thead>
            <tbody>
              {state.rows.map((value) => (
                <tr
                  key={value.id}
                  className={selected === value.id ? "selected" : ""}
                >
                  <td>
                    <button
                      type="button"
                      aria-pressed={selected === value.id}
                      onClick={() => setSelected(value.id)}
                      disabled={Boolean(value.pending)}
                    >
                      <strong>{value.name}</strong>
                      <span>
                        {value.pending
                          ? t("budgetRowStatus", {
                              currency: value.currency,
                              status: t(
                                value.pending === "saving"
                                  ? "saving"
                                  : "budgetPending",
                              ),
                            })
                          : value.currency}
                      </span>
                    </button>
                  </td>
                  <td>
                    {t(
                      value.permission === "owner"
                        ? "budgetOwner"
                        : value.permission === "edit"
                          ? "budgetEditor"
                          : "budgetViewer",
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
        (dialog.mode === "backups" ? (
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
        ) : (
          <BudgetDialog
            store={store}
            dialog={dialog}
            onClose={() => setDialog(null)}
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
      welcomeComplete={ready.bootstrap.welcomeComplete}
      timezone={ready.bootstrap.timezone}
      selectedBudgetId={ready.bootstrap.selectedBudgetId}
      store={ready.budgets}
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
