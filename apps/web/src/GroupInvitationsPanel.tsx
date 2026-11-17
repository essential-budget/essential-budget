import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  createBrowserInvitationDelivery,
  DateUtils,
  errorTranslationKey,
  instanceInvitationLifecycle,
  instanceInvitationIssueStatus,
  platformError,
  type BrowserInstanceInvitationSession,
  type HostedConnection,
  type InstanceInvitationItem,
  type InstanceInvitationEmailChoice,
  type InvitationClipboard,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { GroupInvitationEmailDialog } from "./GroupInvitationEmailDialog.js";
import { GroupInvitationEmailHistory } from "./GroupInvitationEmailHistory.js";
import { GroupInvitationLinkDialog } from "./GroupInvitationLinkDialog.js";
import { GroupEmailSettingsPanel } from "./GroupEmailSettingsPanel.js";
import "./Sharing.scss";
import "./GroupInvitations.scss";

type Props = {
  owner: BrowserInstanceInvitationSession;
  connection: HostedConnection;
  appOrigin: string;
  clipboard?: InvitationClipboard | undefined;
};
type Scope = {
  owner: BrowserInstanceInvitationSession;
  lifetime: AbortController;
  delivery: ReturnType<typeof createBrowserInvitationDelivery>;
  revision: number;
  connection: HostedConnection;
  appOrigin: string;
};
type Choice =
  | { kind: "issue"; requestId: string }
  | {
      kind: "revoke";
      requestId: string;
      row: Readonly<InstanceInvitationItem>;
    };
const statuses = {
  pending: "groupInvitationPending",
  accepted: "groupInvitationAccepted",
  revoked: "groupInvitationRevoked",
  declined: "groupInvitationDeclined",
  expired: "groupInvitationExpired",
} as const;

/** An active route owns transient material, while original commands remain recoverable. */
export function GroupInvitationsPanel({
  owner,
  connection,
  appOrigin,
  clipboard,
}: Props) {
  const [scope, setScope] = useState<Scope | null>(null);
  const revision = useRef(0);
  const [error, setError] = useState<unknown>(null);
  const { t } = useTranslation();
  useEffect(() => {
    const lifetime = new AbortController();
    setError(null);
    try {
      const delivery = createBrowserInvitationDelivery({
        owner,
        connection,
        appOrigin,
        clipboard,
        lifetime: lifetime.signal,
        now: () => new Date().toISOString(),
      });
      setScope({
        owner,
        lifetime,
        delivery,
        connection,
        appOrigin,
        revision: ++revision.current,
      });
    } catch (failure) {
      setScope(null);
      setError(failure);
    }
    return () => {
      lifetime.abort();
      owner.close();
    };
  }, [owner, connection, appOrigin, clipboard]);
  return error ? (
    <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
  ) : scope?.owner === owner && !scope.lifetime.signal.aborted ? (
    <CurrentInvitations key={scope.revision} scope={scope} />
  ) : (
    <p role="status">{t("loading")}</p>
  );
}

function CurrentInvitations({ scope }: { scope: Scope }) {
  const { owner, lifetime, delivery } = scope;
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const emailState = useSyncExternalStore(
    (listener) => owner.email?.subscribe(listener) ?? (() => {}),
    () => owner.email?.getSnapshot() ?? null,
  );
  const configurationState = useSyncExternalStore(
    (listener) => owner.emailConfiguration?.subscribe(listener) ?? (() => {}),
    () => owner.emailConfiguration?.getSnapshot() ?? null,
  );
  const { t } = useTranslation(),
    { session, preferences } = useLocaleSession();
  const { requestOrThrow } = useApiRequest();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [linkRequest, setLinkRequest] = useState<string | null>(null);
  const [emailChoice, setEmailChoice] = useState<Pick<
    InstanceInvitationEmailChoice,
    "issueRequestId" | "requestId"
  > | null>(null);
  const [now, setNow] = useState(() => new Date().toISOString());
  const [busy, setBusy] = useState(false),
    operation = useRef(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    owner.recover();
    void owner.refresh().catch(() => {});
    const timer = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(timer);
  }, [owner]);
  const rows = state.invitations?.items ?? [];
  const peerBusy = busy || state.busy || (emailState?.busy ?? false);
  const waiting = peerBusy || (configurationState?.busy ?? false);
  const canWrite = state.status === "ready" && !waiting && !state.recoveryError;
  const changed =
    choice?.kind === "revoke" &&
    !rows.some(
      (row) =>
        row.id === choice.row.id &&
        row.version === choice.row.version &&
        instanceInvitationLifecycle(row, now) === "pending",
    );
  const available =
    state.status === "ready"
      ? state.outcomes.filter(
          (outcome) =>
            outcome.hasToken &&
            outcome.receipt?.command === "instance-invitation.issue" &&
            instanceInvitationIssueStatus({
              receipt: outcome.receipt,
              row:
                rows.find((row) => row.id === outcome.receipt?.invitationId) ??
                null,
              complete: state.invitations?.nextAfter === null,
              now,
            }) === "pending",
        )
      : [];
  const selectedLink = available.find(
    (outcome) => outcome.requestId === linkRequest,
  );
  useEffect(() => {
    if (!selectedLink) setLinkRequest(null);
  }, [selectedLink]);
  const selectedEmail = available.find(
    (outcome) => outcome.requestId === emailChoice?.issueRequestId,
  );
  useEffect(() => {
    if (!selectedEmail) setEmailChoice(null);
  }, [selectedEmail]);
  const format = (value: string) =>
    DateUtils.formatDateTime(value, preferences.formatLocale, session.timeZone);
  async function run(action: () => Promise<unknown>, signal = lifetime.signal) {
    if (operation.current || lifetime.signal.aborted)
      throw platformError("retry_later");
    operation.current = true;
    setBusy(true);
    setFailure(null);
    setSaved(false);
    try {
      await requestOrThrow(action, {
        context: "group-invitations",
        signal,
        showErrorToast: false,
      });
      if (lifetime.signal.aborted || signal.aborted)
        throw platformError("cancelled");
    } catch (error) {
      if (!lifetime.signal.aborted && !signal.aborted) setFailure(error);
      throw error;
    } finally {
      operation.current = false;
      if (!lifetime.signal.aborted) setBusy(false);
    }
  }
  async function save(signal: AbortSignal) {
    if (!choice || !canWrite || changed) throw platformError("retry_later");
    const captured = choice;
    await run(
      () =>
        captured.kind === "issue"
          ? owner.issue(captured.requestId)
          : owner.revoke({
              command: "instance-invitation.revoke",
              requestId: captured.requestId,
              invitationId: captured.row.id,
              expectedVersion: captured.row.version,
            }),
      signal,
    );
    setSaved(true);
  }
  function retry(requestId: string) {
    void run(() => owner.retry(requestId))
      .then(() => setSaved(true))
      .catch(() => {});
  }
  return (
    <section
      className="sharing-shell group-invitations"
      aria-label={t("groupInvitationsTitle")}
      aria-busy={waiting}
    >
      <p>{t("groupInvitationsHelp")}</p>
      <div className="sharing-actions">
        <IonButton
          disabled={!canWrite}
          onClick={() => {
            if (!canWrite || operation.current) return;
            setSaved(false);
            setFailure(null);
            setChoice({ kind: "issue", requestId: crypto.randomUUID() });
          }}
        >
          {t("groupInvitationCreate")}
        </IonButton>
        <IonButton
          fill="outline"
          disabled={
            waiting || state.status === "loading" || state.status === "closed"
          }
          onClick={() => {
            void run(() => owner.refresh()).catch(() => {});
          }}
        >
          {t("groupInvitationsRefresh")}
        </IonButton>
      </div>
      {owner.emailConfiguration &&
        state.status !== "denied" &&
        state.status !== "closed" && (
          <GroupEmailSettingsPanel
            owner={owner.emailConfiguration}
            connection={scope.connection}
            appOrigin={scope.appOrigin}
            busy={peerBusy}
            available={state.status === "ready"}
          />
        )}
      {state.status === "loading" && <p role="status">{t("loading")}</p>}
      {state.status === "denied" || state.status === "closed" ? (
        <p role="status">{t("groupInvitationsUnavailable")}</p>
      ) : null}
      {state.readError && (
        <p role="alert">
          {t(errorTranslationKey(state.readError), { ns: "errors" })}
        </p>
      )}
      {failure !== null && (
        <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
      )}
      {saved && <p role="status">{t("groupInvitationSaved")}</p>}
      {state.recoveryError && (
        <div role="alert">
          <p>{t("groupInvitationRecoveryError")}</p>
          <IonButton
            disabled={waiting}
            onClick={() => {
              void run(async () => {
                owner.recover();
                await owner.refresh();
              }).catch(() => {});
            }}
          >
            {t("groupInvitationCheckSaved")}
          </IonButton>
        </div>
      )}
      {state.pending.length > 0 && (
        <section aria-label={t("groupInvitationRecoveryTitle")}>
          <h2>{t("groupInvitationRecoveryTitle")}</h2>
          <p>{t("groupInvitationRecoveryHelp")}</p>
          {state.pending.map((entry, index) => (
            <article key={entry.requestId} className="sharing-invitation">
              <p>
                {t(
                  entry.command === "instance-invitation.issue"
                    ? "groupInvitationRecoverIssue"
                    : "groupInvitationRecoverRevoke",
                  { number: index + 1 },
                )}
              </p>
              {entry.error && (
                <p role="alert">
                  {t(errorTranslationKey(entry.error), { ns: "errors" })}
                </p>
              )}
              <IonButton
                disabled={
                  waiting || state.recoveryError || state.status !== "ready"
                }
                onClick={() => retry(entry.requestId)}
              >
                {t("groupInvitationRetryOriginal")}
              </IonButton>
            </article>
          ))}
        </section>
      )}
      {rows.length === 0 && state.status === "ready" && (
        <p>{t("groupInvitationsEmpty")}</p>
      )}
      <div className="sharing-invitations">
        {rows.map((row) => {
          const status = instanceInvitationLifecycle(row, now);
          const outcome = available.find(
            (outcome) => outcome.receipt?.invitationId === row.id,
          );
          return (
            <article
              className="sharing-invitation"
              key={row.id}
              aria-label={t("groupInvitationCreated", {
                date: format(row.createdAt),
              })}
            >
              <h2>
                {t("groupInvitationCreated", { date: format(row.createdAt) })}
              </h2>
              <p>{t(statuses[status])}</p>
              <p>
                {t("groupInvitationExpires", { date: format(row.expiresAt) })}
              </p>
              {status === "pending" && (
                <>
                  {outcome ? (
                    <>
                      <IonButton
                        disabled={waiting}
                        onClick={() => setLinkRequest(outcome.requestId)}
                      >
                        {t("groupInvitationViewLink")}
                      </IonButton>
                      {owner.email && (
                        <IonButton
                          fill="outline"
                          disabled={
                            waiting || (emailState?.recoveryError ?? false)
                          }
                          onClick={() => {
                            if (waiting || operation.current) return;
                            setFailure(null);
                            setEmailChoice({
                              issueRequestId: outcome.requestId,
                              requestId: crypto.randomUUID(),
                            });
                          }}
                        >
                          {t("groupInvitationSendEmail")}
                        </IonButton>
                      )}
                    </>
                  ) : (
                    <p>{t("groupInvitationLinkUnavailable")}</p>
                  )}
                  <IonButton
                    fill="outline"
                    disabled={
                      !canWrite ||
                      state.pending.some(
                        (entry) =>
                          entry.command === "instance-invitation.revoke" &&
                          entry.invitationId === row.id,
                      )
                    }
                    onClick={() => {
                      if (!canWrite || operation.current) return;
                      setSaved(false);
                      setFailure(null);
                      setChoice({
                        kind: "revoke",
                        requestId: crypto.randomUUID(),
                        row,
                      });
                    }}
                  >
                    {t("groupInvitationRevoke")}
                  </IonButton>
                </>
              )}
            </article>
          );
        })}
      </div>
      {state.invitations?.nextAfter && (
        <IonButton
          disabled={waiting || state.status !== "ready"}
          onClick={() => {
            void run(() => owner.loadMore()).catch(() => {});
          }}
        >
          {t("groupInvitationsLoadMore")}
        </IonButton>
      )}
      {emailState && owner.email && (
        <GroupInvitationEmailHistory
          state={emailState}
          busy={waiting}
          onRecover={() => {
            void run(async () => {
              owner.email?.recover();
            }).catch(() => {});
          }}
          onCheck={(requestId) => {
            void run(() =>
              owner.email!.checkOriginal(requestId, {
                signal: lifetime.signal,
              }),
            ).catch(() => {});
          }}
        />
      )}
      {emailChoice && selectedEmail && owner.email && (
        <GroupInvitationEmailDialog
          key={emailChoice.requestId}
          choice={emailChoice}
          busy={waiting}
          onClose={() => setEmailChoice(null)}
          onSend={(value, signal) =>
            run(() => owner.email!.send(value, { signal }), signal)
          }
        />
      )}
      {choice && (
        <StandardModalLayout
          className="sharing-modal"
          isOpen
          title={t(
            choice.kind === "issue"
              ? "groupInvitationCreate"
              : "groupInvitationRevoke",
          )}
          onClose={() => setChoice(null)}
          onSave={save}
          saveDisabled={!canWrite || changed}
          saveLabel={t(
            choice.kind === "issue"
              ? "groupInvitationCreate"
              : "groupInvitationRevoke",
          )}
          busy={busy}
        >
          <p>
            {t(
              choice.kind === "issue"
                ? "groupInvitationConfirmIssue"
                : "groupInvitationConfirmRevoke",
            )}
          </p>
          {choice.kind === "revoke" && (
            <p>
              {t("groupInvitationCreated", {
                date: format(choice.row.createdAt),
              })}
            </p>
          )}
          {changed && <p role="alert">{t("groupInvitationChanged")}</p>}
        </StandardModalLayout>
      )}
      {selectedLink && (
        <GroupInvitationLinkDialog
          key={selectedLink.requestId}
          delivery={delivery}
          requestId={selectedLink.requestId}
          onClose={() => setLinkRequest(null)}
        />
      )}
    </section>
  );
}
