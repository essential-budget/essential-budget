import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonAccordion,
  IonAccordionGroup,
  IonButton,
  IonButtons,
  IonItem,
  IonLabel,
} from "@ionic/react";
import {
  addOutline,
  alertCircleOutline,
  chevronDownOutline,
} from "ionicons/icons";
import { Trash } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  budgetFormNameIssue,
  flowFormBaseline,
  flowFormCommand,
  flowFormDirty,
  flowFormInput,
  flowFormReviewedSchedules,
  flowFormRemovedSchedules,
  flowFormTimingTargets,
  readFlowScheduleImpacts,
  initialFlowForm,
  initialScheduleForm,
  scheduleFormInput,
  platformError,
  platformErrorSchema,
  refreshFinancialCollections,
  type AccountCollection,
  type CategoryCollection,
  type FlowCollection,
  type FlowCommand,
  type FlowEntity,
  type BrowserSession,
  type ScheduleDeletionImpact,
  type ScheduleTimingImpact,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { focusOnOpen } from "./components/focusOnOpen.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { FlowFields } from "./FlowFields.js";
import { ScheduleFields } from "./ScheduleFields.js";
import { ScheduleSummary } from "./ScheduleSummary.js";
import {
  ScheduleDeleteDialog,
  ScheduleDeletionSummary,
} from "./ScheduleDeleteDialog.js";
import { Icon } from "./components/Icon.js";
import { IconButton } from "./components/IconButton.js";
import { useFlowScheduleReview } from "./useFlowScheduleReview.js";
import {
  ScheduleReviewNote,
  ScheduleTimingSummary,
} from "./ScheduleReviewNote.js";
import "./FlowFormDialog.scss";

/** One mounted editor owns one complete baseline and one exact uncertain command. */
export function FlowFormDialog({
  controller,
  store,
  accountStore,
  categoryStore,
  flow,
  currency,
  dark,
  onClose,
  onDelete,
}: {
  controller: BrowserSession;
  store: FlowCollection;
  accountStore: AccountCollection;
  categoryStore: CategoryCollection;
  flow: Readonly<FlowEntity> | null;
  currency: string;
  dark: boolean;
  onClose(): void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const { preferences, session } = useLocaleSession();
  const { requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const accounts = useSyncExternalStore(
    accountStore.subscribe,
    accountStore.getSnapshot,
  );
  const categories = useSyncExternalStore(
    categoryStore.subscribe,
    categoryStore.getSnapshot,
  );
  const [baseline] = useState(() =>
    flow ? flowFormBaseline(flow, state.confirmed) : null,
  );
  const [openingWritable] = useState(
    () => state.permission === "owner" || state.permission === "edit",
  );
  const [format] = useState(() => ({
    currency,
    locale: preferences.formatLocale,
    today: DateUtils.toDateOnlyString(new Date(), session.timeZone),
  }));
  const [initial] = useState(() =>
    initialFlowForm(
      baseline,
      format.today,
      format.currency,
      format.locale,
      crypto.randomUUID(),
    ),
  );
  const [draft, setDraft] = useState(initial);
  const [expanded, setExpanded] = useState<string[]>(
    initial.schedules.length === 1 ? [initial.schedules[0]!.key] : [],
  );
  const [removeKey, setRemoveKey] = useState<string | null>(null);
  const [removalImpacts, setRemovalImpacts] = useState<
    ScheduleDeletionImpact[]
  >([]);
  const [conflictRemovalImpacts, setConflictRemovalImpacts] = useState<
    ScheduleDeletionImpact[]
  >([]);
  const [conflictTimingImpacts, setConflictTimingImpacts] = useState<
    ScheduleTimingImpact[]
  >([]);
  const [pinned, setPinned] = useState(false);
  const [conflictEpoch, setConflictEpoch] = useState(0);
  const [showConflict, setShowConflict] = useState(false);
  const [conflictFlow, setConflictFlow] = useState<Readonly<FlowEntity> | null>(
    null,
  );
  const [conflictReviewReady, setConflictReviewReady] = useState(false);
  const [conflictError, setConflictError] = useState<unknown>(null);
  const [readingConflict, setReadingConflict] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const command = useRef<FlowCommand | null>(null);
  const retryOperation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const nameInput = useRef<HTMLIonInputElement | null>(null);
  const conflict = conflictEpoch > 0;
  const writable = state.permission === "owner" || state.permission === "edit";
  const readOnly = !writable;
  const referencesBlocked =
    accounts.closed ||
    categories.closed ||
    accounts.recoveryError ||
    categories.recoveryError ||
    accounts.pending.length > 0 ||
    categories.pending.length > 0;
  const disabled =
    removeKey !== null ||
    pinned ||
    conflict ||
    readOnly ||
    state.recoveryError ||
    accounts.closed ||
    categories.closed ||
    accounts.recoveryError ||
    categories.recoveryError;
  const nameIssue = budgetFormNameIssue(
    draft.name,
    state.rows,
    baseline?.id ?? null,
  );
  const nameError =
    nameIssue === "required"
      ? t("flowNameRequired")
      : nameIssue === "invalid"
        ? t("flowNameInvalid")
        : nameIssue === "duplicate"
          ? t("flowNameDuplicate", { name: draft.name.trim() })
          : "";
  const input = flowFormInput(
    draft,
    state.budgetId,
    accounts.confirmed,
    categories.confirmed,
    format.currency,
    format.locale,
  );
  const title = t(
    baseline ? (readOnly ? "viewFlow" : "editFlow") : "createFlow",
  );
  const pending = state.pending.some(
    (entry) =>
      entry.requestId === command.current?.requestId &&
      entry.status === "saving",
  );
  const removing = draft.schedules.find(
    (schedule) => schedule.key === removeKey,
  );
  const beginConflict = () => {
    setConflictEpoch((epoch) => epoch + 1);
    setShowConflict(true);
  };
  const scheduleReview = useFlowScheduleReview({
    controller,
    baseline,
    draft,
    currency: format.currency,
    locale: format.locale,
    latestRevision: state.latestRevision,
    readOnly,
    suspended: pinned || conflict || state.closed,
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      retryOperation.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      state.closed ||
      state.permission === null ||
      (openingWritable && !writable) ||
      (baseline &&
        (baseline.budgetId !== state.budgetId ||
          !state.confirmed.some((row) => row.id === baseline.id)))
    )
      onClose();
  }, [
    state.closed,
    state.permission,
    state.budgetId,
    state.confirmed,
    openingWritable,
    writable,
    baseline,
    onClose,
  ]);
  useEffect(() => {
    if (!conflictEpoch || !baseline) return;
    const owner = new AbortController();
    setReadingConflict(true);
    setConflictFlow(null);
    setConflictReviewReady(false);
    setConflictRemovalImpacts([]);
    setConflictTimingImpacts([]);
    setConflictError(null);
    void requestOrThrow(
      () =>
        refreshFinancialCollections(
          [store, accountStore, categoryStore],
          owner.signal,
        ),
      {
        context: t("updateConflict"),
        signal: owner.signal,
        showErrorToast: false,
      },
    )
      .then(async () => {
        if (owner.signal.aborted) return;
        const snapshot = store.getSnapshot();
        const current = snapshot.confirmed.find(
          (row) => row.id === baseline.id,
        );
        if (
          !current ||
          (snapshot.permission !== "owner" && snapshot.permission !== "edit")
        )
          throw platformError("denied");
        // Keep the current aggregate available for explicit discard even if the draft cannot be retried.
        setConflictFlow(current);
        const fields = flowFormInput(
          draft,
          snapshot.budgetId,
          accountStore.getSnapshot().confirmed,
          categoryStore.getSnapshot().confirmed,
          format.currency,
          format.locale,
        );
        if (!fields) throw platformError("invalid_input");
        const ready = controller.ready();
        const timingTargets = flowFormTimingTargets(current, fields.schedules);
        if (timingTargets === null) throw platformError("version_conflict");
        const reviews = await readFlowScheduleImpacts(
          ready.data,
          ready.context,
          current,
          {
            removals: flowFormRemovedSchedules(current, fields),
            timings: timingTargets,
          },
          owner.signal,
        );
        if (owner.signal.aborted) return;
        if (
          flowFormReviewedSchedules(
            current,
            fields,
            reviews.removals,
            reviews.timings,
            snapshot.latestRevision,
          ).state === "changed"
        )
          throw platformError("version_conflict");
        setConflictRemovalImpacts(reviews.removals);
        setConflictTimingImpacts(reviews.timings);
        setConflictReviewReady(true);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setConflictError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReadingConflict(false);
      });
    return () => owner.abort();
  }, [
    conflictEpoch,
    baseline,
    store,
    accountStore,
    categoryStore,
    controller,
    draft,
    format,
    requestOrThrow,
    t,
  ]);
  const save = async (
    signal: AbortSignal,
    reviewed?: Readonly<FlowEntity>,
    reviewedImpacts?: ScheduleDeletionImpact[],
    reviewedTimings?: ScheduleTimingImpact[],
  ) => {
    if (!writable || state.closed) throw platformError("denied");
    if (conflict && reviewed === undefined)
      throw platformError("version_conflict");
    if (!command.current) {
      if (referencesBlocked || nameIssue || !input)
        throw platformError("invalid_input");
      // A reviewed aggregate may have newer child identities. Missing retained IDs remain a conflict.
      if (
        reviewed &&
        input.schedules.some(
          (child) =>
            child.id !== undefined &&
            !reviewed.schedules.some((row) => row.id === child.id),
        )
      )
        throw platformError("version_conflict");
      const target = reviewed ?? baseline;
      if (
        !reviewed &&
        (scheduleReview.timingPending || scheduleReview.timingError)
      )
        throw scheduleReview.timingError ?? platformError("retry_later");
      const review = target
        ? flowFormReviewedSchedules(
            target,
            input,
            reviewedImpacts ?? removalImpacts,
            reviewedTimings ?? scheduleReview.timingImpacts,
            store.getSnapshot().latestRevision,
          )
        : { state: "ready" as const, reviews: {} };
      if (review.state === "changed") {
        beginConflict();
        throw platformError("version_conflict");
      }
      command.current = flowFormCommand(
        crypto.randomUUID(),
        state.budgetId,
        target,
        input,
        review.reviews,
      );
      setPinned(true);
    }
    const value = command.current;
    await requestOrThrow(
      async () => {
        try {
          const recovering = store
            .getSnapshot()
            .pending.some((entry) => entry.requestId === value.requestId);
          return await (recovering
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
        showErrorToast: false,
        optimistic: true,
        onVersionConflict: beginConflict,
        onError: (error) => {
          if (error.code !== "transport_outcome_unknown") {
            command.current = null;
            setPinned(false);
          } else {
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
    if (
      !conflictFlow ||
      !conflictReviewReady ||
      retryOperation.current ||
      readingConflict ||
      !writable
    )
      return;
    const owner = new AbortController();
    retryOperation.current = owner;
    setRetrying(true);
    setConflictError(null);
    try {
      await save(
        owner.signal,
        conflictFlow,
        conflictRemovalImpacts,
        conflictTimingImpacts,
      );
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
        onClose={onClose}
        className="flow-form-dialog item-edit-modal"
        onPresented={() => {
          if (!readOnly) void focusOnOpen(nameInput.current);
        }}
        busy={showConflict || retrying || removeKey !== null}
        dirty={!readOnly && flowFormDirty(initial, draft)}
        {...(writable ? { onSave: (signal: AbortSignal) => save(signal) } : {})}
        saveDisabled={
          removeKey !== null ||
          conflict ||
          pending ||
          state.recoveryError ||
          (!pinned &&
            (referencesBlocked ||
              nameIssue !== null ||
              input === null ||
              scheduleReview.timingPending ||
              scheduleReview.timingError !== null))
        }
      >
        <FlowFields
          draft={draft}
          onChange={setDraft}
          disabled={disabled}
          readOnly={readOnly}
          nameError={nameError}
          nameInput={nameInput}
          accounts={accounts.rows}
          categories={categories.rows}
          budgetId={state.budgetId}
          currency={format.currency}
          dark={dark}
          accountStore={accountStore}
          categoryStore={categoryStore}
        />
        <IonAccordionGroup
          multiple
          value={expanded}
          onIonChange={(event) => {
            if (event.target !== event.currentTarget) return;
            const value: unknown = event.detail.value;
            if (
              Array.isArray(value) &&
              value.every((key: unknown) => typeof key === "string")
            )
              setExpanded(value);
          }}
        >
          {draft.schedules.map((schedule, index) => {
            const valid = scheduleFormInput(
              schedule,
              format.currency,
              format.locale,
              draft.spansPeriod,
            );
            const timingTarget =
              scheduleReview.targets?.some(
                (target) => target.scheduleId === schedule.id,
              ) ?? false;
            return (
              <IonAccordion
                key={schedule.key}
                value={schedule.key}
                data-schedule-key={schedule.key}
              >
                <IonItem
                  slot="header"
                  className="schedule-header"
                  color="light"
                >
                  <Icon
                    ionIcon={chevronDownOutline}
                    slot="start"
                    className="ion-accordion-toggle-icon custom-chevron"
                  />
                  {!valid && (
                    <Icon
                      ionIcon={alertCircleOutline}
                      slot="start"
                      style={{ color: "var(--ion-color-danger)" }}
                    />
                  )}
                  <IonLabel>
                    <ScheduleSummary
                      dateFormat={preferences.dateFormat ?? "short"}
                      draft={schedule}
                      currency={format.currency}
                      locale={format.locale}
                      spansPeriod={draft.spansPeriod}
                      number={index + 1}
                    />
                  </IonLabel>
                  {!readOnly && (
                    <IonButtons slot="end">
                      <IconButton
                        icon={Trash}
                        ariaLabel={t("scheduleRemove")}
                        disabled={disabled}
                        onClick={(event) => {
                          event.stopPropagation();
                          setRemoveKey(schedule.key);
                        }}
                      />
                    </IonButtons>
                  )}
                </IonItem>
                <div slot="content" className="ion-padding">
                  <ScheduleFields
                    dateFormat={preferences.dateFormat ?? "short"}
                    draft={schedule}
                    currency={format.currency}
                    locale={format.locale}
                    today={format.today}
                    spansPeriod={draft.spansPeriod}
                    disabled={disabled}
                    readOnly={readOnly}
                    reviewNote={
                      schedule.id &&
                      baseline &&
                      (timingTarget || schedule.kind !== "one-time") ? (
                        <ScheduleReviewNote
                          dateFormat={preferences.dateFormat ?? "short"}
                          scheduleId={schedule.id}
                          overview={scheduleReview.overview}
                          impact={scheduleReview.timingImpacts.find(
                            (impact) => impact.scheduleId === schedule.id,
                          )}
                          pending={
                            timingTarget
                              ? scheduleReview.timingPending
                              : scheduleReview.overviewPending
                          }
                          error={
                            timingTarget
                              ? scheduleReview.timingError
                              : scheduleReview.overviewError
                          }
                          locale={format.locale}
                          onRetry={scheduleReview.retry}
                          {...(!readOnly ? { onReview: beginConflict } : {})}
                        />
                      ) : null
                    }
                    onChange={(next) =>
                      setDraft((value) => ({
                        ...value,
                        schedules: value.schedules.map((row) =>
                          row.key === next.key ? next : row,
                        ),
                      }))
                    }
                  />
                </div>
              </IonAccordion>
            );
          })}
        </IonAccordionGroup>
        {!readOnly && (
          <IonItem
            lines="none"
            button
            disabled={disabled}
            className="add-schedule-item"
            onClick={() => {
              const schedule = {
                ...initialScheduleForm(
                  null,
                  format.today,
                  format.currency,
                  format.locale,
                  crypto.randomUUID(),
                ),
                kind: "monthly" as const,
              };
              setDraft((value) => ({
                ...value,
                schedules: [...value.schedules, schedule],
              }));
              setExpanded([schedule.key]);
            }}
          >
            <Icon ionIcon={addOutline} slot="start" />
            <IonLabel>{t("scheduleAdd")}</IonLabel>
          </IonItem>
        )}
        {baseline && onDelete && !readOnly && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={onDelete}
              disabled={disabled}
            >
              <Icon
                slot="start"
                icon={Trash}
                style={{ color: "var(--ion-color-danger)" }}
              />
              {t("deleteFlow")}
            </IonButton>
          </div>
        )}
        {pinned && !pending && (
          <p role="status" className="flow-form-caption">
            {t("flowUnconfirmed")}
          </p>
        )}
        {conflict && (
          <div className="flow-form-caption">
            <p role="status">{t("flowChangedSinceOpen")}</p>
            <IonButton onClick={() => setShowConflict(true)}>
              {t("conflictReview")}
            </IonButton>
          </div>
        )}
      </StandardModalLayout>
      {removing && !pinned && !conflict && !readOnly && (
        <ScheduleDeleteDialog
          key={removing.key}
          controller={controller}
          store={store}
          flow={baseline}
          scheduleId={removing.id ?? null}
          number={draft.schedules.indexOf(removing) + 1}
          onClose={() => setRemoveKey(null)}
          onConfirm={(impact) => {
            if (impact)
              setRemovalImpacts((values) => [
                ...values.filter(
                  (value) => value.scheduleId !== impact.scheduleId,
                ),
                impact,
              ]);
            setDraft((value) => ({
              ...value,
              schedules: value.schedules.filter(
                (row) => row.key !== removing.key,
              ),
            }));
            setExpanded((values) =>
              values.filter((key) => key !== removing.key),
            );
            setRemoveKey(null);
          }}
        />
      )}
      {showConflict && baseline && (
        <VersionConflictModal
          name={baseline.name}
          description={t("flowChangedSinceOpen")}
          serverName={conflictFlow?.name ?? null}
          busy={readingConflict || retrying || !writable}
          retryDisabled={!conflictReviewReady}
          error={conflictError}
          preview={
            conflictFlow && (
              <dl className="flow-conflict-preview">
                <dt>{t("flowName")}</dt>
                <dd>{conflictFlow.name}</dd>
                <dt>{t("flowBankDescription")}</dt>
                <dd>{conflictFlow.bankDescription}</dd>
                <dt>{t("gridCategory")}</dt>
                <dd>
                  {
                    categories.confirmed.find(
                      (row) => row.id === conflictFlow.categoryId,
                    )?.name
                  }
                </dd>
                <dt>{t("gridAccount")}</dt>
                <dd>
                  {
                    accounts.confirmed.find(
                      (row) => row.id === conflictFlow.accountId,
                    )?.name
                  }
                </dd>
                {conflictFlow.transferToAccountId && (
                  <>
                    <dt>{t("flowToAccount")}</dt>
                    <dd>
                      {
                        accounts.confirmed.find(
                          (row) => row.id === conflictFlow.transferToAccountId,
                        )?.name
                      }
                    </dd>
                  </>
                )}
                <dt>{t("flowNotes")}</dt>
                <dd>{conflictFlow.description}</dd>
                {(["autoPay", "showProgress", "spansPeriod"] as const).map(
                  (key) => (
                    <div key={key}>
                      <dt>
                        {t(
                          key === "autoPay"
                            ? "flowAutoPay"
                            : key === "showProgress"
                              ? "flowShowProgress"
                              : "flowSpansPeriod",
                        )}
                      </dt>
                      <dd>
                        {t(conflictFlow[key] ? "flowEnabled" : "flowDisabled")}
                      </dd>
                    </div>
                  ),
                )}
                <dt>{t("flowScheduleCount")}</dt>
                <dd>{conflictFlow.schedules.length}</dd>
                {conflictFlow.schedules.map((schedule, index) => (
                  <div key={schedule.id}>
                    <dt>{t("scheduleLabel", { number: index + 1 })}</dt>
                    <dd>
                      <ScheduleFields
                        dateFormat={preferences.dateFormat ?? "short"}
                        draft={initialScheduleForm(
                          schedule,
                          format.today,
                          format.currency,
                          format.locale,
                          schedule.id,
                        )}
                        currency={format.currency}
                        locale={format.locale}
                        today={format.today}
                        spansPeriod={conflictFlow.spansPeriod}
                        disabled
                        readOnly
                        onChange={() => {}}
                      />
                    </dd>
                  </div>
                ))}
                {conflictTimingImpacts.length > 0 && (
                  <>
                    <dt>{t("scheduleTimingReview")}</dt>
                    <dd>
                      {conflictTimingImpacts.map((impact) => (
                        <div key={impact.scheduleId}>
                          <p>
                            {t("scheduleLabel", {
                              number:
                                conflictFlow.schedules.findIndex(
                                  (row) => row.id === impact.scheduleId,
                                ) + 1,
                            })}
                          </p>
                          <ScheduleTimingSummary
                            dateFormat={preferences.dateFormat ?? "short"}
                            impact={impact}
                            locale={format.locale}
                          />
                        </div>
                      ))}
                    </dd>
                  </>
                )}
                {conflictRemovalImpacts.length > 0 && (
                  <>
                    <dt>{t("scheduleDeleteReview")}</dt>
                    <dd className="readable-fonts">
                      {conflictRemovalImpacts.map((impact) => (
                        <div key={impact.scheduleId}>
                          <p>
                            <strong>
                              {t("scheduleLabel", {
                                number:
                                  conflictFlow.schedules.findIndex(
                                    (schedule) =>
                                      schedule.id === impact.scheduleId,
                                  ) + 1,
                              })}
                            </strong>
                          </p>
                          <ScheduleDeletionSummary impact={impact} />
                        </div>
                      ))}
                    </dd>
                  </>
                )}
              </dl>
            )
          }
          onClose={() => setShowConflict(false)}
          onRefresh={() => setConflictEpoch((epoch) => epoch + 1)}
          onRetry={() => {
            void retryChanges();
          }}
          onUseServerVersion={onClose}
        />
      )}
    </>
  );
}
