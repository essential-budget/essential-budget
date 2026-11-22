import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserInstanceOwnerRecoveryView,
  type HostedConnection,
} from "@essential-budget/platform";
import { OwnerRecoveryForm } from "./OwnerRecoveryForm.js";
import { GroupMemberResetCodeDialog } from "./GroupMemberResetCodeDialog.js";
import { useApiRequest } from "./useApiRequest.js";
import { useNavigation } from "./useNavigation.js";
import "./Sharing.scss";
import "./MemberReset.scss";

type Choice =
  | { kind: "lookup" }
  | { kind: "issue"; requestId: string; email: string }
  | { kind: "read"; instanceId: string; requestId: string; email: string }
  | { kind: "code"; instanceId: string; requestId: string };
export function OwnerRecoveryPanel({
  owner,
  connection,
}: {
  owner: BrowserInstanceOwnerRecoveryView;
  connection: HostedConnection;
}) {
  const { t } = useTranslation(),
    { request } = useApiRequest(),
    { navigate } = useNavigation();
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot),
    lookup = useSyncExternalStore(
      owner.ownerLookup.subscribe,
      owner.ownerLookup.getSnapshot,
    );
  const [choice, setChoice] = useState<Choice | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const lifetime = useRef<AbortController | null>(null),
    error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const value = new AbortController();
    lifetime.current = value;
    setChoice(null);
    setFailure(null);
    try {
      owner.recover();
    } catch (error) {
      setFailure(error);
    }
    return () => {
      value.abort();
      lifetime.current = null;
      owner.close();
    };
  }, [owner]);
  useEffect(() => {
    if (failure !== null) error.current?.focus();
  }, [failure]);
  const busy = state.busy || lookup.status === "loading",
    closed = state.status === "closed",
    selected = lookup.status === "ready" ? lookup.result : null,
    instanceId = choice?.kind === "code" ? choice.instanceId : undefined;
  const codeOwner = useMemo(
    () => ({
      issuedMaterial: (requestId: string, now: string) =>
        owner.issuedMaterial(instanceId, requestId, now),
    }),
    [owner, instanceId],
  );
  const material =
    choice?.kind === "code"
      ? state.entries.find(
          (entry) =>
            entry.instanceId === choice.instanceId &&
            entry.requestId === choice.requestId &&
            entry.hasMaterial &&
            entry.receipt !== null,
        )
      : undefined;
  return (
    <section className="sharing-shell member-reset">
      <h2>{t("ownerRecoveryTitle")}</h2>
      <p>{t("memberResetGroup", { name: connection.name })}</p>
      <p>
        {t("ownerRecoveryProject", { project: connection.projectReference })}
      </p>
      <p>{t("ownerRecoveryIntroduction")}</p>
      {(failure !== null || state.error !== null || lookup.error !== null) && (
        <p role="alert" tabIndex={-1} ref={error}>
          {t(errorTranslationKey(failure ?? state.error ?? lookup.error), {
            ns: "errors",
          })}
        </p>
      )}
      {closed ? (
        <p role="status">{t("memberResetRetired")}</p>
      ) : (
        <>
          <IonButton
            disabled={busy}
            onClick={() => {
              setFailure(null);
              setChoice({ kind: "lookup" });
            }}
          >
            {t("ownerRecoveryFind")}
          </IonButton>
          {selected && (
            <div className="sharing-notice">
              <p role="status">
                {t(
                  selected.status === "found"
                    ? "ownerRecoverySelected"
                    : selected.status === "not-found"
                      ? "ownerRecoveryMissing"
                      : selected.status === "ambiguous"
                        ? "memberResetAdminAmbiguous"
                        : "ownerRecoveryIneligible",
                  { email: selected.email },
                )}
              </p>
              {selected.status === "found" && (
                <IonButton
                  disabled={busy || state.recoveryError}
                  onClick={() => {
                    try {
                      setChoice({
                        kind: "issue",
                        requestId: crypto.randomUUID(),
                        email: selected.email,
                      });
                      setFailure(null);
                    } catch (error) {
                      setFailure(error);
                    }
                  }}
                >
                  {t("memberResetAdminCreate")}
                </IonButton>
              )}
            </div>
          )}
          {state.recoveryError && (
            <p role="alert">{t("memberResetStorageError")}</p>
          )}
          <IonButton
            fill="outline"
            disabled={busy}
            onClick={() => {
              try {
                owner.recover();
                setFailure(null);
              } catch (error) {
                setFailure(error);
              }
            }}
          >
            {t("memberResetReloadHistory")}
          </IonButton>
          <IonButton
            fill="outline"
            disabled={busy}
            onClick={() => navigate("/reset-password")}
          >
            {t("memberResetUseCode")}
          </IonButton>
          <h3>{t("memberResetAdminHistory")}</h3>
          {state.entries.length === 0 && <p>{t("ownerRecoveryNoHistory")}</p>}
          <ol className="member-reset-history">
            {state.entries.map((entry) => (
              <li
                className="sharing-notice"
                key={`${entry.instanceId}:${entry.requestId}`}
              >
                <h4>{entry.target.email}</h4>
                <p>
                  {t(
                    entry.receipt
                      ? "ownerRecoveryIssued"
                      : entry.status === "not-recorded"
                        ? "memberResetAdminAbsent"
                        : "memberResetAdminUnknown",
                  )}
                </p>
                {entry.receipt && !entry.hasMaterial && (
                  <p>{t("memberResetAdminNoMaterial")}</p>
                )}
                {entry.receipt && !entry.receiptSaved && (
                  <p>{t("memberResetUnsaved")}</p>
                )}
                {entry.error && (
                  <p role="alert">
                    {t(errorTranslationKey(entry.error), { ns: "errors" })}
                  </p>
                )}
                <div className="sharing-actions">
                  {entry.receipt && entry.hasMaterial && (
                    <IonButton
                      disabled={busy}
                      onClick={() =>
                        setChoice({
                          kind: "code",
                          instanceId: entry.instanceId,
                          requestId: entry.requestId,
                        })
                      }
                    >
                      {t("memberResetAdminViewCode")}
                    </IonButton>
                  )}
                  <IonButton
                    fill="outline"
                    disabled={busy}
                    onClick={() =>
                      setChoice({
                        kind: "read",
                        instanceId: entry.instanceId,
                        requestId: entry.requestId,
                        email: entry.target.email,
                      })
                    }
                  >
                    {t("memberResetAdminCheckGrant")}
                  </IonButton>
                  {entry.receipt && !entry.receiptSaved && (
                    <IonButton
                      fill="outline"
                      disabled={busy}
                      onClick={() => {
                        const active = lifetime.current;
                        if (!active) return;
                        setFailure(null);
                        void request(
                          ({ signal }) =>
                            owner.repairReceipt(
                              entry.instanceId,
                              entry.requestId,
                              { signal },
                            ),
                          {
                            context: "owner-recovery-storage",
                            signal: active.signal,
                            checkOffline: false,
                            showErrorToast: false,
                            onError: setFailure,
                          },
                        );
                      }}
                    >
                      {t("memberResetRepairStorage")}
                    </IonButton>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {choice && choice.kind !== "code" && (
            <OwnerRecoveryForm
              key={
                choice.kind === "lookup"
                  ? "lookup"
                  : `${choice.kind}:${choice.requestId}`
              }
              owner={owner}
              projectReference={connection.projectReference}
              operation={choice}
              onClose={() => setChoice(null)}
            />
          )}
          {choice?.kind === "code" && material && (
            <GroupMemberResetCodeDialog
              key={`${choice.instanceId}:${choice.requestId}`}
              owner={codeOwner}
              projectReference={connection.projectReference}
              requestId={choice.requestId}
              help={t("ownerRecoveryCodeHelp")}
              onClose={() => setChoice(null)}
            />
          )}
        </>
      )}
    </section>
  );
}
