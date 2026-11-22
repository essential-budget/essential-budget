import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonCheckbox,
  IonInput,
  IonSpinner,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type ReportExportSetup,
  type ReportExportInput,
  type PlatformError,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { openRecoverySheet } from "./recovery-sheet.js";
import { useArchiveDownloadTarget } from "./components/useArchiveDownloadTarget.js";
import "./RecoveryKeyDialog.scss";
import "./ReportExportDialog.scss";

export function ReportExportDialog({
  create,
  capture,
  canCapture,
  onClose,
}: {
  create(): ReportExportSetup;
  capture(kind: "csv" | "xlsx"): ReportExportInput;
  canCapture: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [owned, setOwned] = useState<{
    setup: ReportExportSetup;
    epoch: number;
  } | null>(null);
  const epoch = useRef(0);
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    let current: ReportExportSetup | undefined;
    setOwned(null);
    setFailure(null);
    try {
      current = create();
      setOwned({ setup: current, epoch: ++epoch.current });
    } catch (error) {
      setFailure(error);
    }
    return () => current?.dispose();
  }, [create]);
  return owned ? (
    <ReportExportForm
      key={owned.epoch}
      setup={owned.setup}
      capture={capture}
      canCapture={canCapture}
      onClose={onClose}
    />
  ) : failure ? (
    <StandardModalLayout
      isOpen
      title={t("reportExportTitle")}
      onClose={onClose}
    >
      <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
    </StandardModalLayout>
  ) : null;
}
function ReportExportForm({
  setup,
  capture,
  canCapture,
  onClose,
}: {
  setup: ReportExportSetup;
  capture(kind: "csv" | "xlsx"): ReportExportInput;
  canCapture: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const download = useArchiveDownloadTarget(t("reportExportSave"));
  const state = useSyncExternalStore(setup.subscribe, setup.getSnapshot);
  const { request } = useApiRequest();
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [independent, setIndependent] = useState(false);
  const [kind, setKind] = useState<"csv" | "xlsx">("xlsx");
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
      context: t("reportExportTitle"),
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
      title={t("reportExportTitle")}
      onClose={onClose}
      dirty={Boolean(passphrase || confirmation)}
      className="report-export-dialog"
    >
      <div className="recovery-fields" aria-busy={busy}>
        {download.frame}
        <p>{t("reportExportScope")}</p>
        <p>{t("reportExportCaptureHelp")}</p>
        <details>
          <summary>{t("reportExportOpen")}</summary>
          <p>{t("reportExportOpenHelp")}</p>
          <pre>{t("reportExportManifestCommand")}</pre>
          <pre>{t("reportExportDocumentCommand", { extension: kind })}</pre>
          <p>{t("reportExportOpenWarning")}</p>
        </details>
        {state.phase === "input" && (
          <>
            <IonSelect
              label={t("reportExportFormat")}
              labelPlacement="stacked"
              fill="outline"
              interface="popover"
              value={kind}
              onIonChange={(event) => {
                const value: unknown = event.detail.value;
                if (value === "xlsx" || value === "csv") setKind(value);
              }}
            >
              <IonSelectOption value="xlsx">
                {t("reportExportWorkbook")}
              </IonSelectOption>
              <IonSelectOption value="csv">
                {t("reportExportCsv")}
              </IonSelectOption>
            </IonSelect>
            <p>
              {t(
                kind === "csv"
                  ? "reportExportCsvHelp"
                  : "reportExportWorkbookHelp",
              )}
            </p>
            {!canCapture && <p role="status">{t("reportExportWait")}</p>}
            <p>{t("recoveryPassphraseHelp")}</p>
            <IonInput
              label={t("reportExportPassphrase")}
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
              label={t("reportExportConfirm")}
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
                  title: t("reportExportSheetTitle"),
                  budget: t("reportExportTitle"),
                  passphraseLabel: t("reportExportPassphrase"),
                  passphrase,
                  help: t("reportExportSheetHelp"),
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
                !canCapture || !passphrase || !confirmation || !independent
              }
              onClick={() => {
                const enrollment = {
                  passphrase,
                  confirmation,
                  independentRecoveryConfirmed: independent,
                };
                clearSecret();
                void run(() => {
                  try {
                    return setup.start(enrollment, capture(kind));
                  } finally {
                    enrollment.passphrase = "";
                    enrollment.confirmation = "";
                  }
                });
              }}
            >
              {t("reportExportCreate")}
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
                    ? "reportExportPreparing"
                    : state.phase === "delivering"
                      ? "reportExportSending"
                      : "reportExportCancelling",
              )}
            </p>
          </div>
        )}
        {state.phase === "ready" && state.url && (
          <>
            <p role="status">{t("reportExportReady")}</p>
            <IonButton
              href={state.url}
              target={download.target}
              onClick={(event) => {
                if (!setup.beginDownload()) event.preventDefault();
              }}
            >
              {t("reportExportSave")}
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
            <p role="status">{t("reportExportRetry")}</p>
            <IonButton onClick={() => void run(() => setup.retry())}>
              {t("retry")}
            </IonButton>
          </>
        )}
        {state.phase === "complete" && (
          <p role="status">{t("reportExportComplete")}</p>
        )}
        {state.receipt && state.receipt.cleanup !== "complete" && (
          <p role="status">{t("reportExportCleanup")}</p>
        )}
        {(error || state.error) && (
          <p role="alert">
            {t(errorTranslationKey(error ?? state.error), { ns: "errors" })}
          </p>
        )}
        {sheetBlocked && <p role="alert">{t("recoverySheetBlocked")}</p>}
        <p>{t("reportExportStorageHelp")}</p>
      </div>
    </StandardModalLayout>
  );
}
