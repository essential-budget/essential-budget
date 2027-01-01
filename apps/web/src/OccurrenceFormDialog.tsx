import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton, IonList, IonText } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  errorTranslationKey,
  initialOccurrenceForm,
  occurrenceFormBaseline,
  occurrenceFormCommand,
  occurrenceFormDirty,
  occurrenceFormInput,
  occurrenceEditorIntent,
  transactionFormBaseline,
  transactionFormEditable,
  rebaseTransactionEditor,
  NumberUtils,
  platformError,
  platformErrorSchema,
  projectBudgetOccurrences,
  type BudgetOccurrenceCollection,
  type BudgetOccurrences,
  type OccurrenceFormBaseline,
  type OccurrenceFormDraft,
  type OccurrenceWriteIntent,
  type TransactionFormBaseline,
  type TransactionFormDraft,
  type PlannerOccurrenceRow,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { focusOnOpen } from "./components/focusOnOpen.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { OccurrenceFields } from "./OccurrenceFields.js";
import { useTransactionEditor } from "./useTransactionEditor.js";
import { OccurrenceTransactions } from "./OccurrenceTransactions.js";
import "./OccurrenceFormDialog.scss";

/** One mounted dialog keeps one original target, draft and uncertain intent. */
export function OccurrenceFormDialog({
  store,
  baseline,
  original,
  transactionBaseline,
  transactionPrefill = null,
  period,
  currency,
  onClose,
  onParent,
}: {
  store: BudgetOccurrenceCollection;
  baseline: OccurrenceFormBaseline;
  original: BudgetOccurrences;
  transactionBaseline: TransactionFormBaseline;
  transactionPrefill?: TransactionFormDraft | null;
  period: PlannerOccurrenceRow["badgePeriod"];
  currency: string;
  onClose(): void;
  onParent(): void;
}) {
  const { t } = useTranslation();
  const { preferences, session } = useLocaleSession();
  const { request, requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [format] = useState(() => ({
    currency,
    locale: preferences.formatLocale,
  }));
  const [initial] = useState(() =>
    initialOccurrenceForm(baseline, format.currency, format.locale),
  );
  const [draft, setDraft] = useState(initial);
  const [openingWritable] = useState(
    () => state.permission === "owner" || state.permission === "edit",
  );
  const transactions = useTransactionEditor(
    transactionBaseline,
    format.currency,
    format.locale,
    () => DateUtils.toDateOnlyString(new Date(), session.timeZone),
    openingWritable && transactionBaseline.category.type !== "transfer"
      ? transactionPrefill
      : null,
  );
  const [pinned, setPinned] = useState(false);
  const [conflictEpoch, setConflictEpoch] = useState(0);
  const [showConflict, setShowConflict] = useState(false);
  const [readingConflict, setReadingConflict] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [serverName, setServerName] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<{
    baseline: OccurrenceFormBaseline;
    fields: OccurrenceFormDraft;
    data: BudgetOccurrences;
    transactions: TransactionFormBaseline;
  } | null>(null);
  const [conflictError, setConflictError] = useState<unknown>(null);
  const command = useRef<OccurrenceWriteIntent | null>(null);
  const retryOperation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const nameInput = useRef<HTMLIonInputElement | null>(null);
  const writable = state.permission === "owner" || state.permission === "edit";
  const readOnly = !writable;
  const conflict = conflictEpoch > 0;
  const pending = state.pending.some(
    (entry) =>
      entry.requestId === command.current?.requestId &&
      entry.status === "saving",
  );
  const referencesBlocked =
    state.data === null ||
    state.refreshing ||
    state.error !== null ||
    state.scopeRevision < state.latestRevision ||
    state.pending.some(
      (entry) => entry.requestId !== command.current?.requestId,
    );
  const disabled =
    pinned || conflict || readOnly || state.closed || state.recoveryError;
  const input = state.data
    ? occurrenceFormInput(
        draft,
        baseline,
        state.data.accounts,
        state.data.categories,
        format.currency,
        format.locale,
      )
    : null;
  const title = t(readOnly ? "viewOccurrence" : "editOccurrence");
  const beginConflict = () => {
    setConflictEpoch((value) => value + 1);
    setShowConflict(true);
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      retryOperation.current?.abort();
    };
  }, []);
  useEffect(() => {
    const flow = state.data?.flows.find((row) => row.id === baseline.flowId);
    const schedule = flow?.schedules.find(
      (row) => row.id === baseline.scheduleId,
    );
    if (
      state.closed ||
      state.permission === null ||
      (openingWritable && !writable) ||
      state.budgetId !== baseline.budgetId ||
      (state.data &&
        (!schedule ||
          schedule.resolvedPositions.includes(baseline.position) ||
          schedule.deletedPositions.includes(baseline.position)))
    )
      onClose();
  }, [
    state.closed,
    state.permission,
    state.budgetId,
    state.data,
    openingWritable,
    writable,
    baseline,
    onClose,
  ]);
  useEffect(() => {
    if (!conflictEpoch) return;
    const owner = new AbortController();
    setReadingConflict(true);
    setReviewed(null);
    setServerName(null);
    setConflictError(null);
    void requestOrThrow(store.refresh, {
      context: t("updateConflict"),
      signal: owner.signal,
      showErrorToast: false,
    })
      .then(() => {
        if (owner.signal.aborted) return;
        const current = store.getSnapshot();
        if (!current.data || current.scopeRevision < current.latestRevision)
          throw platformError("retry_later");
        const flow = current.data.flows.find(
          (row) => row.id === baseline.flowId,
        );
        if (!flow) throw platformError("not_found");
        setServerName(flow.name);
        const target = occurrenceFormBaseline(current.data, {
          budgetId: baseline.budgetId,
          flowId: baseline.flowId,
          scheduleId: baseline.scheduleId,
          position: baseline.position,
          dueDate: baseline.dueDate,
        });
        setReviewed({
          baseline: target,
          data: current.data,
          fields: initialOccurrenceForm(target, format.currency, format.locale),
          transactions: transactionFormBaseline(current.data, {
            budgetId: target.budgetId,
            flowId: target.flowId,
            scheduleId: target.scheduleId,
            position: target.position,
            dueDate: target.dueDate,
          }),
        });
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setConflictError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReadingConflict(false);
      });
    return () => owner.abort();
  }, [conflictEpoch, baseline, store, format, requestOrThrow, t]);
  const save = async (signal: AbortSignal, review: typeof reviewed = null) => {
    const target = review?.baseline ?? baseline;
    const current = store.getSnapshot();
    if (
      current.closed ||
      (current.permission !== "owner" && current.permission !== "edit")
    )
      throw platformError("denied");
    if (conflict && target === baseline)
      throw platformError("version_conflict");
    if (!command.current) {
      if (
        !current.data ||
        current.refreshing ||
        current.error ||
        current.scopeRevision < current.latestRevision ||
        current.pending.length ||
        current.recoveryError
      )
        throw platformError("retry_later");
      const fields = occurrenceFormInput(
        draft,
        target,
        current.data.accounts,
        current.data.categories,
        format.currency,
        format.locale,
      );
      if (!fields) throw platformError("invalid_input");
      const peers = projectBudgetOccurrences(current.data, {
        from: fields.payOnDate,
        until: fields.payOnDate,
        locale: format.locale,
      });
      const requestId = crypto.randomUUID();
      const change = occurrenceFormDirty(initial, draft)
        ? occurrenceFormCommand(requestId, target, fields, {
            budgetId: current.budgetId,
            occurrences: peers.openOccurrences,
          })
        : null;
      const captured = transactions.capture();
      const rows = review
        ? rebaseTransactionEditor(
            transactionBaseline.transactions,
            captured,
            review.transactions.transactions,
          )
        : captured;
      const value = occurrenceEditorIntent(
        requestId,
        review?.data ?? original,
        {
          budgetId: target.budgetId,
          flowId: target.flowId,
          scheduleId: target.scheduleId,
          position: target.position,
          dueDate: target.dueDate,
        },
        change,
        rows,
        current.data,
      );
      if (!value) return;
      command.current = value;
      setPinned(true);
    }
    const value = command.current;
    await requestOrThrow(
      async () => {
        try {
          return await (store
            .getSnapshot()
            .pending.some((entry) => entry.requestId === value.requestId)
            ? store.retry(value.requestId)
            : store.mutate(value));
        } catch (failure) {
          const error = platformErrorSchema.safeParse(failure);
          if (
            error.success &&
            error.data.code !== "transport_outcome_unknown"
          ) {
            command.current = null;
            if (mounted.current) setPinned(false);
          }
          throw failure;
        }
      },
      {
        context: title,
        signal,
        optimistic: true,
        showErrorToast: false,
        onVersionConflict: beginConflict,
        onError: (error) => {
          if (error.code === "transport_outcome_unknown") {
            setConflictEpoch(0);
            setShowConflict(false);
          }
          if (error.code === "denied" || error.code === "not_found")
            void store.refresh().catch(() => {});
        },
      },
    );
  };
  const retryChanges = async () => {
    if (!reviewed || retryOperation.current || readingConflict || !writable)
      return;
    const owner = new AbortController();
    retryOperation.current = owner;
    setRetrying(true);
    setConflictError(null);
    try {
      await save(owner.signal, reviewed);
      if (!owner.signal.aborted) onClose();
    } catch (error) {
      if (!owner.signal.aborted) setConflictError(error);
    } finally {
      if (retryOperation.current === owner) retryOperation.current = null;
      if (!owner.signal.aborted) setRetrying(false);
    }
  };
  return (
    <>
      <StandardModalLayout
        isOpen
        title={title}
        className="occurrence-form-dialog"
        onClose={onClose}
        onPresented={() => {
          if (!readOnly) void focusOnOpen(nameInput.current);
        }}
        busy={showConflict || retrying}
        dirty={
          !readOnly &&
          (occurrenceFormDirty(initial, draft) || transactions.dirty)
        }
        {...(writable ? { onSave: (signal: AbortSignal) => save(signal) } : {})}
        saveDisabled={
          conflict ||
          pending ||
          state.recoveryError ||
          (!pinned && (referencesBlocked || input === null))
        }
      >
        {state.pending.some(
          (entry) =>
            entry.requestId === command.current?.requestId &&
            entry.status === "uncertain",
        ) && (
          <p role="status" className="budget-notice">
            {t("occurrenceUnconfirmed")}
          </p>
        )}
        {state.recoveryError && (
          <div className="budget-notice" role="alert">
            <p>{t("budgetRecoveryError")}</p>
            <IonButton onClick={store.recover}>{t("retry")}</IonButton>
          </div>
        )}
        {state.error && (
          <div className="budget-notice" role="alert">
            <p>{t(errorTranslationKey(state.error), { ns: "errors" })}</p>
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
        {conflict && !showConflict && (
          <div className="budget-notice">
            <IonButton onClick={() => setShowConflict(true)}>
              {t("updateConflict")}
            </IonButton>
          </div>
        )}
        <IonList className="eb-form occurrence-edit-form" inset>
          <div className="top-row">
            <IonText className="ion-padding-horizontal occurrence-text">
              {period
                ? t("occurrencePaymentPeriod", {
                    position: baseline.position,
                    period: t(`plannerPeriod_${period.unit}`, {
                      count: period.count,
                    }),
                  })
                : t("occurrencePayment", { position: baseline.position })}
            </IonText>
            <button
              type="button"
              className="ion-padding-horizontal occurrence-text occurrence-parent-link"
              disabled={pinned || conflict || retrying}
              onClick={(event) => {
                const modal =
                  event.currentTarget.closest<HTMLIonModalElement>("ion-modal");
                void modal?.dismiss(undefined, "parent").then((dismissed) => {
                  if (dismissed) onParent();
                });
              }}
            >
              {t("occurrenceParent")}
            </button>
          </div>
          <OccurrenceFields
            dateFormat={preferences.dateFormat ?? "short"}
            baseline={baseline}
            draft={draft}
            onChange={setDraft}
            disabled={disabled}
            readOnly={readOnly}
            accounts={state.data?.accounts ?? []}
            categories={state.data?.categories ?? []}
            currency={format.currency}
            locale={format.locale}
            nameInput={nameInput}
          />
          {transactionBaseline.category.type !== "transfer" && (
            <OccurrenceTransactions
              dateFormat={preferences.dateFormat ?? "short"}
              editor={transactions}
              baseline={transactionBaseline}
              planned={
                input?.amount ??
                baseline.change?.amount ??
                baseline.schedule.amount
              }
              currency={format.currency}
              locale={format.locale}
              disabled={Boolean(disabled)}
              readOnly={readOnly}
            />
          )}
        </IonList>
      </StandardModalLayout>
      {showConflict && (
        <VersionConflictModal
          name={initial.name}
          description={t("occurrenceChangedSinceOpen")}
          serverName={serverName}
          busy={readingConflict || retrying}
          retryDisabled={!reviewed || state.recoveryError || referencesBlocked}
          error={conflictError}
          onClose={() => setShowConflict(false)}
          onRefresh={beginConflict}
          onRetry={() => {
            void retryChanges();
          }}
          onUseServerVersion={onClose}
          preview={
            reviewed ? (
              <dl className="occurrence-conflict-preview">
                <dt>{t("occurrenceName")}</dt>
                <dd>{reviewed.fields.name}</dd>
                <dt>{t("scheduleAmount")}</dt>
                <dd>{reviewed.fields.amountText}</dd>
                <dt>{t("occurrencePayOn")}</dt>
                <dd>
                  {DateUtils.formatDate(
                    reviewed.fields.payOnDate,
                    format.locale,
                    preferences.dateFormat ?? "short",
                  )}
                </dd>
                <dt>{t("gridCategory")}</dt>
                <dd>
                  {
                    reviewed.data.categories.find(
                      (row) =>
                        row.id ===
                        (reviewed.baseline.change?.categoryId ??
                          reviewed.baseline.flow.categoryId),
                    )?.name
                  }
                </dd>
                <dt>{t("gridAccount")}</dt>
                <dd>
                  {
                    reviewed.data.accounts.find(
                      (row) => row.id === reviewed.fields.accountId,
                    )?.name
                  }
                </dd>
                {reviewed.fields.transferToAccountId && (
                  <>
                    <dt>{t("flowToAccount")}</dt>
                    <dd>
                      {
                        reviewed.data.accounts.find(
                          (row) =>
                            row.id === reviewed.fields.transferToAccountId,
                        )?.name
                      }
                    </dd>
                  </>
                )}
                <dt>{t("plannerStatus")}</dt>
                <dd>
                  {t(
                    reviewed.fields.status === "scheduled"
                      ? "plannerScheduled"
                      : "occurrencePaid",
                  )}
                </dd>
                <dt>{t("flowNotes")}</dt>
                <dd>{reviewed.fields.description || "\u00a0"}</dd>
                <dt>{t("transactions")}</dt>
                <dd>
                  <p>{t("transactionConflictHelp")}</p>
                  {reviewed.transactions.transactions.length === 0 ? (
                    t("transactionNone")
                  ) : (
                    <ul>
                      {reviewed.transactions.transactions.map((row) => (
                        <li key={row.id}>
                          {t(
                            row.description
                              ? "transactionSummaryDescription"
                              : "transactionSummary",
                            {
                              date: DateUtils.formatDate(
                                row.date,
                                format.locale,
                                preferences.dateFormat ?? "short",
                              ),
                              amount: NumberUtils.formatCurrency(
                                row.amount,
                                format.currency,
                                format.locale,
                              ),
                              description: row.description ?? "",
                            },
                          )}
                          {!transactionFormEditable(row) && (
                            <p>{t("transactionProtected")}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </dl>
            ) : undefined
          }
        />
      )}
    </>
  );
}
