import {
  useCallback,
  useMemo,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  IonButton,
  IonItem,
  IonLabel,
  IonList,
  IonSegment,
  IonSegmentButton,
  IonText,
} from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  budgetOccurrencesSchema,
  historyViewBaseline,
  historyUndoContext,
  historyDeletionContext,
  type HistoryDeletionContext,
  historyPaymentPresentation,
  defaultHistoryCategoryColor,
  createDefaultCategoryColor,
  defaultAccountColor,
  initialScheduleForm,
  platformError,
  errorTranslationKey,
  type BrowserSession,
  type BudgetOccurrences,
  type BudgetOccurrenceCollection,
  type HistoryUndoContext,
} from "@essential-budget/platform";
import { arrowUndoOutline, trashOutline } from "ionicons/icons";
import { Icon } from "./components/Icon.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { BudgetIcon } from "./components/BudgetIcon.js";
import { DelayedSpinner } from "./components/DelayedSpinner.js";
import { HistoryUndoDialog, HistoryUndoBlocker } from "./HistoryUndoDialog.js";
import { HistoryDeleteDialog } from "./HistoryDeleteDialog.js";
import { ScheduleSummary } from "./ScheduleSummary.js";
import "./OccurrenceTransactions.scss";

function Field({
  label,
  children,
  name = false,
  simple = false,
  lines = "full",
}: {
  label: string;
  children: ReactNode;
  name?: boolean;
  simple?: boolean;
  lines?: "full" | "none";
}) {
  return (
    <IonItem
      lines={lines}
      className={
        name ? "history-name-field" : simple ? "history-simple-field" : ""
      }
    >
      <div className="history-field">
        <FieldLabel label={label} />
        <div className="history-field-value">{children}</div>
      </div>
    </IonItem>
  );
}
export function HistoryDetailDialog({
  controller,
  store,
  original,
  historyId,
  currency,
  dark,
  initialAction,
  onClose,
  onRefresh,
}: {
  controller: BrowserSession;
  store: BudgetOccurrenceCollection;
  original: BudgetOccurrences;
  historyId: string;
  currency: string;
  dark: boolean;
  initialAction: "view" | "undo" | "delete";
  onClose(): void;
  onRefresh(): void;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const { request } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [baseline] = useState(() => historyViewBaseline(original, historyId));
  const [tab, setTab] = useState<"event" | "flow">("event");
  const [undoOpen, setUndoOpen] = useState(false);
  const [deletionOpen, setDeletionOpen] = useState(false);
  const [loaded, setLoaded] = useState<{
    context: HistoryUndoContext;
    deletion: HistoryDeletionContext;
    presentation: ReturnType<typeof historyPaymentPresentation>;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const history = baseline.history;
  const writable = state.permission === "owner" || state.permission === "edit";
  useEffect(() => {
    if (
      state.closed ||
      state.permission === null ||
      state.budgetId !== history.budgetId
    )
      onClose();
  }, [
    state.closed,
    state.permission,
    state.budgetId,
    history.budgetId,
    onClose,
  ]);
  useEffect(() => {
    if (loaded) return;
    const owner = new AbortController();
    setError(null);
    setLoaded(null);
    void request(
      async ({ signal }) => {
        const ready = controller.ready();
        const archive = await ready.data.readHistoryTransactions(
          ready.context,
          baseline.request,
          { signal },
        );
        return {
          context: historyUndoContext(original, historyId, archive),
          deletion: historyDeletionContext(original, historyId, archive),
          presentation: historyPaymentPresentation(baseline, archive),
        };
      },
      {
        context: t("historyView"),
        signal: owner.signal,
        showErrorToast: false,
      },
    ).then((result) => {
      if (owner.signal.aborted) return;
      if (result.ok) {
        setLoaded(result.data);
        if (initialAction === "undo") setUndoOpen(true);
        if (initialAction === "delete") setDeletionOpen(true);
      } else setError(result.error);
    });
    return () => owner.abort();
  }, [
    controller,
    original,
    historyId,
    baseline,
    initialAction,
    request,
    t,
    attempt,
    loaded,
  ]);
  const readCurrentArchive = useCallback(
    async (signal: AbortSignal) => {
      await store.refresh();
      if (signal.aborted) throw platformError("cancelled");
      const current = store.getSnapshot();
      if (
        current.closed ||
        (current.permission !== "owner" && current.permission !== "edit")
      )
        throw platformError("denied");
      if (
        current.recoveryError ||
        current.error ||
        current.refreshing ||
        current.pending.length ||
        current.scopeRevision < current.latestRevision
      )
        throw platformError("retry_later");
      const data = budgetOccurrencesSchema.parse(current.data);
      const next = historyViewBaseline(data, historyId);
      const ready = controller.ready();
      const archive = await ready.data.readHistoryTransactions(
        ready.context,
        next.request,
        { signal },
      );
      return { data, archive };
    },
    [store, controller, historyId],
  );
  const readCurrent = useCallback(
    async (signal: AbortSignal) => {
      const { data, archive } = await readCurrentArchive(signal);
      return historyUndoContext(data, historyId, archive);
    },
    [readCurrentArchive, historyId],
  );
  const readCurrentDeletion = useCallback(
    async (signal: AbortSignal) => {
      const { data, archive } = await readCurrentArchive(signal);
      return historyDeletionContext(data, historyId, archive);
    },
    [readCurrentArchive, historyId],
  );
  const closeUndo = useCallback(() => setUndoOpen(false), []);
  const closeDeletion = useCallback(() => setDeletionOpen(false), []);
  const locale = preferences.formatLocale;
  const money = (amount: number) =>
    NumberUtils.formatCurrency(amount, currency, locale);
  const color = defaultHistoryCategoryColor(history.categorySnapshot, dark);
  const presentation = loaded?.presentation;
  const flow = state.data?.flows.find((row) => row.id === history.flowId);
  const category = state.data?.categories.find(
    (row) => row.id === flow?.categoryId,
  );
  const account = state.data?.accounts.find(
    (row) => row.id === flow?.accountId,
  );
  const destination = state.data?.accounts.find(
    (row) => row.id === flow?.transferToAccountId,
  );
  const currentCategories = useMemo(
    () =>
      (state.data?.categories ?? []).map((row) => ({ ...row, pending: null })),
    [state.data?.categories],
  );
  const currentColor = useMemo(
    () => createDefaultCategoryColor(currentCategories, dark),
    [currentCategories, dark],
  );
  const currentCategory = currentCategories.find(
    (row) => row.id === category?.id,
  );
  const actionDisabled =
    !writable ||
    state.refreshing ||
    state.error !== null ||
    state.recoveryError ||
    state.pending.length > 0 ||
    state.scopeRevision < state.latestRevision ||
    !loaded;
  const undoDisabled = actionDisabled || loaded?.context.blocker !== null;
  return (
    <>
      <StandardModalLayout
        isOpen
        title={t("historyTitle")}
        onClose={onClose}
        busy={undoOpen || deletionOpen}
        className="history-detail-dialog"
      >
        <div className="history-detail">
          <IonSegment
            value={tab}
            onIonChange={(event) => {
              if (
                event.detail.value === "event" ||
                event.detail.value === "flow"
              )
                setTab(event.detail.value);
            }}
          >
            <IonSegmentButton value="event">
              <IonLabel>{t("historyEvent")}</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="flow">
              <IonLabel>{t("gridFlow")}</IonLabel>
            </IonSegmentButton>
          </IonSegment>
          {tab === "event" ? (
            <IonList inset>
              <Field name label={t("historyEventName")}>
                <IonText>{history.name}</IonText>
              </Field>
              <Field label={t("gridAccount")}>
                <div className="icon-container">
                  <BudgetIcon
                    name={history.accountSnapshot.iconName}
                    color={defaultAccountColor(0, dark)}
                  />
                </div>
                <IonText>{history.accountSnapshot.name}</IonText>
              </Field>
              <Field label={t("gridCategory")}>
                <div className="icon-container">
                  <BudgetIcon
                    name={history.categorySnapshot.iconName ?? "FolderKanban"}
                    color={color}
                  />
                </div>
                <IonText>{history.categorySnapshot.name}</IonText>
              </Field>
              {history.transferSnapshot && (
                <Field label={t("historyDestination")}>
                  <div className="icon-container">
                    <BudgetIcon
                      name={history.transferSnapshot.iconName}
                      color={defaultAccountColor(0, dark)}
                    />
                  </div>
                  <IonText>{history.transferSnapshot.name}</IonText>
                </Field>
              )}
              {presentation?.splitAmount ? (
                <IonItem lines="full">
                  <div className="history-amounts">
                    <div>
                      <FieldLabel label={t("historyActualAmount")} />
                      <div className="history-actual-value">
                        <IonText>{money(presentation.actualAmount)}</IonText>
                        {presentation.difference !== 0 && (
                          <IonText
                            className="history-difference"
                            color={
                              presentation.difference > 0
                                ? "warning"
                                : "success"
                            }
                          >
                            {t(
                              presentation.difference > 0
                                ? "transactionOver"
                                : "transactionUnder",
                              {
                                amount: money(
                                  Math.abs(presentation.difference),
                                ),
                              },
                            )}
                          </IonText>
                        )}
                      </div>
                    </div>
                    <div>
                      <FieldLabel label={t("historyBudgetedAmount")} />
                      <IonText>{money(presentation.plannedAmount)}</IonText>
                    </div>
                  </div>
                </IonItem>
              ) : (
                <Field simple label={t("historyAmount")}>
                  <IonText>{money(history.amount)}</IonText>
                </Field>
              )}
              <IonItem lines="full">
                <div className="history-field-group">
                  <div>
                    <FieldLabel
                      label={t(
                        history.status === "deleted"
                          ? "historyDeletedDate"
                          : "historyResolvedDate",
                      )}
                    />
                    <IonText>
                      {DateUtils.formatDate(
                        DateUtils.toDateOnlyString(
                          new Date(history.createdAt),
                          session.timeZone,
                        ),
                        locale,
                        preferences.dateFormat ?? "short",
                      )}
                    </IonText>
                  </div>
                  <div>
                    <FieldLabel label={t("plannerDue")} />
                    <IonText>
                      {DateUtils.formatDate(
                        history.dueDate,
                        locale,
                        preferences.dateFormat ?? "short",
                      )}
                    </IonText>
                  </div>
                </div>
              </IonItem>
              {history.paidDate && (
                <Field simple label={t("historyPaid")}>
                  <IonText>
                    {DateUtils.formatDate(
                      history.paidDate,
                      locale,
                      preferences.dateFormat ?? "short",
                    )}
                  </IonText>
                </Field>
              )}
              {presentation && presentation.payments.length > 0 && (
                <IonItem lines="full" className="occurrence-transactions-item">
                  <section
                    className="occurrence-transactions"
                    aria-label={t("transactions")}
                  >
                    <FieldLabel label={t("transactions")} />
                    <div className="transaction-progress history-progress">
                      <div
                        className="transaction-progress-track"
                        role="progressbar"
                        aria-label={t("transactionProgress")}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={presentation.progress.progressWidth}
                        aria-valuetext={new Intl.NumberFormat(locale, {
                          style: "percent",
                          maximumFractionDigits: 0,
                        }).format(presentation.progress.progress / 100)}
                      >
                        <div
                          style={{
                            width: `${presentation.progress.progressWidth}%`,
                            backgroundColor: `var(--ion-color-${presentation.progress.progressTone})`,
                          }}
                        />
                      </div>
                      <div className="history-progress-label">
                        <IonText color="medium">
                          <small>
                            {t("transactionProgressAmounts", {
                              total: money(presentation.actualAmount),
                              planned: money(presentation.plannedAmount),
                            })}
                            {presentation.difference !== 0 && (
                              <span
                                className={
                                  presentation.difference > 0
                                    ? "transaction-over"
                                    : "transaction-under"
                                }
                                data-direction={history.categorySnapshot.type}
                              >
                                {" "}
                                {t(
                                  presentation.difference > 0
                                    ? "transactionOver"
                                    : "transactionUnder",
                                  {
                                    amount: money(
                                      Math.abs(presentation.difference),
                                    ),
                                  },
                                )}
                              </span>
                            )}
                          </small>
                        </IonText>
                        <IonText color={presentation.progress.detailTextTone}>
                          <small>
                            {new Intl.NumberFormat(locale, {
                              style: "percent",
                              maximumFractionDigits: 0,
                            }).format(presentation.progress.progress / 100)}
                          </small>
                        </IonText>
                      </div>
                    </div>
                    <ul className="history-payments">
                      {presentation.payments.map((payment) => (
                        <li
                          className="transaction-row"
                          key={payment.id}
                          data-history-payment={payment.id}
                        >
                          <div className="transaction-row-values">
                            <IonText>
                              <small>
                                {DateUtils.formatDate(
                                  payment.date,
                                  locale,
                                  preferences.dateFormat ?? "short",
                                )}
                              </small>
                            </IonText>
                            {payment.description && (
                              <div
                                className="transaction-row-description"
                                title={payment.description}
                              >
                                <IonText color="medium-shade">
                                  <small>{payment.description}</small>
                                </IonText>
                              </div>
                            )}
                          </div>
                          <div className="transaction-row-amount">
                            <IonText>
                              <strong>{money(payment.amount)}</strong>
                            </IonText>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </IonItem>
              )}
              <Field simple label={t("historyNotes")}>
                <IonText className="history-notes">
                  {history.description ?? ""}
                </IonText>
              </Field>
              <div className="history-undo-section">
                {!loaded && !error && (
                  <DelayedSpinner inline message={t("historyOpening")} />
                )}
                {error !== null && (
                  <div role="alert" className="budget-notice">
                    <p>{t(errorTranslationKey(error), { ns: "errors" })}</p>
                    <IonButton onClick={() => setAttempt((value) => value + 1)}>
                      {t("retry")}
                    </IonButton>
                    <IonButton onClick={onRefresh}>
                      {t("historyRefresh")}
                    </IonButton>
                  </div>
                )}
                {loaded && (
                  <>
                    <HistoryUndoBlocker context={loaded.context} />
                    <IonButton
                      expand="block"
                      fill="clear"
                      color="danger"
                      aria-label={t("historyUndo")}
                      disabled={undoDisabled}
                      onClick={() => setUndoOpen(true)}
                    >
                      <Icon ionIcon={arrowUndoOutline} slot="start" />
                      {t(
                        history.status === "deleted"
                          ? "historyUndoDeletionAction"
                          : "historyUndoResolutionAction",
                      )}
                    </IonButton>
                    <IonButton
                      expand="block"
                      fill="clear"
                      color="danger"
                      disabled={actionDisabled}
                      onClick={() => setDeletionOpen(true)}
                    >
                      <Icon ionIcon={trashOutline} slot="start" />
                      {t("historyRemove")}
                    </IonButton>
                  </>
                )}
              </div>
            </IonList>
          ) : (
            <>
              {state.error && (
                <p role="alert" className="ion-padding">
                  {t(errorTranslationKey(state.error), { ns: "errors" })}
                </p>
              )}
              {flow ? (
                <IonList inset>
                  <Field name label={t("flowName")}>
                    <IonText>{flow.name}</IonText>
                  </Field>
                  <Field label={t("gridAccount")}>
                    <div className="icon-container">
                      {account && (
                        <BudgetIcon
                          name={account.iconName}
                          color={defaultAccountColor(
                            state.data!.accounts.findIndex(
                              (row) => row.id === account.id,
                            ),
                            dark,
                          )}
                        />
                      )}
                    </div>
                    <IonText>{account?.name}</IonText>
                  </Field>
                  <Field label={t("gridCategory")}>
                    <div className="icon-container">
                      {currentCategory && (
                        <BudgetIcon
                          name={currentCategory.iconName ?? "FolderKanban"}
                          color={currentColor(currentCategory)}
                        />
                      )}
                    </div>
                    <IonText>{category?.name}</IonText>
                  </Field>
                  {destination && (
                    <Field label={t("historyDestination")}>
                      <IonText>{destination.name}</IonText>
                    </Field>
                  )}
                  <IonItem lines="none">
                    <div className="history-field">
                      <FieldLabel label={t("flowScheduleCount")} />
                    </div>
                  </IonItem>
                  {flow.schedules.map((schedule, index) => (
                    <IonItem
                      key={schedule.id}
                      className="history-schedule-item"
                      lines="none"
                    >
                      <ScheduleSummary
                        dateFormat={preferences.dateFormat ?? "short"}
                        draft={initialScheduleForm(
                          schedule,
                          history.dueDate,
                          currency,
                          locale,
                          schedule.id,
                        )}
                        currency={currency}
                        locale={locale}
                        spansPeriod={flow.spansPeriod}
                        number={index + 1}
                      />
                    </IonItem>
                  ))}
                  {flow.description && (
                    <Field simple lines="none" label={t("historyNotes")}>
                      <IonText className="history-notes">
                        {flow.description}
                      </IonText>
                    </Field>
                  )}
                </IonList>
              ) : (
                !state.error && (
                  <IonList inset>
                    <IonItem>
                      <IonLabel>
                        <h2 className="history-missing" role="status">
                          {t("historyMissingFlow")}
                        </h2>
                      </IonLabel>
                    </IonItem>
                  </IonList>
                )
              )}
              {flow && (
                <IonList inset>
                  <p className="history-current-note">
                    {t("historyCurrentFlowHelp")}
                  </p>
                </IonList>
              )}
            </>
          )}
        </div>
      </StandardModalLayout>
      {deletionOpen && loaded && (
        <HistoryDeleteDialog
          store={store}
          context={loaded.deletion}
          currency={currency}
          readCurrent={readCurrentDeletion}
          onClose={closeDeletion}
          onCommitted={onClose}
          onUseCurrent={onRefresh}
        />
      )}
      {undoOpen && loaded && (
        <HistoryUndoDialog
          store={store}
          context={loaded.context}
          currency={currency}
          readCurrent={readCurrent}
          onClose={closeUndo}
          onCommitted={onClose}
          onUseCurrent={onRefresh}
        />
      )}
    </>
  );
}
