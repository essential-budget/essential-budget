import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonItem,
  IonLabel,
  IonList,
} from "@ionic/react";
import { banOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  invitationBlockCommandSchema,
  platformError,
  type InvitationBlock,
  type InvitationBlockCommand,
  type PersonalSharingSession,
  type PlatformError,
} from "@essential-budget/platform";
import { Icon } from "./components/Icon.js";
import { PersonalSharingBoundary } from "./PersonalSharingBoundary.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { SharingRecovery } from "./SharingRecovery.js";
import { useApiRequest } from "./useApiRequest.js";
import "./Sharing.scss";

export function InvitationBlockList({
  owner,
}: {
  owner: PersonalSharingSession["blocks"];
}) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const { t } = useTranslation();
  const { request } = useApiRequest();
  const mounted = useRef(true),
    operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{
    row: Readonly<InvitationBlock>;
    command: InvitationBlockCommand;
  } | null>(null);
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
    draft !== null &&
    !state.listing?.blocks.some(
      (row) =>
        row.id === draft.row.id &&
        row.version === draft.row.version &&
        row.blockedUserId === draft.row.blockedUserId,
    );
  const describe = (command: InvitationBlockCommand) =>
    t(
      command.command === "invitation-block.remove"
        ? "sharingRecoverUnblock"
        : "sharingRecoverBlock",
    );
  async function perform(requestId?: string, signal?: AbortSignal) {
    if (
      operation.current ||
      state.closed ||
      (!requestId && (!draft || !canWrite || changed))
    )
      throw platformError("retry_later");
    operation.current = true;
    setBusy(true);
    setFailure(null);
    const command = draft?.command;
    try {
      await request(
        () => (requestId ? owner.retry(requestId) : owner.mutate(command)),
        {
          context: "invitation-block",
          ...(signal ? { signal } : {}),
          showErrorToast: false,
          onSuccess: () => {
            if (!owner.getSnapshot().closed) setSaved(true);
          },
          onError: (error) => setFailure(error),
        },
      );
    } finally {
      operation.current = false;
      if (mounted.current && !owner.getSnapshot().closed) {
        setBusy(false);
      }
    }
  }
  return (
    <>
      {saved && <p role="status">{t("sharingBlockSaved")}</p>}
      {failure && (
        <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
      )}
      <SharingRecovery
        state={state}
        busy={waiting}
        refresh={() => {
          void request(() => owner.refresh(), {
            context: "invitation-blocks-refresh",
            showErrorToast: false,
          });
        }}
        recover={() => owner.recover()}
        retry={(id) => {
          void perform(id).catch(() => {});
        }}
        dismiss={owner.dismissConflict}
        pending={state.pending.map((entry) => ({
          requestId: entry.command.requestId,
          status: entry.status,
          description: describe(entry.command),
          ...(entry.retryError ? { retryError: entry.retryError } : {}),
        }))}
        conflicts={state.conflicts.map((entry) => ({
          requestId: entry.command.requestId,
          description: describe(entry.command),
          error: entry.error,
        }))}
      />
      {state.status === "ready" &&
        state.rows.length === 0 &&
        state.pending.length === 0 && <p>{t("sharingBlocksEmpty")}</p>}
      <IonList lines="full" className="blocked-users-list">
        {state.rows.map((row) => (
          <IonItem key={row.id}>
            <IonLabel className="blocked-user-info">
              <h2>{row.blockedEmail ?? t("sharingAccountUnavailable")}</h2>
            </IonLabel>
            <IonButton
              slot="end"
              fill="outline"
              color="danger"
              size="small"
              disabled={!canWrite}
              onClick={() => {
                if (!canWrite || operation.current) return;
                setSaved(false);
                setFailure(null);
                setDraft({
                  row,
                  command: invitationBlockCommandSchema.parse({
                    command: "invitation-block.remove",
                    requestId: crypto.randomUUID(),
                    blockId: row.id,
                    blockedUserId: row.blockedUserId,
                    expectedVersion: row.version,
                  }),
                });
              }}
            >
              {t("sharingUnblock")}
            </IonButton>
          </IonItem>
        ))}
      </IonList>
      <StandardModalLayout
        isOpen={draft !== null}
        onClose={() => setDraft(null)}
        title={t("sharingUnblock")}
        onSave={(signal) => perform(undefined, signal)}
        saveLabel={t("sharingUnblock")}
        saveDisabled={!canWrite || changed}
        busy={busy}
        className="sharing-modal invitation-unblock-modal"
      >
        <p>
          {t("sharingUnblockConfirm", {
            name: draft?.row.blockedEmail ?? t("sharingAccountUnavailable"),
          })}
        </p>
        {changed && <p role="alert">{t("sharingBlockChanged")}</p>}
      </StandardModalLayout>
    </>
  );
}

export function InvitationBlockSettings() {
  const { t } = useTranslation();
  return (
    <IonCard id="privacy">
      <IonCardHeader>
        <IonCardTitle>
          <div className="section-header">
            <Icon ionIcon={banOutline} />
            <span>{t("privacyBlocking", { ns: "settings" })}</span>
          </div>
        </IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <p className="section-description">{t("sharingBlockHelp")}</p>
        <PersonalSharingBoundary>
          {(owner) => <InvitationBlockList owner={owner.blocks} />}
        </PersonalSharingBoundary>
      </IonCardContent>
    </IonCard>
  );
}
