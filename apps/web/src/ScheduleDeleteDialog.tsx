import { useEffect, useState, useSyncExternalStore } from "react";
import { IonButton, IonText } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserSession,
  type FlowCollection,
  type FlowEntity,
  type ScheduleDeletionImpact,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import "./ScheduleDeleteDialog.scss";

/** The same reviewed consequences remain visible during a later conflict review. */
export function ScheduleDeletionSummary({
  impact,
}: {
  impact: ScheduleDeletionImpact;
}) {
  const { t } = useTranslation();
  const affected = impact.affected;
  return (
    <div className="schedule-deletion-summary">
      {affected.occurrenceChanges > 0 && (
        <IonText color="danger">
          <p>
            <strong>{t("scheduleDeletePermanent")}</strong>
          </p>
          <ul>
            <li>
              {t("scheduleDeleteChanges", {
                count: affected.occurrenceChanges,
              })}
            </li>
          </ul>
        </IonText>
      )}
      {affected.history > 0 && (
        <IonText>
          <p>{t("scheduleDeleteHistory", { count: affected.history })}</p>
        </IonText>
      )}
      {affected.transactions > 0 && (
        <IonText>
          <p>{t("scheduleDeletePayments", { count: affected.transactions })}</p>
        </IonText>
      )}
      {affected.linkedReceipts > 0 && (
        <IonText>
          <p>
            {t("scheduleDeleteReceipts", { count: affected.linkedReceipts })}
          </p>
        </IonText>
      )}
    </div>
  );
}

/** Confirmation stages the draft only; the parent editor owns the complete atomic save. */
export function ScheduleDeleteDialog({
  controller,
  store,
  flow,
  scheduleId,
  number,
  onConfirm,
  onClose,
}: {
  controller: BrowserSession;
  store: FlowCollection;
  flow: Readonly<FlowEntity> | null;
  scheduleId: string | null;
  number: number;
  onConfirm(impact: ScheduleDeletionImpact | null): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [impact, setImpact] = useState<ScheduleDeletionImpact | null>(null);
  const [reading, setReading] = useState(scheduleId !== null);
  const [readError, setReadError] = useState<unknown>(null);
  const [epoch, setEpoch] = useState(0);
  const writable = state.permission === "owner" || state.permission === "edit";
  const current = state.confirmed.find((row) => row.id === flow?.id);
  useEffect(() => {
    if (
      state.closed ||
      !writable ||
      (flow && (flow.budgetId !== state.budgetId || !current)) ||
      (scheduleId && !current?.schedules.some((row) => row.id === scheduleId))
    )
      onClose();
  }, [
    state.closed,
    state.budgetId,
    writable,
    flow,
    current,
    scheduleId,
    onClose,
  ]);
  useEffect(() => {
    if (!flow || !scheduleId) return;
    const owner = new AbortController();
    setReading(true);
    setReadError(null);
    setImpact(null);
    void requestOrThrow(
      ({ signal }) => {
        const ready = controller.ready();
        return ready.data.readScheduleDeletionImpact(
          ready.context,
          { budgetId: flow.budgetId, flowId: flow.id, scheduleId },
          { signal },
        );
      },
      {
        context: t("scheduleRemove"),
        signal: owner.signal,
        showErrorToast: false,
        onError: (error) => {
          if (error.code === "denied" || error.code === "not_found")
            void store.refresh().catch(() => {});
        },
      },
    )
      .then((value) => {
        if (!owner.signal.aborted) setImpact(value);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setReadError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [controller, store, flow, scheduleId, epoch, requestOrThrow, t]);
  const disabled =
    reading ||
    readError !== null ||
    (scheduleId !== null && !impact) ||
    !writable ||
    state.closed ||
    state.recoveryError;
  return (
    <StandardModalLayout
      isOpen
      title={t("scheduleRemove")}
      onClose={onClose}
      className="schedule-delete-dialog readable-fonts"
    >
      <div className="ion-padding schedule-delete-content">
        {reading ? (
          <p role="status">{t("scheduleDeleteAnalyzing")}</p>
        ) : readError !== null ? (
          <>
            <IonText>
              <p>
                <strong>{t("scheduleDeleteReadFailed")}</strong>
              </p>
              <p>{t("scheduleDeleteReadHelp")}</p>
            </IonText>
            <p role="alert">
              {t(errorTranslationKey(readError), { ns: "errors" })}
            </p>
            <IonButton
              fill="clear"
              onClick={() => setEpoch((value) => value + 1)}
            >
              {t("retry")}
            </IonButton>
          </>
        ) : (
          <>
            <IonText>
              <p>{t("scheduleDeleteQuestion", { number })}</p>
            </IonText>
            {impact && <ScheduleDeletionSummary impact={impact} />}
            <IonText>
              <p>{t("scheduleDeleteStaged")}</p>
            </IonText>
          </>
        )}
        <div className="modal-action-buttons">
          <IonButton
            className="responsive-button"
            fill="outline"
            onClick={onClose}
          >
            {t("cancel")}
          </IonButton>
          <IonButton
            className="responsive-button"
            color="danger"
            disabled={disabled}
            onClick={() => {
              const currentState = store.getSnapshot();
              if (
                disabled ||
                currentState.closed ||
                (currentState.permission !== "owner" &&
                  currentState.permission !== "edit")
              )
                return;
              onConfirm(impact);
            }}
          >
            {t("scheduleRemove")}
          </IonButton>
        </div>
      </div>
    </StandardModalLayout>
  );
}
