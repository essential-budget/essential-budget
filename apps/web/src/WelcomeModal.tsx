import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonIcon,
  IonInput,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import {
  receiptOutline,
  rocketOutline,
  sparklesOutline,
  walletOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  budgetCommandSchema,
  errorTranslationKey,
  platformError,
  DateUtils,
  type BrowserSession,
  type BudgetCollection,
  type OnboardingCommand,
  type BudgetCommand,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { FeaturesList } from "./components/FeaturesList.js";
import "./WelcomeModal.scss";

type Step = "intro" | "features" | "choice" | "budgetChoice" | "sample";
type Finish = "skip" | "manual" | "sample";
export function WelcomeModal({
  controller,
  store,
  welcomeComplete,
  timezone,
  onClose,
  onManual,
  onSample,
}: {
  controller: BrowserSession;
  store: BudgetCollection;
  welcomeComplete: boolean;
  timezone: string;
  onClose: () => void;
  onManual: () => void;
  onSample: (budgetId: string) => void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const { requestOrThrow } = useApiRequest();
  const collection = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [initialStep] = useState<Step>(welcomeComplete ? "choice" : "intro");
  const [step, setStep] = useState<Step>(initialStep);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [name, setName] = useState<string>(() => t("welcomeSampleName"));
  const [currency, setCurrency] = useState("USD");
  const [startDate, setStartDate] = useState(() =>
    DateUtils.toDateOnlyString(new Date(), timezone),
  );
  const lifetime = useRef<AbortController | null>(null);
  const command = useRef<BudgetCommand | null>(null);
  const completion = useRef<OnboardingCommand | null>(null);
  const complete = useRef(welcomeComplete);
  const finalized = useRef(false);
  const finish = useRef<{ kind: Finish; budgetId?: string }>({ kind: "skip" });
  const active = useRef(false);
  useEffect(() => {
    const owner = new AbortController();
    lifetime.current = owner;
    return () => owner.abort();
  }, []);
  const pending = collection.pending.find(
    (value) =>
      value.operation === "budget.sample" && value.status === "uncertain",
  );
  const blocked = collection.recoveryError || collection.pending.length > 0;
  const completeWelcome = async (signal: AbortSignal) => {
    if (complete.current || welcomeComplete) return;
    completion.current ??= {
      command: "onboarding.complete",
      requestId: crypto.randomUUID(),
    };
    const ready = controller.ready();
    await requestOrThrow(
      ({ signal: callSignal }) =>
        ready.data.completeOnboarding(ready.context, completion.current!, {
          signal: callSignal,
        }),
      { context: t("welcomeTitle"), signal, showErrorToast: false },
    );
    complete.current = true;
  };
  const finishWelcome = async (signal: AbortSignal) => {
    if (finalized.current) return;
    await completeWelcome(signal);
    await controller.refresh({ signal });
    if (!controller.ready().bootstrap.welcomeComplete)
      throw platformError("retry_later");
    finalized.current = true;
  };
  const perform = async (
    kind: Finish,
    action: (signal: AbortSignal) => Promise<string | void>,
  ) => {
    if (active.current) return;
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    active.current = true;
    setBusy(true);
    setError(null);
    let completed = false;
    try {
      const budgetId = await action(signal);
      if (signal.aborted) return;
      finish.current = { kind, ...(budgetId ? { budgetId } : {}) };
      completed = true;
    } catch (failure) {
      if (!signal.aborted) setError(failure);
    } finally {
      active.current = false;
      if (!signal.aborted) {
        setBusy(false);
        if (completed) setOpen(false);
      }
    }
  };
  const createSample = async (signal: AbortSignal) => {
    if (collection.recoveryError) throw platformError("retry_later");
    let result;
    if (pending)
      result = await requestOrThrow(() => store.retry(pending.requestId), {
        context: t("welcomeSampleTitle"),
        signal,
        showErrorToast: false,
        optimistic: true,
      });
    else {
      if (blocked) throw platformError("retry_later");
      if (!command.current) {
        const parsed = budgetCommandSchema.safeParse({
          command: "budget.sample",
          requestId: crypto.randomUUID(),
          input: { name, currency, language: preferences.language, startDate },
        });
        if (!parsed.success) throw platformError("invalid_input");
        command.current = parsed.data;
      }
      try {
        result = await requestOrThrow(() => store.mutate(command.current!), {
          context: t("welcomeSampleTitle"),
          signal,
          showErrorToast: false,
          optimistic: true,
        });
      } catch (failure) {
        if (
          !store
            .getSnapshot()
            .pending.some(
              (value) => value.requestId === command.current?.requestId,
            )
        )
          command.current = null;
        throw failure;
      }
    }
    const budgetId = result.entities[0]?.entity.id;
    if (!budgetId) throw platformError("transport_outcome_unknown");
    complete.current = true;
    await controller.refresh({ signal });
    if (!controller.ready().bootstrap.welcomeComplete)
      throw platformError("retry_later");
    finalized.current = true;
    return budgetId;
  };
  const back = () =>
    setStep(
      step === "features"
        ? "intro"
        : step === "choice"
          ? "features"
          : step === "budgetChoice"
            ? "choice"
            : "budgetChoice",
    );
  return (
    <StandardModalLayout
      isOpen={open}
      title={t("welcomeTitle")}
      className="welcome-modal readable-fonts"
      busy={busy}
      onBeforeClose={finishWelcome}
      {...(step !== initialStep && !pending ? { onBack: back } : {})}
      onClose={() => {
        if (finish.current.kind === "manual") onManual();
        else if (finish.current.kind === "sample" && finish.current.budgetId)
          onSample(finish.current.budgetId);
        else onClose();
      }}
    >
      <div className="welcome-modal__content">
        {error !== null && (
          <p role="alert" className="welcome-modal__error">
            {t(errorTranslationKey(error), { ns: "errors" })}
          </p>
        )}
        {collection.recoveryError ? (
          <div role="alert">
            <p>{t("budgetRecoveryError")}</p>
            <IonButton onClick={store.recover}>{t("retry")}</IonButton>
          </div>
        ) : pending ? (
          <>
            <p role="status">{t("welcomeSamplePending")}</p>
            <IonButton
              onClick={() => {
                void perform("sample", createSample);
              }}
            >
              {t("retry")}
            </IonButton>
          </>
        ) : (
          <>
            {step === "intro" && (
              <>
                <div className="welcome-modal__hero">
                  <img src="/logo.png" alt="" className="welcome-modal__logo" />
                  <h1 className="welcome-modal__title">
                    {t("welcomeHeading")}
                  </h1>
                  <p className="welcome-modal__subtitle">
                    {t("welcomeSubtitle")}
                  </p>
                </div>
                <p className="welcome-modal__description">
                  {t("welcomeDescription")}
                </p>
                <div className="welcome-modal__actions">
                  <IonButton
                    expand="block"
                    className="welcome-modal__primary-btn"
                    onClick={() => setStep("features")}
                  >
                    {t("welcomeGetStarted")}
                  </IonButton>
                </div>
              </>
            )}
            {step === "features" && (
              <>
                <h2 className="welcome-modal__section-title">
                  {t("welcomeHowItWorks")}
                </h2>
                <FeaturesList />
                <div className="welcome-modal__actions">
                  <IonButton
                    expand="block"
                    className="welcome-modal__primary-btn"
                    onClick={() => setStep("choice")}
                  >
                    {t("welcomeContinue")}
                  </IonButton>
                </div>
              </>
            )}
            {step === "choice" && (
              <>
                <h2 className="welcome-modal__section-title">
                  {t("welcomeChoose")}
                </h2>
                <div className="welcome-modal__choice-cards">
                  <button
                    type="button"
                    className="welcome-modal__choice-card"
                    onClick={() => setStep("budgetChoice")}
                  >
                    <IonIcon
                      icon={walletOutline}
                      className="welcome-modal__choice-icon"
                    />
                    <h3>{t("welcomeBudgetFirst")}</h3>
                    <p>{t("welcomeBudgetFirstHelp")}</p>
                  </button>
                  <button
                    type="button"
                    className="welcome-modal__choice-card"
                    disabled
                  >
                    <IonIcon
                      icon={receiptOutline}
                      className="welcome-modal__choice-icon"
                    />
                    <h3>{t("welcomeReceiptsFirst")}</h3>
                    <p>{t("welcomeReceiptsUnavailable")}</p>
                  </button>
                </div>
              </>
            )}
            {step === "budgetChoice" && (
              <>
                <h2 className="welcome-modal__section-title">
                  {t("welcomeChoose")}
                </h2>
                <div className="welcome-modal__choice-cards">
                  <button
                    type="button"
                    className="welcome-modal__choice-card welcome-modal__choice-card--recommended"
                    disabled={blocked}
                    onClick={() => setStep("sample")}
                  >
                    <span className="welcome-modal__choice-badge">
                      {t("welcomeRecommended")}
                    </span>
                    <IonIcon
                      icon={rocketOutline}
                      className="welcome-modal__choice-icon"
                    />
                    <h3>{t("welcomeSampleTitle")}</h3>
                    <p>{t("welcomeSampleHelp")}</p>
                  </button>
                  <button
                    type="button"
                    className="welcome-modal__choice-card"
                    disabled={blocked}
                    onClick={() => {
                      void perform("manual", finishWelcome);
                    }}
                  >
                    <IonIcon
                      icon={sparklesOutline}
                      className="welcome-modal__choice-icon"
                    />
                    <h3>{t("welcomeManualTitle")}</h3>
                    <p>{t("welcomeManualHelp")}</p>
                  </button>
                </div>
              </>
            )}
            {step === "sample" && (
              <>
                <h2 className="welcome-modal__section-title">
                  {t("welcomeSampleTitle")}
                </h2>
                <p className="welcome-modal__description">
                  {t("welcomeSampleConfirm")}
                </p>
                <div className="welcome-modal__sample-fields">
                  <IonInput
                    label={t("budgetName")}
                    labelPlacement="stacked"
                    fill="outline"
                    value={name}
                    onIonInput={(event) => setName(event.detail.value ?? "")}
                    required
                  />
                  <IonSelect
                    label={t("budgetCurrency")}
                    cancelText={t("cancel")}
                    okText={t("welcomeContinue")}
                    labelPlacement="stacked"
                    fill="outline"
                    value={currency}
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
                  <IonInput
                    label={t("welcomeStartDate")}
                    labelPlacement="stacked"
                    fill="outline"
                    type="date"
                    value={startDate}
                    min="0001-01-01"
                    max="9999-12-01"
                    onIonInput={(event) =>
                      setStartDate(event.detail.value ?? "")
                    }
                    required
                  />
                </div>
                <IonButton
                  expand="block"
                  disabled={blocked}
                  className="welcome-modal__primary-btn"
                  onClick={() => {
                    void perform("sample", createSample);
                  }}
                >
                  {t("welcomeCreateSample")}
                </IonButton>
              </>
            )}
          </>
        )}
        {busy && <p role="status">{t("welcomeWorking")}</p>}
      </div>
    </StandardModalLayout>
  );
}
