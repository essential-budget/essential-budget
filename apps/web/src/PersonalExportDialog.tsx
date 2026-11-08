import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton, IonCheckbox, IonInput, IonSpinner } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  captureDevicePreferences,
  type PersonalExportSetup,
  type PlatformError,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { openRecoverySheet } from "./recovery-sheet.js";
import { useArchiveDownloadTarget } from "./components/useArchiveDownloadTarget.js";
import "./RecoveryKeyDialog.scss";

export function PersonalExportDialog({
  create,
  onClose,
}: {
  create(): PersonalExportSetup;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<PersonalExportSetup | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    let current: PersonalExportSetup | undefined;
    try {
      current = create();
      setSetup(current);
      setFailure(null);
    } catch (error) {
      setFailure(error);
    }
    return () => current?.dispose();
  }, [create]);
  return setup ? (
    <PersonalExportForm setup={setup} onClose={onClose} />
  ) : failure ? (
    <StandardModalLayout
      isOpen
      title={t("personalExportTitle")}
      onClose={onClose}
    >
      <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
    </StandardModalLayout>
  ) : null;
}
function PersonalExportForm({
  setup,
  onClose,
}: {
  setup: PersonalExportSetup;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const download = useArchiveDownloadTarget(t("personalExportSave"));
  const state = useSyncExternalStore(setup.subscribe, setup.getSnapshot);
  const { request } = useApiRequest();
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [independent, setIndependent] = useState(false);
  const [includeDevice, setIncludeDevice] = useState(false);
  const [error, setError] = useState<PlatformError | null>(null);
  const [sheetBlocked, setSheetBlocked] = useState(false);
  const sheet = useRef<(() => void) | undefined>(undefined);
  const busy = ["preparing", "exporting", "delivering", "cancelling"].includes(
    state.phase,
  );
  const clearSecret = () => {
    setPassphrase("");
    setConfirmation("");
    setVisible(false);
    setIndependent(false);
    sheet.current?.();
    sheet.current = undefined;
  };
  useEffect(() => () => sheet.current?.(), []);
  useEffect(() => {
    if (state.phase === "closed") {
      setPassphrase("");
      setConfirmation("");
      setVisible(false);
      setIndependent(false);
      sheet.current?.();
      sheet.current = undefined;
    }
  }, [state.phase]);
  const run = async (work: () => Promise<void>) => {
    setError(null);
    setSheetBlocked(false);
    await request(work, {
      context: t("personalExportTitle"),
      showErrorToast: false,
      checkOffline: false,
      onError: (failure) => {
        if (failure.code !== "cancelled") setError(failure);
      },
    });
  };
  return (
    <StandardModalLayout
      isOpen
      title={t("personalExportTitle")}
      onClose={onClose}
      dirty={Boolean(passphrase || confirmation)}
    >
      <div className="recovery-fields" aria-busy={busy}>
        {download.frame}
        <p>{t("personalExportScope")}</p>
        <p>{t("recoveryCompleteSetHelp")}</p>
        {state.phase === "input" && (
          <>
            <p>{t("recoveryPassphraseHelp")}</p>
            <IonInput
              label={t("recoveryPassphrase")}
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
              label={t("recoveryConfirm")}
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
                  title: t("personalExportSheetTitle"),
                  budget: t("personalExportTitle"),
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
            <IonCheckbox
              checked={includeDevice}
              onIonChange={(event) => setIncludeDevice(event.detail.checked)}
            >
              {t("personalExportDevice")}
            </IonCheckbox>
            <IonButton
              disabled={!passphrase || !confirmation || !independent}
              onClick={() => {
                const enrollment = {
                  passphrase,
                  confirmation,
                  independentRecoveryConfirmed: independent,
                };
                clearSecret();
                void run(() =>
                  setup.start(
                    enrollment,
                    includeDevice
                      ? captureDevicePreferences(preferences)
                      : null,
                  ),
                );
              }}
            >
              {t("personalExportCreate")}
            </IonButton>
          </>
        )}
        {busy && (
          <div role="status">
            <IonSpinner name="crescent" />
            <p>
              {t(
                state.phase === "preparing"
                  ? "recoveryPreparing"
                  : state.phase === "exporting"
                    ? "personalExportPreparing"
                    : state.phase === "delivering"
                      ? "personalExportSending"
                      : "personalExportCancelling",
              )}
            </p>
          </div>
        )}
        {state.phase === "ready" && state.url && (
          <>
            <p role="status">{t("personalExportReady")}</p>
            <IonButton
              href={state.url}
              target={download.target}
              onClick={(event) => {
                if (!setup.beginDownload()) event.preventDefault();
              }}
            >
              {t("personalExportSave")}
            </IonButton>
          </>
        )}
        {["preparing", "exporting", "ready", "delivering"].includes(
          state.phase,
        ) && (
          <IonButton fill="outline" onClick={() => setup.cancel()}>
            {t("cancel")}
          </IonButton>
        )}
        {state.phase === "retry" && (
          <>
            <p role="status">{t("personalExportRetry")}</p>
            <IonButton onClick={() => void run(() => setup.retry())}>
              {t("retry")}
            </IonButton>
          </>
        )}
        {state.phase === "complete" && (
          <p role="status">{t("personalExportComplete")}</p>
        )}
        {state.receipt && state.receipt.cleanup !== "complete" && (
          <p role="status">{t("personalExportCleanup")}</p>
        )}
        {state.receipt?.captureRelease === "unconfirmed" && (
          <p role="status">{t("personalExportCaptureCleanup")}</p>
        )}
        {(error || state.error) && (
          <p role="alert">
            {t(errorTranslationKey(error ?? state.error), { ns: "errors" })}
          </p>
        )}
        {sheetBlocked && <p role="alert">{t("recoverySheetBlocked")}</p>}
        <p>{t("personalExportStorageHelp")}</p>
      </div>
    </StandardModalLayout>
  );
}
