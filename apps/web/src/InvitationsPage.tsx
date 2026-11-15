import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { IonButton, IonContent, IonPage } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseBatchResult,
  errorTranslationKey,
  platformError,
  type BudgetInvitationResponseCommand,
  type BudgetInvitationResponseBatchResult,
  type PendingBudgetInvitation,
  type PersonalSharingSession,
  type PlatformError,
} from "@essential-budget/platform";
import { AppHeader } from "./components/AppHeader.js";
import { PersonalSharingBoundary } from "./PersonalSharingBoundary.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { SharingRecovery } from "./SharingRecovery.js";
import { useApiRequest } from "./useApiRequest.js";
import "./Sharing.scss";

const roles = {
  view: "sharingRoleView",
  edit: "sharingRoleEdit",
  owner: "sharingRoleOwner",
} as const;
type Choice = {
  entries: readonly {
    offer: Readonly<PendingBudgetInvitation>;
    command: BudgetInvitationResponseCommand;
  }[];
  bulk: boolean;
};

export function InvitationsPanel({
  owner,
  invitationId,
  afterResponse,
  renderPanel,
}: {
  owner: PersonalSharingSession["invitations"];
  invitationId?: string;
  afterResponse?: () => Promise<void>;
  renderPanel?: (panel: ReactNode) => ReactNode;
}) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const rows = invitationId
    ? state.rows.filter((row) => row.id === invitationId)
    : state.rows;
  const pending = invitationId
    ? state.pending.filter(
        (entry) => entry.command.invitationId === invitationId,
      )
    : state.pending;
  const conflicts = invitationId
    ? state.conflicts.filter(
        (entry) => entry.command.invitationId === invitationId,
      )
    : state.conflicts;
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const mounted = useRef(true),
    operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [result, setResult] =
    useState<BudgetInvitationResponseBatchResult | null>(null);
  const [resultNames, setResultNames] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<PlatformError | null>(null);
  useEffect(() => {
    mounted.current = true;
    void owner.refresh().catch(() => {});
    return () => {
      mounted.current = false;
    };
  }, [owner]);
  const waiting =
    busy || state.pending.some((entry) => entry.status === "saving");
  const canWrite =
    state.status === "ready" &&
    !state.closed &&
    !waiting &&
    !state.refreshing &&
    !state.refreshRequired &&
    !state.recoveryError &&
    state.pending.length === 0;
  const changed =
    choice?.entries.some(
      ({ command }) =>
        !state.inbox?.invitations.some(
          (row) =>
            row.id === command.invitationId &&
            row.budgetId === command.budgetId &&
            row.version === command.expectedVersion &&
            row.role === command.expectedRole,
        ),
    ) ?? false;
  const describe = (command: BudgetInvitationResponseCommand) =>
    t(
      command.action === "accept"
        ? "sharingRecoverAccept"
        : command.blockInviter
          ? "sharingRecoverDeclineBlock"
          : "sharingRecoverDecline",
      { role: t(roles[command.expectedRole]) },
    );
  function choose(
    offers: readonly Readonly<PendingBudgetInvitation>[],
    action: "accept" | "decline",
    blockInviter: boolean,
    bulk: boolean,
  ) {
    if (!canWrite || operation.current || offers.length === 0) return;
    setFailure(null);
    setSaved(false);
    setChoice({
      bulk,
      entries: offers.map((offer) => ({
        offer,
        command: budgetInvitationResponseCommandSchema.parse({
          command: "budget-invitation.respond",
          requestId: crypto.randomUUID(),
          budgetId: offer.budgetId,
          invitationId: offer.id,
          expectedVersion: offer.version,
          expectedRole: offer.role,
          action,
          blockInviter,
        }),
      })),
    });
  }
  async function save(signal: AbortSignal) {
    if (!choice || !canWrite || changed || operation.current)
      throw platformError("retry_later");
    operation.current = true;
    setBusy(true);
    const captured = choice;
    try {
      if (captured.bulk) {
        await request(
          () =>
            owner.respondMany(captured.entries.map((entry) => entry.command)),
          {
            context: "invitation-responses",
            signal,
            showErrorToast: false,
            onSuccess: (value) => {
              if (owner.getSnapshot().closed) return;
              setResult(value);
              setResultNames(
                new Map(
                  captured.entries.map(({ offer, command }) => [
                    command.requestId,
                    offer.budgetName,
                  ]),
                ),
              );
            },
            onError: (error) => setFailure(error),
          },
        );
      } else {
        const entry = captured.entries[0];
        if (!entry) throw platformError("invalid_input");
        await request(() => owner.respond(entry.command), {
          context: "invitation-response",
          signal,
          showErrorToast: false,
          onSuccess: () => {
            if (!owner.getSnapshot().closed) setSaved(true);
          },
          onError: (error) => setFailure(error),
        });
      }
    } finally {
      void Promise.resolve()
        .then(() => afterResponse?.())
        .catch(() => {});
      operation.current = false;
      if (mounted.current && !owner.getSnapshot().closed) {
        setBusy(false);
      }
    }
  }
  async function retry(requestId: string) {
    if (operation.current || state.closed) return;
    operation.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await request(() => owner.retry(requestId), {
        context: "invitation-response-recovery",
        showErrorToast: false,
        onSuccess: (receipt) => {
          if (owner.getSnapshot().closed) return;
          setSaved(true);
          setResult(
            (previous) =>
              previous &&
              budgetInvitationResponseBatchResult(
                previous.items.map((entry) => entry.command),
                previous.items.map((entry) =>
                  entry.command.requestId === requestId
                    ? { status: "fulfilled", value: receipt }
                    : entry.status === "committed"
                      ? { status: "fulfilled", value: entry.receipt }
                      : { status: "rejected", reason: entry.error },
                ),
                receipt.actorId,
              ),
          );
        },
        onError: (error) => setFailure(error),
      });
    } finally {
      void Promise.resolve()
        .then(() => afterResponse?.())
        .catch(() => {});
      operation.current = false;
      if (mounted.current && !owner.getSnapshot().closed) setBusy(false);
    }
  }
  const panel = (
    <section className="sharing-shell" aria-label={t("invitationsTitle")}>
      <p>{t("invitationsHelp")}</p>
      <div className="sharing-actions">
        {!invitationId && (
          <>
            <IonButton
              disabled={!canWrite || rows.length === 0}
              onClick={() => choose(rows, "accept", false, true)}
            >
              {t("invitationsAcceptAll")}
            </IonButton>
            <IonButton
              fill="outline"
              color="medium"
              disabled={!canWrite || rows.length === 0}
              onClick={() => choose(rows, "decline", false, true)}
            >
              {t("invitationsDeclineAll")}
            </IonButton>
          </>
        )}
        <IonButton
          fill="clear"
          disabled={waiting || state.refreshing}
          onClick={() => {
            void request(() => owner.refresh(), {
              context: "invitations-refresh",
              showErrorToast: false,
            });
          }}
        >
          {t("sharingRefresh")}
        </IonButton>
      </div>
      {saved && <p role="status">{t("sharingResponseSaved")}</p>}
      {failure && (
        <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
      )}
      <SharingRecovery
        state={state}
        busy={waiting}
        refresh={() => {
          void request(() => owner.refresh(), {
            context: "invitations-refresh",
            showErrorToast: false,
          });
        }}
        recover={() => owner.recover()}
        retry={(id) => {
          void retry(id);
        }}
        dismiss={owner.dismissConflict}
        pending={pending.map((entry) => ({
          requestId: entry.command.requestId,
          status: entry.status,
          description: describe(entry.command),
          ...(entry.retryError ? { retryError: entry.retryError } : {}),
        }))}
        conflicts={conflicts.map((entry) => ({
          requestId: entry.command.requestId,
          description: describe(entry.command),
          error: entry.error,
        }))}
      />
      {result && (
        <section className="sharing-notice" aria-label={t("sharingResults")}>
          <h2>{t("sharingResults")}</h2>
          <p>
            {t("sharingResultCounts", {
              succeeded: result.succeeded,
              failed: result.failed,
              uncertain: result.uncertain,
            })}
          </p>
          <ol>
            {result.items.map((entry) => (
              <li key={entry.command.requestId}>
                <strong>
                  {t("sharingResultItem", {
                    name:
                      resultNames.get(entry.command.requestId) ??
                      t("sharingPreviousInvitation"),
                    status: t(
                      entry.status === "committed"
                        ? "sharingCommitted"
                        : entry.status === "uncertain"
                          ? "sharingUnknown"
                          : "sharingFailed",
                    ),
                  })}
                </strong>
                {entry.status !== "committed" && (
                  <p>{t(errorTranslationKey(entry.error), { ns: "errors" })}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {state.status === "ready" &&
        rows.length === 0 &&
        pending.length === 0 && (
          <p>
            {t(
              invitationId
                ? "notificationInvitationUnavailable"
                : "invitationsEmpty",
            )}
          </p>
        )}
      <div className="sharing-invitations">
        {rows.map((row) => (
          <article
            className="sharing-invitation"
            key={row.id}
            aria-label={row.budgetName}
          >
            <h2>{row.budgetName}</h2>
            <p>
              {t("sharingInvitedBy", {
                name: row.inviterEmail ?? t("sharingAccountUnavailable"),
              })}
            </p>
            <p>{t("sharingOfferedRole", { role: t(roles[row.role]) })}</p>
            <div className="sharing-actions">
              <IonButton
                color="success"
                disabled={!canWrite}
                onClick={() => choose([row], "accept", false, false)}
              >
                {t("invitationsAccept")}
              </IonButton>
              <IonButton
                fill="outline"
                color="medium"
                disabled={!canWrite}
                onClick={() => choose([row], "decline", false, false)}
              >
                {t("invitationsDecline")}
              </IonButton>
            </div>
            <IonButton
              fill="clear"
              color="medium"
              disabled={!canWrite}
              onClick={() => choose([row], "decline", true, false)}
            >
              {t("invitationsDeclineBlock")}
            </IonButton>
          </article>
        ))}
      </div>
    </section>
  );
  return (
    <>
      {renderPanel ? renderPanel(panel) : panel}
      <StandardModalLayout
        isOpen={choice !== null}
        onClose={() => setChoice(null)}
        title={t("sharingConfirmResponse")}
        onSave={save}
        saveDisabled={!canWrite || changed}
        busy={busy}
        saveLabel={t("sharingConfirm")}
        className="sharing-modal invitation-response-modal"
      >
        {choice?.bulk && <p>{t("sharingBulkConfirm")}</p>}
        {choice?.entries.map(({ offer, command }) => (
          <div key={command.requestId}>
            <h2>{offer.budgetName}</h2>
            <p>
              {t("sharingInvitedBy", {
                name: offer.inviterEmail ?? t("sharingAccountUnavailable"),
              })}
            </p>
            <p>{describe(command)}</p>
            {command.blockInviter && <p>{t("sharingBlockHelp")}</p>}
          </div>
        ))}
        {changed && <p role="alert">{t("sharingOfferChanged")}</p>}
      </StandardModalLayout>
    </>
  );
}

export function InvitationsPage() {
  const { t } = useTranslation();
  return (
    <IonPage>
      <AppHeader contextName={t("invitationsTitle")} />
      <IonContent role="main">
        <PersonalSharingBoundary>
          {(owner) => <InvitationsPanel owner={owner.invitations} />}
        </PersonalSharingBoundary>
      </IonContent>
    </IonPage>
  );
}
