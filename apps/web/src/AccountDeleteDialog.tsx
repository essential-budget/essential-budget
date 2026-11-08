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
import { useTranslation } from "react-i18next";
import {
  accountCommandSchema,
  errorTranslationKey,
  platformError,
  type AccountCollection,
  type AccountCommand,
  type AccountDeletionImpact,
  type AccountEntity,
  type BrowserSession,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { Icon } from "./components/Icon.js";
import "./AccountDeleteDialog.scss";

const removeFlows = "__delete__";

/** Each opening owns its impact snapshot; an uncertain request keeps that exact choice. */
export function AccountDeleteDialog({
  controller,
  store,
  account,
  onClose,
}: {
  controller: BrowserSession;
  store: AccountCollection;
  account: Readonly<AccountEntity>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { request, requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [impact, setImpact] = useState<AccountDeletionImpact | null>(null);
  const [reading, setReading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [readError, setReadError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const command = useRef<AccountCommand | null>(null);
  const operation = useRef<AbortController | null>(null);
  const currentAccount = state.confirmed.find((row) => row.id === account.id);
  const writable =
    state.permission === "owner" ||
    (state.permission === "edit" &&
      currentAccount &&
      !currentAccount.bankAccountId);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (
      state.closed ||
      !writable ||
      state.budgetId !== account.budgetId ||
      !currentAccount
    )
      onClose();
  }, [
    state.closed,
    writable,
    state.budgetId,
    currentAccount,
    account,
    onClose,
  ]);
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
        return ready.data.readAccountDeletionImpact(
          ready.context,
          { budgetId: account.budgetId, accountId: account.id },
          { signal },
        );
      },
      {
        context: t("deleteAccount"),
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
        setChoice(
          value.affected.flows > 0
            ? (value.replacements.find((option) => !option.blockedByTransfer)
                ?.account.id ?? removeFlows)
            : removeFlows,
        );
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setReadError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [
    controller,
    store,
    account.budgetId,
    account.id,
    epoch,
    requestOrThrow,
    t,
  ]);
  const moving = choice !== removeFlows && choice !== "";
  const replacement = impact?.replacements.find(
    (option) => option.account.id === choice,
  );
  const disabled =
    reading ||
    !impact ||
    readError !== null ||
    !writable ||
    state.closed ||
    state.recoveryError ||
    saving ||
    choice === "" ||
    (moving && (!replacement || replacement.blockedByTransfer));
  const confirm = async () => {
    if (disabled || operation.current || !impact) return;
    const owner = new AbortController();
    operation.current = owner;
    setSaving(true);
    setSaveError(null);
    try {
      command.current ??= accountCommandSchema.parse({
        command: "account.delete",
        requestId: crypto.randomUUID(),
        budgetId: impact.budgetId,
        accountId: impact.account.id,
        expectedVersion: impact.account.version,
        expectedScopeRevision: impact.scopeRevision,
        replacement:
          moving && replacement
            ? {
                accountId: replacement.account.id,
                expectedVersion: replacement.account.version,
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
          context: t("deleteAccount"),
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
  return (
    <StandardModalLayout
      isOpen
      title={t("deleteAccount")}
      onClose={onClose}
      busy={saving}
      className="account-delete-dialog readable-fonts"
    >
      <div
        className={
          reading
            ? "account-delete-content"
            : "ion-padding account-delete-content"
        }
      >
        {reading ? (
          <div className="ion-padding account-delete-loading" role="status">
            <IonSpinner name="crescent" />
            <IonText>
              <p>{t("accountDeleteAnalyzing")}</p>
            </IonText>
          </div>
        ) : readError !== null || !impact ? (
          <>
            <IonText>
              <p>
                <strong>
                  {t("accountDeleteAnalysisFailed", { name: account.name })}
                </strong>
              </p>
              <p>{t("accountDeleteAnalysisHelp")}</p>
            </IonText>
            <p role="alert">
              {t(errorTranslationKey(readError), { ns: "errors" })}
            </p>
            <div className="modal-action-buttons">
              <IonButton
                fill="clear"
                onClick={() => setEpoch((value) => value + 1)}
              >
                {t("retry")}
              </IonButton>
            </div>
          </>
        ) : (
          <>
            {changed && <p role="status">{t("accountDeleteChanged")}</p>}
            <IonText color="danger">
              <p>
                <strong>
                  {t("accountDeleteWarning", { name: impact.account.name })}
                </strong>
              </p>
            </IonText>
            <IonText>
              <p>
                {t("accountDeleteAffected", {
                  flows: impact.affected.flows,
                  schedules: impact.affected.schedules,
                  changes: impact.affected.occurrenceChanges,
                })}
              </p>
            </IonText>
            {impact.affected.flows > 0 && impact.replacements.length > 0 && (
              <IonItem lines="none">
                <div className="account-delete-choice">
                  <FieldLabel label={t("accountDeleteThoseFlows")} />
                  <IonSelect
                    value={choice}
                    interface="alert"
                    interfaceOptions={{ header: t("accountDeleteThoseFlows") }}
                    aria-label={t("accountDeleteChoice")}
                    cancelText={t("cancel")}
                    okText={t("welcomeContinue")}
                    disabled={saving || uncertain}
                    onIonChange={(event) => {
                      const value: unknown = event.detail.value;
                      if (
                        value === removeFlows ||
                        (typeof value === "string" &&
                          impact.replacements.some(
                            (option) =>
                              option.account.id === value &&
                              !option.blockedByTransfer,
                          ))
                      )
                        setChoice(value);
                    }}
                  >
                    {impact.replacements.map((option) => (
                      <IonSelectOption
                        key={option.account.id}
                        value={option.account.id}
                        disabled={option.blockedByTransfer}
                      >
                        {t(
                          option.blockedByTransfer
                            ? "accountDeleteBlockedReplacement"
                            : "accountDeleteMove",
                          { name: option.account.name },
                        )}
                      </IonSelectOption>
                    ))}
                    <IonSelectOption value={removeFlows}>
                      {t("accountDeleteRemoveFlows")}
                    </IonSelectOption>
                  </IonSelect>
                </div>
              </IonItem>
            )}
            <IonText>
              <p>
                {t(
                  moving ? "accountDeleteKeepFlows" : "accountDeleteRemoveHelp",
                )}
              </p>
              <p>{t("accountDeleteHistoryKept")}</p>
              <p>
                {t(
                  moving
                    ? "accountDeleteMoveBalance"
                    : "accountDeleteKeepBalances",
                )}
              </p>
              <p>{t("accountDeleteImports")}</p>
              <p>
                <strong>{t("accountDeleteCannotUndo")}</strong>
              </p>
            </IonText>
            {uncertain && <p role="status">{t("accountDeleteUnconfirmed")}</p>}
            {saveError !== null && (
              <p role="alert">
                {t(errorTranslationKey(saveError), { ns: "errors" })}
              </p>
            )}
            <div className="modal-action-buttons">
              <IonButton
                fill="clear"
                color={moving ? "primary" : "danger"}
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
                    style={{
                      color: moving
                        ? "var(--ion-color-primary)"
                        : "var(--ion-color-danger)",
                    }}
                  />
                )}
                {t(
                  saving
                    ? "accountDeleting"
                    : uncertain
                      ? "retry"
                      : "deleteAccount",
                )}
              </IonButton>
            </div>
          </>
        )}
      </div>
    </StandardModalLayout>
  );
}
