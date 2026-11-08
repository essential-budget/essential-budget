import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  IonButton,
  IonInput,
  IonItem,
  IonLabel,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import {
  chevronForwardOutline,
  colorPaletteOutline,
  imagesOutline,
  trashOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  budgetFormNameIssue,
  budgetCommandSchema,
  platformError,
  type BudgetCollection,
  type BudgetCommand,
  type BudgetEntity,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { FormError } from "./components/FormError.js";
import { Icon } from "./components/Icon.js";
import { useApiRequest } from "./useApiRequest.js";
import "./BudgetFormDialog.scss";

export function BudgetFormDialog({
  store,
  budget,
  onClose,
  onDelete,
}: {
  store: BudgetCollection;
  budget: Readonly<BudgetEntity> | null;
  onClose(): void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const { requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [name, setName] = useState(budget?.name ?? "");
  const [currency, setCurrency] = useState(budget?.currency ?? "USD");
  const [touched, setTouched] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [conflictEpoch, setConflictEpoch] = useState(0);
  const [showConflict, setShowConflict] = useState(false);
  const [conflictBudget, setConflictBudget] =
    useState<Readonly<BudgetEntity> | null>(null);
  const [conflictError, setConflictError] = useState<unknown>(null);
  const [readingConflict, setReadingConflict] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryOperation = useRef<AbortController | null>(null);
  const conflict = conflictEpoch > 0;
  useEffect(() => () => retryOperation.current?.abort(), []);
  useEffect(() => {
    if (!conflictEpoch || !budget) return;
    const owner = new AbortController();
    setReadingConflict(true);
    setConflictBudget(null);
    setConflictError(null);
    void requestOrThrow(() => store.refresh(), {
      context: t("updateConflict"),
      signal: owner.signal,
      showErrorToast: false,
    })
      .then(() => {
        if (owner.signal.aborted) return;
        const current = store.getSnapshot().details[budget.id];
        const row = store
          .getSnapshot()
          .rows.find((value) => value.id === budget.id);
        if (!current || row?.permission !== "owner")
          throw platformError("denied");
        setConflictBudget(current);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setConflictError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReadingConflict(false);
      });
    return () => owner.abort();
  }, [conflictEpoch, budget, store, requestOrThrow, t]);
  const command = useRef<BudgetCommand | null>(null);
  const nameInput = useRef<HTMLIonInputElement>(null);
  const errorId = useId();
  const modeHelpId = useId();
  const appearanceHelpId = useId();
  const nameIssue = budgetFormNameIssue(name, state.rows, budget?.id ?? null);
  const nameError =
    nameIssue === "required"
      ? t("budgetNameRequired")
      : nameIssue === "invalid"
        ? t("budgetNameInvalid")
        : nameIssue === "duplicate"
          ? t("budgetNameDuplicate", { name: name.trim() })
          : "";
  const nameLabel = t("budgetName");
  const nameEpoch = useRef<symbol | null>(null);
  const bindNameInput = useCallback(
    (host: HTMLIonInputElement | null) => {
      nameInput.current = host;
      const epoch = Symbol();
      nameEpoch.current = epoch;
      // Modal children mount after their owner. Bind the native textbox only once
      // its host exists, and fence late work when the label changes or it unmounts.
      void host?.getInputElement().then((input) => {
        if (nameInput.current !== host || nameEpoch.current !== epoch) return;
        input.setAttribute("aria-label", nameLabel);
        input.setAttribute(
          "aria-invalid",
          String(touched && Boolean(nameError)),
        );
        if (touched && nameError)
          input.setAttribute("aria-describedby", errorId);
        else input.removeAttribute("aria-describedby");
      });
    },
    [nameLabel, nameError, touched, errorId],
  );
  const title = t(budget ? "editBudget" : "createBudget");
  const disabled = uncertain || conflict;
  const save = async (signal: AbortSignal, expectedVersion?: number) => {
    if (conflict && expectedVersion === undefined)
      throw platformError("version_conflict");
    if (!command.current) {
      setTouched(true);
      if (nameIssue) throw platformError("invalid_input");
      const requestId = crypto.randomUUID();
      const parsed = budgetCommandSchema.safeParse(
        budget
          ? {
              command: "budget.update",
              requestId,
              budgetId: budget.id,
              expectedVersion: expectedVersion ?? budget.version,
              patch: { name },
            }
          : {
              command: "budget.create",
              requestId,
              input: { name, currency },
            },
      );
      if (!parsed.success) throw platformError("invalid_input");
      command.current = parsed.data;
    }
    const value = command.current;
    await requestOrThrow(
      () => (uncertain ? store.retry(value.requestId) : store.mutate(value)),
      {
        context: title,
        signal,
        showErrorToast: false,
        optimistic: true,
        onError: (error) => {
          if (error.code === "transport_outcome_unknown") {
            setUncertain(true);
            setConflictEpoch(0);
            setShowConflict(false);
          } else {
            command.current = null;
            setUncertain(false);
            if (error.code === "denied" || error.code === "not_found")
              void store.refresh().catch(() => {});
          }
        },
        onVersionConflict: () => {
          setConflictEpoch((value) => value + 1);
          setShowConflict(true);
        },
      },
    );
  };
  const retryChanges = async () => {
    if (!conflictBudget || retryOperation.current || readingConflict) return;
    const controller = new AbortController();
    retryOperation.current = controller;
    setRetrying(true);
    setConflictError(null);
    try {
      await save(controller.signal, conflictBudget.version);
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
        className="budget-form-dialog"
        busy={showConflict || retrying}
        dirty={
          name !== (budget?.name ?? "") ||
          currency !== (budget?.currency ?? "USD")
        }
        saveDisabled={conflict || (!uncertain && nameIssue !== null)}
        onSave={save}
      >
        <div
          className={
            budget
              ? "budget-edit-modal-content"
              : "budget-create-dialog-content"
          }
        >
          {!budget && (
            <>
              <IonSegment value="manual" className="mode-segment">
                <IonSegmentButton value="manual">
                  <IonLabel>{t("budgetManual")}</IonLabel>
                </IonSegmentButton>
                <IonSegmentButton
                  value="ai"
                  disabled
                  aria-describedby={modeHelpId}
                >
                  <IonLabel>{t("budgetGenerated")}</IonLabel>
                </IonSegmentButton>
                <IonSegmentButton
                  value="receipts"
                  disabled
                  aria-describedby={modeHelpId}
                >
                  <IonLabel>{t("budgetFromReceipts")}</IonLabel>
                </IonSegmentButton>
              </IonSegment>
              <p className="budget-form-caption" id={modeHelpId}>
                {t("budgetSourcesUnavailable")}
              </p>
            </>
          )}
          <div className="manual-mode-content">
            <IonItem lines="inset" className="budget-name-item">
              <div className="budget-form-field">
                <FieldLabel label={t("budgetFormName")} required />
                <IonInput
                  className="no-underline"
                  ref={bindNameInput}
                  value={name}
                  placeholder={t("budgetNamePlaceholder")}
                  required
                  disabled={disabled}
                  autofocus
                  autocorrect="off"
                  autocapitalize="off"
                  onIonInput={(event) => {
                    setName(event.detail.value ?? "");
                    setTouched(true);
                  }}
                  onIonBlur={() => setTouched(true)}
                />
                <FormError
                  id={errorId}
                  message={nameError}
                  show={touched && !uncertain}
                />
              </div>
            </IonItem>
            {!budget && (
              <IonItem lines="inset">
                <IonSelect
                  label={t("budgetCurrency")}
                  labelPlacement="stacked"
                  value={currency}
                  disabled={disabled}
                  cancelText={t("cancel")}
                  okText={t("welcomeContinue")}
                  onIonChange={(event) => {
                    if (typeof event.detail.value === "string")
                      setCurrency(event.detail.value);
                  }}
                >
                  {Intl.supportedValuesOf("currency").map((code) => (
                    <IonSelectOption key={code} value={code}>
                      {code}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              </IonItem>
            )}
            <IonItem
              lines="inset"
              button
              detail={false}
              disabled
              aria-describedby={appearanceHelpId}
            >
              <div className="budget-appearance-row">
                <Icon
                  ionIcon={colorPaletteOutline}
                  style={{ color: "var(--ion-color-primary)" }}
                />
                <IonLabel>{t("budgetTheme")}</IonLabel>
                <IonNote slot="end">
                  {t(budget?.themeId ? "budgetCustom" : "budgetDefault")}
                  <Icon ionIcon={chevronForwardOutline} />
                </IonNote>
              </div>
            </IonItem>
            <IonItem
              lines="none"
              button
              detail={false}
              disabled
              aria-describedby={appearanceHelpId}
            >
              <div className="budget-appearance-row">
                <Icon
                  ionIcon={imagesOutline}
                  style={{ color: "var(--ion-color-primary)" }}
                />
                <IonLabel>{t("budgetIconSet")}</IonLabel>
                <IonNote slot="end">
                  {t(budget?.iconSetId ? "budgetCustom" : "budgetDefault")}
                  <Icon ionIcon={chevronForwardOutline} />
                </IonNote>
              </div>
            </IonItem>
            <p className="budget-form-caption" id={appearanceHelpId}>
              {t("budgetAppearanceUnavailable")}
            </p>
          </div>
          {budget && (
            <p className="budget-form-caption">
              {t("budgetSharingUnavailable")}
            </p>
          )}
          {budget && onDelete && (
            <div className="modal-delete-button-container">
              <IonButton
                fill="clear"
                color="danger"
                disabled={disabled}
                onClick={onDelete}
              >
                <Icon
                  slot="start"
                  ionIcon={trashOutline}
                  style={{ color: "var(--ion-color-danger)" }}
                />
                {t("deleteBudget")}
              </IonButton>
            </div>
          )}
          {uncertain && (
            <p role="status" className="budget-form-caption">
              {t("budgetUnconfirmed")}
            </p>
          )}
          {conflict && (
            <div className="budget-form-caption">
              <p role="status">{t("budgetChangedSinceOpen")}</p>
              <IonButton onClick={() => setShowConflict(true)}>
                {t("conflictReview")}
              </IonButton>
            </div>
          )}
        </div>
      </StandardModalLayout>
      {showConflict && budget && (
        <VersionConflictModal
          name={budget.name}
          serverName={conflictBudget?.name ?? null}
          busy={readingConflict || retrying}
          error={conflictError}
          onClose={() => setShowConflict(false)}
          onRefresh={() => setConflictEpoch((value) => value + 1)}
          onRetry={() => {
            void retryChanges();
          }}
          onUseServerVersion={onClose}
        />
      )}
    </>
  );
}
