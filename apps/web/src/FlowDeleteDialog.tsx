import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonItem,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
} from "@ionic/react";
import { Trash } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import {
  flowCommandSchema,
  errorTranslationKey,
  platformError,
  type FlowCollection,
  type FlowCommand,
  type FlowDeletionImpact,
  type FlowEntity,
  type BrowserSession,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { Icon } from "./components/Icon.js";
import "./FlowDeleteDialog.scss";

const attributeLabels = [
  ["name", "flowDeleteChangeName"],
  ["description", "flowDeleteChangeDescription"],
  ["amount", "flowDeleteChangeAmount"],
  ["payOnDate", "flowDeleteChangePaymentDate"],
  ["status", "flowDeleteChangeStatus"],
  ["categoryId", "flowDeleteChangeCategory"],
  ["accountId", "flowDeleteChangeAccount"],
  ["transferToAccountId", "flowDeleteChangeTransfer"],
  ["sortOrder", "flowDeleteChangeOrder"],
  ["paidDate", "flowDeleteChangePaidDate"],
] as const;

/** Each opening owns its impact snapshot; an uncertain request keeps that exact choice. */
export function FlowDeleteDialog({
  controller,
  store,
  flow,
  onClose,
}: {
  controller: BrowserSession;
  store: FlowCollection;
  flow: Readonly<FlowEntity>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { request, requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [impact, setImpact] = useState<FlowDeletionImpact | null>(null);
  const [reading, setReading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [readError, setReadError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [choice, setChoice] = useState("");
  const [reassigning, setReassigning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const command = useRef<FlowCommand | null>(null);
  const operation = useRef<AbortController | null>(null);
  const currentFlow = state.confirmed.find((row) => row.id === flow.id);
  const writable = state.permission === "owner" || state.permission === "edit";
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      operation.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      state.closed ||
      !writable ||
      state.budgetId !== flow.budgetId ||
      !currentFlow
    )
      onClose();
  }, [state.closed, writable, state.budgetId, currentFlow, flow, onClose]);
  useEffect(() => {
    if (command.current) return;
    const owner = new AbortController();
    setReading(true);
    setImpact(null);
    setChoice("");
    setReadError(null);
    void requestOrThrow(
      ({ signal }) => {
        const ready = controller.ready();
        return ready.data.readFlowDeletionImpact(
          ready.context,
          { budgetId: flow.budgetId, flowId: flow.id },
          { signal },
        );
      },
      {
        context: t("deleteFlow"),
        signal: owner.signal,
        showErrorToast: false,
        onError: (error) => {
          if (error.code === "denied" || error.code === "not_found")
            void store.refresh().catch(() => {});
        },
      },
    )
      .then((value) => {
        if (owner.signal.aborted) return;
        setImpact(value);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setReadError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [controller, store, flow.budgetId, flow.id, epoch, requestOrThrow, t]);
  const replacement = impact?.replacements.find(
    (option) => option.id === choice,
  );
  const moving =
    reassigning && Boolean(impact && impact.affected.mappedProducts > 0);
  const disabled =
    reading ||
    !impact ||
    readError !== null ||
    !writable ||
    state.closed ||
    state.recoveryError ||
    saving ||
    (moving && !replacement);
  const confirm = async () => {
    if (!alive.current || disabled || operation.current || !impact) return;
    const owner = new AbortController();
    operation.current = owner;
    setSaving(true);
    setSaveError(null);
    try {
      command.current ??= flowCommandSchema.parse({
        command: "flow.delete",
        requestId: crypto.randomUUID(),
        budgetId: impact.budgetId,
        flowId: impact.flow.id,
        expectedVersion: impact.flow.version,
        expectedScopeRevision: impact.scopeRevision,
        replacement:
          moving && replacement
            ? {
                flowId: replacement.id,
                expectedVersion: replacement.version,
              }
            : null,
      });
      const value = command.current;
      const result = await request(
        () => {
          if (store.getSnapshot().closed) throw platformError("cancelled");
          return store
            .getSnapshot()
            .pending.some((entry) => entry.requestId === value.requestId)
            ? store.retry(value.requestId)
            : store.mutate(value);
        },
        {
          context: t("deleteFlow"),
          signal: owner.signal,
          showErrorToast: false,
          optimistic: true,
        },
      );
      if (owner.signal.aborted) return;
      if (result.ok) onClose();
      else if (result.error.code === "transport_outcome_unknown")
        setUncertain(true);
      else {
        command.current = null;
        setUncertain(false);
        if (result.error.code === "version_conflict") {
          setChanged(true);
          setEpoch((value) => value + 1);
        } else {
          setSaveError(result.error);
          if (
            result.error.code === "denied" ||
            result.error.code === "not_found"
          )
            void store.refresh().catch(() => {});
        }
      }
    } catch (error) {
      if (!owner.signal.aborted) setSaveError(error);
    } finally {
      if (operation.current === owner) operation.current = null;
      if (!owner.signal.aborted) setSaving(false);
    }
  };
  const changedAttributes = impact
    ? attributeLabels
        .filter(([attribute]) => impact.changedAttributes[attribute] > 0)
        .map(([attribute, label]) =>
          t(label, { count: impact.changedAttributes[attribute] }),
        )
        .join(", ") ||
      t("flowDeleteCustomChanges", { count: impact.affected.occurrenceChanges })
    : "";
  return (
    <StandardModalLayout
      isOpen
      title={t("deleteFlow")}
      onClose={onClose}
      busy={saving}
      className="flow-delete-dialog readable-fonts"
    >
      <div className="ion-padding flow-delete-content">
        {reading ? (
          <IonText>
            <p role="status">{t("flowDeleteAnalyzing")}</p>
          </IonText>
        ) : readError !== null || !impact ? (
          <>
            <IonText>
              <p>
                <strong>
                  {t("flowDeleteAnalysisFailed", { name: flow.name })}
                </strong>
              </p>
              <p>{t("flowDeleteAnalysisHelp")}</p>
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
            {changed && <p role="status">{t("flowDeleteChanged")}</p>}
            <IonText>
              <p>{t("flowDeleteQuestion", { name: impact.flow.name })}</p>
            </IonText>
            <IonText>
              <p>
                {t(
                  impact.affected.occurrenceChanges > 0
                    ? "flowDeleteSchedulesWithChanges"
                    : "flowDeleteSchedules",
                  {
                    count: impact.affected.schedules,
                    changes: changedAttributes,
                  },
                )}
              </p>
              {impact.affected.history > 0 && (
                <p>
                  <strong>{t("flowDeleteNote")}</strong>{" "}
                  {t("flowDeleteHistory", {
                    resolved: impact.affected.resolvedOccurrences,
                    deleted: impact.affected.deletedOccurrences,
                  })}
                </p>
              )}
              {impact.affected.transactions > 0 && (
                <p>{t("flowDeletePayments")}</p>
              )}
              {impact.affected.receiptSyncRules > 0 && (
                <p>
                  {t("flowDeleteSyncRules", {
                    count: impact.affected.receiptSyncRules,
                  })}
                </p>
              )}
            </IonText>
            {impact.affected.mappedProducts > 0 && (
              <>
                <IonText>
                  <p>
                    <Trans
                      i18nKey={
                        reassigning
                          ? "flowDeleteReassignHelp"
                          : "flowDeleteMappedProducts"
                      }
                      count={impact.affected.mappedProducts}
                      components={{ strong: <strong /> }}
                    />
                  </p>
                </IonText>
                {reassigning && (
                  <IonItem lines="none">
                    <div className="flow-delete-choice">
                      <FieldLabel
                        label={t("flowDeleteReplacement")}
                        stacked
                        required
                      />
                      <IonSelect
                        value={choice}
                        aria-label={t("flowDeleteReplacement")}
                        placeholder={t("flowDeleteSelect")}
                        interface="alert"
                        interfaceOptions={{
                          header: t("flowDeleteReplacement"),
                        }}
                        cancelText={t("cancel")}
                        okText={t("welcomeContinue")}
                        disabled={saving || uncertain}
                        onIonChange={(event) => {
                          const value: unknown = event.detail.value;
                          if (
                            typeof value === "string" &&
                            impact.replacements.some(
                              (option) => option.id === value,
                            )
                          )
                            setChoice(value);
                        }}
                      >
                        {impact.replacements.map((option) => (
                          <IonSelectOption key={option.id} value={option.id}>
                            {option.name}
                          </IonSelectOption>
                        ))}
                      </IonSelect>
                    </div>
                  </IonItem>
                )}
                {impact.replacements.length === 0 && (
                  <IonText>
                    <p>{t("flowDeleteNoReplacements")}</p>
                  </IonText>
                )}
                {(impact.replacements.length > 0 || reassigning) && (
                  <IonButton
                    fill="outline"
                    size="small"
                    disabled={saving || uncertain}
                    onClick={() => {
                      setChoice("");
                      setReassigning((value) => !value);
                    }}
                  >
                    {t(
                      reassigning
                        ? "flowDeleteRemoveMappings"
                        : "flowDeleteReassign",
                    )}
                  </IonButton>
                )}
              </>
            )}
            {uncertain && <p role="status">{t("flowDeleteUnconfirmed")}</p>}
            {saveError !== null && (
              <p role="alert">
                {t(errorTranslationKey(saveError), { ns: "errors" })}
              </p>
            )}
            <div className="modal-action-buttons">
              <IonButton
                fill="clear"
                color="danger"
                disabled={disabled}
                onClick={() => {
                  void confirm();
                }}
              >
                {saving ? (
                  <IonSpinner slot="start" name="crescent" />
                ) : (
                  <Icon
                    slot="start"
                    icon={Trash}
                    style={{ color: "var(--ion-color-danger)" }}
                  />
                )}
                {t(
                  saving ? "flowDeleting" : uncertain ? "retry" : "deleteFlow",
                )}
              </IonButton>
            </div>
          </>
        )}
      </div>
    </StandardModalLayout>
  );
}
