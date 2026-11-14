import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton, IonCheckbox, IonInput, IonSpinner } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type RestoreSetup,
  type RestoreDeviceAdoption,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import "./RecoveryKeyDialog.scss";

export function RestoreDialog({
  create,
  onClose,
}: {
  create(adopt: RestoreDeviceAdoption): RestoreSetup;
  onClose(): void;
}) {
  const { t } = useTranslation(),
    { session } = useLocaleSession();
  const [setup, setSetup] = useState<RestoreSetup | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    let current: RestoreSetup | undefined;
    try {
      current = create(async (preferences, signal) => {
        await session.save(preferences, signal);
      });
      setSetup(current);
      setFailure(null);
    } catch (error) {
      setFailure(error);
    }
    return () => current?.dispose();
  }, [create, session.save]);
  return setup ? (
    <RestoreForm setup={setup} onClose={onClose} />
  ) : failure ? (
    <StandardModalLayout isOpen title={t("restoreTitle")} onClose={onClose}>
      <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
    </StandardModalLayout>
  ) : null;
}

function RestoreForm({
  setup,
  onClose,
}: {
  setup: RestoreSetup;
  onClose(): void;
}) {
  const { t } = useTranslation(),
    { preferences } = useLocaleSession(),
    { request } = useApiRequest();
  const state = useSyncExternalStore(setup.subscribe, setup.getSnapshot);
  const [entries, setEntries] = useState<
    Array<{ file: File; passphrase: string }>
  >([]);
  const [settings, setSettings] = useState(false),
    [notifications, setNotifications] = useState(false),
    [device, setDevice] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const fileInput = useRef<HTMLInputElement>(null),
    fileId = useId();
  const busy = ["working", "submitting", "checking", "finishing"].includes(
    state.phase,
  );
  const number = new Intl.NumberFormat(preferences.formatLocale);
  const clear = () => {
    setEntries([]);
    if (fileInput.current) fileInput.current.value = "";
  };
  useEffect(() => {
    if (state.phase === "closed") {
      setEntries([]);
      if (fileInput.current) fileInput.current.value = "";
    }
  }, [state.phase]);
  const run = (work: () => Promise<void>) => {
    setError(null);
    return request(work, {
      context: t("restoreTitle"),
      showErrorToast: false,
      checkOffline: false,
      onError(failure) {
        if (failure.code !== "cancelled") setError(failure);
      },
    });
  };
  return (
    <StandardModalLayout
      isOpen
      title={t("restoreTitle")}
      onClose={onClose}
      dirty={
        entries.length > 0 ||
        state.phase === "review" ||
        state.phase === "working"
      }
    >
      <div className="recovery-fields" aria-busy={busy}>
        {state.phase === "input" && (
          <>
            <p>{t("restoreScope")}</p>
            <label htmlFor={fileId}>{t("restoreFiles")}</label>
            <input
              id={fileId}
              ref={fileInput}
              type="file"
              multiple
              accept=".zip,application/zip"
              onChange={(event) =>
                setEntries(
                  Array.from(event.target.files ?? [], (file) => ({
                    file,
                    passphrase: "",
                  })),
                )
              }
            />
            <p>{t("restorePassphraseHelp")}</p>
            {entries.map((entry, index) => (
              <IonInput
                key={index}
                label={t("restorePassphraseFor", { name: entry.file.name })}
                labelPlacement="stacked"
                fill="outline"
                type="password"
                autocomplete="off"
                maxlength={4096}
                value={entry.passphrase}
                onIonInput={(event) =>
                  setEntries((current) =>
                    current.map((value, position) =>
                      position === index
                        ? { ...value, passphrase: event.detail.value ?? "" }
                        : value,
                    ),
                  )
                }
              />
            ))}
            <IonButton
              disabled={
                !entries.length || entries.some((entry) => !entry.passphrase)
              }
              onClick={() => {
                const selected = { entries };
                clear();
                setSettings(false);
                setNotifications(false);
                setDevice(false);
                void run(() => setup.start(selected));
              }}
            >
              {t("restoreVerify")}
            </IonButton>
          </>
        )}
        {busy && (
          <div role="status">
            <IonSpinner name="crescent" />
            <p>
              {t(
                state.phase === "submitting"
                  ? "restoreSubmitting"
                  : state.phase === "checking"
                    ? "restoreChecking"
                    : state.phase === "finishing"
                      ? "restoreFinishing"
                      : "restorePreparing",
              )}
            </p>
            {state.phase === "working" && state.progress && (
              <p>
                {t("restoreProgress", {
                  current: number.format(
                    Math.min(state.progress.file + 1, state.progress.files),
                  ),
                  total: number.format(state.progress.files),
                })}
              </p>
            )}
          </div>
        )}
        {state.phase === "review" && state.review && (
          <>
            <p>{t("restoreReview")}</p>
            <p>
              {t("restoreSummary", {
                budgets: number.format(state.review.summary.budgets),
                rows: number.format(state.review.summary.sourceRows),
                images: number.format(state.review.summary.images),
              })}
            </p>
            <p>{t("restoreReviewHelp")}</p>
            {state.review.summary.personalStageId && (
              <>
                <IonCheckbox
                  checked={settings}
                  onIonChange={(event) => setSettings(event.detail.checked)}
                >
                  {t("restoreSettings")}
                </IonCheckbox>
                <IonCheckbox
                  checked={notifications}
                  onIonChange={(event) =>
                    setNotifications(event.detail.checked)
                  }
                >
                  {t("restoreNotifications")}
                </IonCheckbox>
              </>
            )}
            {state.review.devicePreferences && (
              <IonCheckbox
                checked={device}
                onIonChange={(event) => setDevice(event.detail.checked)}
              >
                {t("restoreDevice")}
              </IonCheckbox>
            )}
            <IonButton
              onClick={() =>
                void run(async () =>
                  setup.confirm({
                    settings: settings ? "use-backup" : "keep-current",
                    notifications: notifications
                      ? "use-backup"
                      : "keep-current",
                    device: device ? "use-backup" : "keep-current",
                  }),
                )
              }
            >
              {t("restoreConfirm")}
            </IonButton>
          </>
        )}
        {["working", "review"].includes(state.phase) && (
          <IonButton fill="outline" onClick={() => setup.cancel()}>
            {t("cancel")}
          </IonButton>
        )}
        {["submitting", "checking", "pending"].includes(state.phase) && (
          <p>{t("restorePendingHelp")}</p>
        )}
        {state.phase === "pending" &&
          state.pending.map((record, index) => (
            <IonButton
              key={record.intent.request.requestId}
              onClick={() =>
                void run(() => setup.check(record.intent.request.requestId))
              }
            >
              {t("restoreCheck", { number: number.format(index + 1) })}
            </IonButton>
          ))}
        {state.phase === "finish-retry" && (
          <>
            <p>{t("restoreFinishRetry")}</p>
            <IonButton onClick={() => void run(() => setup.finish())}>
              {t("retry")}
            </IonButton>
          </>
        )}
        {state.phase === "complete" && (
          <p role="status">{t("restoreComplete")}</p>
        )}
        {state.phase === "failed" && <p role="status">{t("restoreFailed")}</p>}
        {state.phase === "not-submitted" && (
          <p role="status">{t("restoreNotSubmitted")}</p>
        )}
        {["complete", "failed", "not-submitted"].includes(state.phase) && (
          <IonButton onClick={() => void run(async () => setup.reset())}>
            {t("restoreAnother")}
          </IonButton>
        )}
        {state.cleanupPending && <p role="status">{t("restoreCleanup")}</p>}
        {(state.error !== null || error !== null) && (
          <p role="alert">
            {t(errorTranslationKey(state.error ?? error), { ns: "errors" })}
          </p>
        )}
        {state.error !== null &&
          errorTranslationKey(state.error) === "dependency_conflict" && (
            <p>{t("restoreDependencies")}</p>
          )}
      </div>
    </StandardModalLayout>
  );
}
