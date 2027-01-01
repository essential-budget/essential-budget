import {
  useEffect,
  useCallback,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  IonButton,
  IonInput,
  IonItem,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import { trashOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  accountCommandSchema,
  defaultAccountColor,
  accountFormBaseline,
  initialAccountForm,
  accountFormInput,
  accountFormDirty,
  budgetFormNameIssue,
  NumberUtils,
  platformError,
  platformErrorSchema,
  type AccountCollection,
  type AccountCommand,
  type AccountEntity,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { focusOnOpen } from "./components/focusOnOpen.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { FormError } from "./components/FormError.js";
import { CurrencyInput } from "./components/CurrencyInput.js";
import { IconPicker } from "./components/IconPicker.js";
import { Icon } from "./components/Icon.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";
import "./AccountFormDialog.scss";

/** Mount one dialog per opening so its fields, format locale and version share a baseline. */
export function AccountFormDialog({
  store,
  account,
  currency,
  onClose,
  onDelete,
}: {
  store: AccountCollection;
  account: Readonly<AccountEntity> | null;
  currency: string;
  onClose(): void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const { requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [baseline] = useState(() =>
    account ? accountFormBaseline(account, state.confirmed) : null,
  );
  const [openingWritable] = useState(
    () => state.permission === "owner" || state.permission === "edit",
  );
  const [format] = useState(() => ({
    currency,
    locale: preferences.formatLocale,
  }));
  const [initial] = useState(() =>
    initialAccountForm(baseline, format.currency, format.locale),
  );
  const [draft, setDraft] = useState(initial);
  const [nameTouched, setNameTouched] = useState(false);
  const [balanceTouched, setBalanceTouched] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [conflictEpoch, setConflictEpoch] = useState(0);
  const [showConflict, setShowConflict] = useState(false);
  const [conflictAccount, setConflictAccount] =
    useState<Readonly<AccountEntity> | null>(null);
  const [conflictError, setConflictError] = useState<unknown>(null);
  const [readingConflict, setReadingConflict] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const command = useRef<AccountCommand | null>(null);
  const retryOperation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const nameErrorId = useId();
  const descriptionErrorId = useId();
  const conflict = conflictEpoch > 0;
  const writable = state.permission === "owner" || state.permission === "edit";
  const readOnly = !writable;
  const disabled = pinned || conflict || readOnly || state.recoveryError;
  const nameIssue = budgetFormNameIssue(
    draft.name,
    state.rows,
    baseline?.id ?? null,
  );
  const nameError =
    nameIssue === "required"
      ? t("accountNameRequired")
      : nameIssue === "invalid"
        ? t("accountNameInvalid")
        : nameIssue === "duplicate"
          ? t("accountNameDuplicate", { name: draft.name.trim() })
          : "";
  const nameRef = useInputAccessibility(
    t("accountName"),
    nameTouched && Boolean(nameError),
    nameErrorId,
  );
  const nameInput = useRef<HTMLIonInputElement | null>(null);
  const bindName = useCallback(
    (host: HTMLIonInputElement | null) => {
      nameInput.current = host;
      nameRef(host);
    },
    [nameRef],
  );
  const descriptionInvalid = [...(draft.description ?? "")].length > 1000;
  const descriptionRef = useInputAccessibility(
    t("accountDescription"),
    descriptionInvalid,
    descriptionErrorId,
  );
  const input = accountFormInput(draft, format.currency, format.locale);
  const title = t(
    baseline ? (readOnly ? "viewAccount" : "editAccount") : "createAccount",
  );
  const pending = state.pending.some(
    (entry) =>
      entry.requestId === command.current?.requestId &&
      entry.status === "saving",
  );
  const mayDelete =
    writable && (!baseline?.bankAccountId || state.permission === "owner");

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
    setConflictAccount(null);
    setConflictError(null);
    void requestOrThrow(() => store.refresh(), {
      context: t("updateConflict"),
      signal: owner.signal,
      showErrorToast: false,
    })
      .then(() => {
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
        setConflictAccount(current);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setConflictError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReadingConflict(false);
      });
    return () => owner.abort();
  }, [conflictEpoch, baseline, store, requestOrThrow, t]);

  const save = async (signal: AbortSignal, expectedVersion?: number) => {
    if (!writable || state.closed) throw platformError("denied");
    if (conflict && expectedVersion === undefined)
      throw platformError("version_conflict");
    if (!command.current) {
      setNameTouched(true);
      setBalanceTouched(true);
      if (nameIssue || !input) throw platformError("invalid_input");
      const requestId = crypto.randomUUID();
      command.current = accountCommandSchema.parse(
        baseline
          ? {
              command: "account.edit",
              requestId,
              budgetId: state.budgetId,
              accountId: baseline.id,
              expectedVersion: expectedVersion ?? baseline.version,
              input,
            }
          : {
              command: "account.create",
              requestId,
              budgetId: state.budgetId,
              input,
            },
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
        onVersionConflict: () => {
          setConflictEpoch((epoch) => epoch + 1);
          setShowConflict(true);
        },
        onError: (error) => {
          if (error.code !== "transport_outcome_unknown") {
            command.current = null;
            setPinned(false);
          }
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
    if (
      !conflictAccount ||
      retryOperation.current ||
      readingConflict ||
      !writable
    )
      return;
    const controller = new AbortController();
    retryOperation.current = controller;
    setRetrying(true);
    setConflictError(null);
    try {
      await save(controller.signal, conflictAccount.version);
      if (!controller.signal.aborted) onClose();
    } catch (error) {
      if (!controller.signal.aborted) setConflictError(error);
    } finally {
      if (retryOperation.current === controller) retryOperation.current = null;
      if (!controller.signal.aborted) setRetrying(false);
    }
  };
  return (
    <>
      <StandardModalLayout
        isOpen
        title={title}
        onClose={onClose}
        className="account-form-dialog"
        onPresented={() => {
          if (!readOnly) void focusOnOpen(nameInput.current);
        }}
        busy={showConflict || retrying}
        dirty={!readOnly && accountFormDirty(initial, draft)}
        {...(writable ? { onSave: save } : {})}
        saveDisabled={
          conflict ||
          pending ||
          state.recoveryError ||
          (!pinned && (nameIssue !== null || input === null))
        }
      >
        <IonList inset>
          <IonItem>
            <div className="account-form-field">
              <FieldLabel label={t("accountName")} required={!readOnly} />
              <IonInput
                ref={bindName}
                className="no-underline"
                value={draft.name}
                onIonInput={(event) => {
                  setDraft((value) => ({
                    ...value,
                    name: event.detail.value ?? "",
                  }));
                  setNameTouched(true);
                }}
                onIonBlur={() => setNameTouched(true)}
                placeholder={t("accountNamePlaceholder")}
                disabled={disabled && !readOnly}
                readonly={readOnly}
                required
                autocorrect="off"
                autocapitalize="off"
              />
              <FormError
                id={nameErrorId}
                message={nameError}
                show={nameTouched && !pinned}
              />
            </div>
          </IonItem>
          <IonItem>
            <div className="account-form-field">
              <FieldLabel label={t("accountBalance")} required={!readOnly} />
              {readOnly ? (
                <div className="account-readonly-value">
                  {draft.balanceText}
                </div>
              ) : (
                <CurrencyInput
                  value={draft.balanceText}
                  currency={format.currency}
                  locale={format.locale}
                  label={t("accountBalance")}
                  touched={balanceTouched}
                  disabled={disabled}
                  onValueChange={(balanceText) =>
                    setDraft((value) => ({ ...value, balanceText }))
                  }
                  onTouched={() => setBalanceTouched(true)}
                />
              )}
            </div>
          </IonItem>
          <IonItem>
            <div className="account-form-field">
              <FieldLabel label={t("accountType")} required={!readOnly} />
              {readOnly ? (
                <div className="account-readonly-value">
                  {t(
                    draft.type === "savings"
                      ? "accountSavings"
                      : "accountChecking",
                  )}
                </div>
              ) : (
                <>
                  <IonSelect
                    value={draft.type}
                    aria-label={t("accountType")}
                    interface="alert"
                    interfaceOptions={{ header: t("accountType") }}
                    cancelText={t("cancel")}
                    okText={t("welcomeContinue")}
                    disabled={disabled || Boolean(baseline?.bankAccountId)}
                    onIonChange={(event) => {
                      const type: unknown = event.detail.value;
                      if (type === "checking" || type === "savings")
                        setDraft((value) => ({ ...value, type }));
                    }}
                  >
                    <IonSelectOption value="checking">
                      {t("accountChecking")}
                    </IonSelectOption>
                    <IonSelectOption value="savings">
                      {t("accountSavings")}
                    </IonSelectOption>
                  </IonSelect>
                  {baseline?.bankAccountId && (
                    <IonNote color="medium" className="account-bank-type">
                      {t("accountBankType")}
                    </IonNote>
                  )}
                </>
              )}
            </div>
          </IonItem>
          <IonItem>
            <div className="account-form-field">
              <FieldLabel label={t("accountDescription")} />
              {readOnly ? (
                <div className="account-readonly-value">
                  {draft.description || "\u00a0"}
                </div>
              ) : (
                <IonInput
                  ref={descriptionRef}
                  className="no-underline"
                  value={draft.description ?? ""}
                  onIonInput={(event) =>
                    setDraft((value) => ({
                      ...value,
                      description: event.detail.value ?? "",
                    }))
                  }
                  placeholder={t("accountDescriptionPlaceholder")}
                  disabled={disabled}
                  autocorrect="off"
                  autocapitalize="off"
                />
              )}
              <FormError
                id={descriptionErrorId}
                message={t("accountDescriptionInvalid")}
                show={descriptionInvalid}
              />
            </div>
          </IonItem>
          <IonItem>
            <IconPicker
              label={t("accountIcon")}
              color={defaultAccountColor(0, false)}
              value={draft.iconName}
              disabled={disabled}
              onChange={(iconName) =>
                setDraft((value) => ({ ...value, iconName }))
              }
            />
          </IonItem>
        </IonList>
        {baseline && onDelete && mayDelete && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={onDelete}
              disabled={disabled}
            >
              <Icon
                slot="start"
                ionIcon={trashOutline}
                style={{ color: "var(--ion-color-danger)" }}
              />
              {t("deleteAccount")}
            </IonButton>
          </div>
        )}
        {pinned && !pending && (
          <p role="status" className="account-form-caption">
            {t("accountUnconfirmed")}
          </p>
        )}
        {conflict && (
          <div className="account-form-caption">
            <p role="status">{t("accountChangedSinceOpen")}</p>
            <IonButton onClick={() => setShowConflict(true)}>
              {t("conflictReview")}
            </IonButton>
          </div>
        )}
      </StandardModalLayout>
      {showConflict && baseline && (
        <VersionConflictModal
          name={baseline.name}
          description={t("accountChangedSinceOpen")}
          serverName={conflictAccount?.name ?? null}
          busy={readingConflict || retrying || !writable}
          error={conflictError}
          preview={
            conflictAccount && (
              <dl className="account-conflict-preview">
                <dt>{t("accountName")}</dt>
                <dd>{conflictAccount.name}</dd>
                <dt>{t("accountBalance")}</dt>
                <dd>
                  {NumberUtils.formatCurrency(
                    conflictAccount.balance,
                    format.currency,
                    format.locale,
                  )}
                </dd>
                <dt>{t("accountType")}</dt>
                <dd>
                  {t(
                    conflictAccount.type === "savings"
                      ? "accountSavings"
                      : "accountChecking",
                  )}
                </dd>
                <dt>{t("accountDescription")}</dt>
                <dd>{conflictAccount.description}</dd>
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
