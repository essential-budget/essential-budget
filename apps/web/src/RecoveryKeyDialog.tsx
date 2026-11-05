import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton, IonCheckbox, IonInput, IonSpinner } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type RecoverySetup,
  type PlatformError,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { openRecoverySheet } from "./recovery-sheet.js";
import "./RecoveryKeyDialog.scss";

export function RecoveryKeyDialog({
  budgetId,
  name,
  create,
  onClose,
}: {
  budgetId: string;
  name: string;
  create: (budgetId: string) => RecoverySetup;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<RecoverySetup | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    let controller: RecoverySetup | undefined;
    try {
      controller = create(budgetId);
      setSetup(controller);
      setFailure(null);
      void controller.refresh().catch(() => {});
    } catch (error) {
      setFailure(error);
    }
    return () => controller?.dispose();
  }, [budgetId, create]);
  return setup ? (
    <RecoveryForm setup={setup} name={name} onClose={onClose} />
  ) : failure ? (
    <StandardModalLayout isOpen title={t("recoveryTitle")} onClose={onClose}>
      <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
    </StandardModalLayout>
  ) : null;
}
function RecoveryForm({
  setup,
  name,
  onClose,
}: {
  setup: RecoverySetup;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(setup.subscribe, setup.getSnapshot);
  const { request } = useApiRequest();
  const [passphrase, setPassphrase] = useState("");
  const [currentPassphrase, setCurrentPassphrase] = useState("");
  const [rotating, setRotating] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [independent, setIndependent] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<PlatformError | null>(null);
  const [sheetBlocked, setSheetBlocked] = useState(false);
  const sheet = useRef<(() => void) | undefined>(undefined);
  const busy = ["loading", "preparing", "saving", "verifying"].includes(
    state.phase,
  );
  useEffect(
    () => () => {
      sheet.current?.();
    },
    [],
  );
  useEffect(() => {
    if (state.phase !== "closed" && state.phase !== "error") return;
    setPassphrase("");
    setCurrentPassphrase("");
    setRotating(false);
    setConfirmation("");
    setVisible(false);
    setIndependent(false);
    sheet.current?.();
    sheet.current = undefined;
  }, [state.phase]);
  const run = async (work: () => Promise<void>) => {
    setError(null);
    setSheetBlocked(false);
    await request(work, {
      context: t("recoveryTitle"),
      showErrorToast: false,
      checkOffline: false,
      onError: setError,
      onSuccess: () => {
        if (rotating) setRotated(true);
        setRotating(false);
      },
    });
  };
  return (
    <StandardModalLayout
      isOpen
      title={t("recoveryTitle")}
      onClose={onClose}
      dirty={Boolean(passphrase || confirmation || currentPassphrase)}
    >
      <div className="recovery-fields" aria-busy={busy}>
        <p>{t("recoveryBudget", { name })}</p>
        <p>{t("recoveryCompleteSetHelp")}</p>
        {state.phase === "loading" && <p role="status">{t("loading")}</p>}
        {(state.phase === "missing" ||
          (state.phase === "configured" && rotating)) && (
          <>
            {rotating && (
              <>
                <p>{t("recoveryRotationHelp")}</p>
                <IonInput
                  label={t("recoveryCurrentPassphrase")}
                  labelPlacement="stacked"
                  fill="outline"
                  type="password"
                  autocomplete="off"
                  value={currentPassphrase}
                  maxlength={4096}
                  onIonInput={(event) =>
                    setCurrentPassphrase(event.detail.value ?? "")
                  }
                />
              </>
            )}
            <p>{t("recoveryPassphraseHelp")}</p>
            <IonInput
              label={t(
                rotating ? "recoveryNewPassphrase" : "recoveryPassphrase",
              )}
              labelPlacement="stacked"
              fill="outline"
              type={visible ? "text" : "password"}
              autocomplete="off"
              value={passphrase}
              maxlength={4096}
              onIonInput={(event) => {
                setPassphrase(event.detail.value ?? "");
                setIndependent(false);
                sheet.current?.();
                sheet.current = undefined;
              }}
            />
            <IonInput
              label={t(rotating ? "recoveryNewConfirm" : "recoveryConfirm")}
              labelPlacement="stacked"
              fill="outline"
              type={visible ? "text" : "password"}
              autocomplete="off"
              value={confirmation}
              maxlength={4096}
              onIonInput={(event) => setConfirmation(event.detail.value ?? "")}
            />
            <IonCheckbox
              checked={visible}
              onIonChange={(event) => setVisible(event.detail.checked)}
            >
              {t("recoveryShow")}
            </IonCheckbox>
            <IonButton
              fill="outline"
              disabled={!passphrase}
              onClick={() => {
                sheet.current?.();
                sheet.current = openRecoverySheet({
                  title: t("recoverySheetTitle"),
                  budget: t("recoveryBudget", { name }),
                  passphraseLabel: t("recoveryPassphrase"),
                  passphrase,
                  help: t("recoverySheetHelp"),
                  print: t("print"),
                  close: t("close"),
                  language: document.documentElement.lang,
                });
                setSheetBlocked(!sheet.current);
              }}
            >
              {t("recoverySheet")}
            </IonButton>
            <IonCheckbox
              checked={independent}
              onIonChange={(event) => setIndependent(event.detail.checked)}
            >
              {t("recoveryIndependent")}
            </IonCheckbox>
            <IonButton
              disabled={
                !passphrase ||
                !confirmation ||
                !independent ||
                (rotating && !currentPassphrase)
              }
              onClick={() => {
                const input = {
                  passphrase,
                  confirmation,
                  independentRecoveryConfirmed: independent,
                };
                const current = currentPassphrase;
                setCurrentPassphrase("");
                setPassphrase("");
                setConfirmation("");
                setVisible(false);
                setIndependent(false);
                sheet.current?.();
                sheet.current = undefined;
                void run(() =>
                  rotating ? setup.rotate(current, input) : setup.enroll(input),
                );
              }}
            >
              {t(rotating ? "recoveryRotate" : "recoveryEnroll")}
            </IonButton>
            {rotating && (
              <IonButton
                fill="outline"
                onClick={() => {
                  setCurrentPassphrase("");
                  setPassphrase("");
                  setConfirmation("");
                  setVisible(false);
                  setIndependent(false);
                  setRotating(false);
                  sheet.current?.();
                  sheet.current = undefined;
                }}
              >
                {t("cancel")}
              </IonButton>
            )}
          </>
        )}
        {state.phase === "configured" && !rotating && (
          <>
            <p role="status">
              {t(
                rotated
                  ? "recoveryRotated"
                  : state.verified
                    ? "recoveryVerified"
                    : "recoveryConfigured",
              )}
            </p>
            <IonInput
              label={t("recoveryPassphrase")}
              labelPlacement="stacked"
              fill="outline"
              type="password"
              autocomplete="off"
              value={passphrase}
              maxlength={4096}
              onIonInput={(event) => setPassphrase(event.detail.value ?? "")}
            />
            <IonButton
              disabled={!passphrase}
              onClick={() => {
                const submitted = passphrase;
                setPassphrase("");
                setConfirmation("");
                setVisible(false);
                void run(() => setup.verify(submitted));
              }}
            >
              {t("recoveryVerify")}
            </IonButton>
            <IonButton
              fill="outline"
              onClick={() => {
                setPassphrase("");
                setConfirmation("");
                setCurrentPassphrase("");
                setRotated(false);
                setRotating(true);
                setError(null);
              }}
            >
              {t("recoveryChange")}
            </IonButton>
            <p>{t("recoveryRotationHelp")}</p>
          </>
        )}
        {state.phase === "retry" && (
          <>
            <p role="status">{t("recoveryUnconfirmed")}</p>
            <IonButton onClick={() => void run(() => setup.retry())}>
              {t("retry")}
            </IonButton>
          </>
        )}
        {state.phase === "error" && (
          <IonButton onClick={() => void run(() => setup.refresh())}>
            {t("retry")}
          </IonButton>
        )}
        {["preparing", "saving", "verifying"].includes(state.phase) && (
          <div role="status">
            <IonSpinner name="crescent" />
            <p>
              {t(
                state.phase === "preparing"
                  ? rotating
                    ? "recoveryRotating"
                    : "recoveryPreparing"
                  : state.phase === "saving"
                    ? "saving"
                    : "recoveryVerifying",
              )}
            </p>
            <IonButton fill="outline" onClick={() => setup.cancel()}>
              {t("cancel")}
            </IonButton>
          </div>
        )}
        {(error || state.error) && (
          <p role="alert">
            {t(errorTranslationKey(error ?? state.error), { ns: "errors" })}
          </p>
        )}
        {sheetBlocked && <p role="alert">{t("recoverySheetBlocked")}</p>}
        <p>{t("recoveryNotBackup")}</p>
      </div>
    </StandardModalLayout>
  );
}
