import { useEffect, useState, useSyncExternalStore } from "react";
import { IonButton, IonSpinner } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  errorTranslationKey,
  type BudgetBackupScreen,
  type BudgetBackupState,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { useArchiveDownloadTarget } from "./components/useArchiveDownloadTarget.js";
import "./BudgetBackupDialog.scss";

type BackupJob = NonNullable<BudgetBackupState["activeJob"]>;
const jobLabels = {
  queued: "budgetBackupQueued",
  running: "budgetBackupRunning",
  "retry-wait": "budgetBackupRetryWait",
  uncertain: "budgetBackupUncertain",
  succeeded: "budgetBackupSucceeded",
  failed: "budgetBackupFailed",
  cancelled: "budgetBackupCancelled",
} as const;
export function BudgetBackupDialog({
  budgetId,
  name,
  create,
  onClose,
  onRecovery,
  retained = false,
}: {
  budgetId: string;
  name: string;
  create(budgetId: string, retained?: boolean): BudgetBackupScreen;
  retained?: boolean;
  onClose(): void;
  onRecovery?: () => void;
}) {
  const { t } = useTranslation(),
    [screen, setScreen] = useState<BudgetBackupScreen | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    let current: BudgetBackupScreen | undefined;
    try {
      current = create(budgetId, retained);
      setScreen(current);
      setFailure(null);
      void current.management.refresh().catch(() => {});
    } catch (error) {
      setFailure(error);
    }
    return () => current?.dispose();
  }, [create, budgetId, retained]);
  return screen ? (
    <BackupForm
      screen={screen}
      name={name}
      onClose={onClose}
      {...(onRecovery ? { onRecovery } : {})}
    />
  ) : failure ? (
    <StandardModalLayout
      isOpen
      title={t("budgetBackupTitle")}
      onClose={onClose}
    >
      <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
    </StandardModalLayout>
  ) : null;
}
function BackupForm({
  screen,
  name,
  onClose,
  onRecovery,
}: {
  screen: BudgetBackupScreen;
  name: string;
  onClose(): void;
  onRecovery?: () => void;
}) {
  const { t } = useTranslation(),
    { session, preferences } = useLocaleSession(),
    { request } = useApiRequest();
  const download = useArchiveDownloadTarget(t("personalExportSave"));
  const state = useSyncExternalStore(
      screen.management.subscribe,
      screen.management.getSnapshot,
    ),
    archive = useSyncExternalStore(
      screen.archive.subscribe,
      screen.archive.getSnapshot,
    );
  const busy = state.operation !== null,
    exportBusy = ["exporting", "ready", "delivering", "cancelling"].includes(
      archive.phase,
    ),
    closed = state.closed || archive.phase === "closed";
  const blocked = busy || exportBusy || closed;
  const run = (work: () => Promise<void>) =>
    request(work, {
      context: t("budgetBackupTitle"),
      showErrorToast: false,
      checkOffline: false,
    });
  const date = (value: string) =>
    DateUtils.formatDateTime(
      value,
      preferences.formatLocale,
      session.timeZone,
      preferences.dateFormat ?? "short",
    );
  function jobCard(job: BackupJob, tracked = false) {
    return (
      <li key={job.id} className="budget-backup-card">
        <div>
          <strong>
            {tracked ? t("budgetBackupTrackedJob") : date(job.createdAt)}
          </strong>
          <p>
            {t(
              job.cancelRequestedAt && job.finishedAt === null
                ? "budgetBackupCancelling"
                : jobLabels[job.state],
            )}
          </p>
        </div>
        {job.error && (
          <p role="alert">
            {t(errorTranslationKey(job.error), { ns: "errors" })}
          </p>
        )}
        {job.finishedAt === null && !state.retained && (
          <div className="budget-backup-actions">
            <IonButton
              fill="outline"
              size="small"
              disabled={blocked}
              onClick={() => void run(() => screen.management.check(job.id))}
            >
              {t("budgetBackupCheck")}
            </IonButton>
            <IonButton
              fill="outline"
              size="small"
              disabled={
                blocked ||
                Boolean(
                  state.cancellingJobId && state.cancellingJobId !== job.id,
                )
              }
              onClick={() =>
                void run(() => screen.management.cancelJob(job.id))
              }
            >
              {t(
                state.cancellingJobId === job.id
                  ? "budgetBackupCancelRetry"
                  : "budgetBackupCancelJob",
              )}
            </IonButton>
          </div>
        )}
      </li>
    );
  }
  return (
    <StandardModalLayout
      isOpen
      title={t("budgetBackupTitle")}
      onClose={onClose}
    >
      <div className="budget-backup-fields" aria-busy={busy || exportBusy}>
        {download.frame}
        <p>
          <strong>{t("recoveryBudget", { name })}</strong>
        </p>
        {state.retained ? (
          <p role="status">{t("budgetBackupRetainedHelp")}</p>
        ) : (
          <>
            <p>{t("budgetBackupHelp")}</p>
            <p>{t("budgetBackupBackgroundHelp")}</p>
          </>
        )}
        {state.key === "missing" && (
          <div role="status">
            <p>{t("budgetBackupMissingKey")}</p>
            {onRecovery && (
              <IonButton disabled={blocked} onClick={onRecovery}>
                {t("recoveryTitle")}
              </IonButton>
            )}
          </div>
        )}
        <div className="budget-backup-actions">
          {!state.retained && (
            <IonButton
              disabled={
                blocked || state.key !== "ready" || state.pending.length > 0
              }
              onClick={() => void run(() => screen.management.create())}
            >
              {t("budgetBackupCreate")}
            </IonButton>
          )}
          <IonButton
            fill="outline"
            disabled={blocked}
            onClick={() => void run(() => screen.management.refresh())}
          >
            {t("budgetBackupRefresh")}
          </IonButton>
        </div>
        {!state.retained && state.pending.length > 0 && (
          <div role="status">
            <p>{t("budgetBackupPending", { count: state.pending.length })}</p>
            <IonButton
              disabled={blocked}
              onClick={() => void run(() => screen.management.confirmPending())}
            >
              {t("budgetBackupConfirm")}
            </IonButton>
          </div>
        )}
        {busy && (
          <div role="status" className="budget-backup-progress">
            <IonSpinner name="crescent" />
            <p>{t("budgetBackupWorking")}</p>
            <IonButton fill="outline" onClick={screen.management.stopChecking}>
              {t("budgetBackupStopChecking")}
            </IonButton>
          </div>
        )}
        {state.error && (
          <p role="alert">
            {t(errorTranslationKey(state.error), { ns: "errors" })}
          </p>
        )}
        {state.trackingJobId && (
          <section aria-label={t("budgetBackupTrackedJob")}>
            {state.activeJob ? (
              <ul className="budget-backup-list">
                {jobCard(state.activeJob, true)}
              </ul>
            ) : (
              <IonButton
                disabled={blocked}
                onClick={() =>
                  void run(() => screen.management.check(state.trackingJobId!))
                }
              >
                {t("budgetBackupCheck")}
              </IonButton>
            )}
          </section>
        )}
        <section aria-label={t("budgetBackupSaved")}>
          <h2>{t("budgetBackupSaved")}</h2>
          {state.generations?.generations.length === 0 && (
            <p>{t("budgetBackupNone")}</p>
          )}
          <ul className="budget-backup-list">
            {state.generations?.generations.map((generation) => (
              <li key={generation.id} className="budget-backup-card">
                <div>
                  <strong>{date(generation.createdAt)}</strong>
                  {generation.id === state.generations?.currentGenerationId && (
                    <p>{t("budgetBackupLatest")}</p>
                  )}
                </div>
                <IonButton
                  fill="outline"
                  disabled={blocked}
                  onClick={() =>
                    void run(() => screen.archive.start(generation.id))
                  }
                >
                  {t("budgetBackupDownload", {
                    date: date(generation.createdAt),
                  })}
                </IonButton>
              </li>
            ))}
          </ul>
          {state.generations?.nextCursor && (
            <IonButton
              fill="clear"
              disabled={blocked}
              onClick={() =>
                void run(() => screen.management.olderGenerations())
              }
            >
              {t("budgetBackupOlder")}
            </IonButton>
          )}
        </section>
        {["exporting", "delivering", "cancelling"].includes(archive.phase) && (
          <div role="status" className="budget-backup-progress">
            <IonSpinner name="crescent" />
            <p>
              {t(
                archive.phase === "exporting"
                  ? "personalExportPreparing"
                  : archive.phase === "delivering"
                    ? "personalExportSending"
                    : "personalExportCancelling",
              )}
            </p>
          </div>
        )}
        {archive.phase === "ready" && archive.url && (
          <>
            <p role="status">{t("personalExportReady")}</p>
            <IonButton
              href={archive.url}
              target={download.target}
              onClick={(event) => {
                if (!screen.archive.beginDownload()) event.preventDefault();
              }}
            >
              {t("personalExportSave")}
            </IonButton>
          </>
        )}
        {["exporting", "ready", "delivering"].includes(archive.phase) && (
          <IonButton fill="outline" onClick={screen.archive.cancel}>
            {t("cancel")}
          </IonButton>
        )}
        {archive.phase === "retry" && (
          <>
            <p role="status">{t("budgetBackupRetryDownload")}</p>
            <div className="budget-backup-actions">
              <IonButton
                disabled={busy || closed}
                onClick={() => void run(() => screen.archive.retry())}
              >
                {t("retry")}
              </IonButton>
              <IonButton fill="outline" onClick={screen.archive.cancel}>
                {t("budgetBackupChooseAnother")}
              </IonButton>
            </div>
          </>
        )}
        {archive.phase === "complete" && (
          <p role="status">{t("personalExportComplete")}</p>
        )}
        {archive.receipt && archive.receipt.cleanup !== "complete" && (
          <p role="status">{t("personalExportCleanup")}</p>
        )}
        {archive.receipt?.holdRelease === "unconfirmed" && (
          <p role="status">{t("budgetBackupHoldCleanup")}</p>
        )}
        {archive.error && (
          <p role="alert">
            {t(errorTranslationKey(archive.error), { ns: "errors" })}
          </p>
        )}
        <section aria-label={t("budgetBackupJobs")}>
          <h2>{t("budgetBackupJobs")}</h2>
          {state.jobs?.jobs.length === 0 && <p>{t("budgetBackupNoJobs")}</p>}
          <ul className="budget-backup-list">
            {state.jobs?.jobs
              .filter((entry) => entry.job.id !== state.trackingJobId)
              .map((entry) => jobCard(entry.job))}
          </ul>
          {state.jobs?.nextCursor && (
            <IonButton
              fill="clear"
              disabled={blocked}
              onClick={() => void run(() => screen.management.olderJobs())}
            >
              {t("budgetBackupOlderJobs")}
            </IonButton>
          )}
        </section>
        <p>{t("personalExportStorageHelp")}</p>
      </div>
    </StandardModalLayout>
  );
}
