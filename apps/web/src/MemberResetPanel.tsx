import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type HostedConnection,
  type InstanceMemberResetSession,
} from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";
import { MemberResetForm } from "./MemberResetForm.js";
import "./Sharing.scss";
import "./MemberReset.scss";

type Choice = { requestId: string; resetId?: string };
export function MemberResetPanel({
  owner,
  connection,
  onSignIn,
}: {
  owner: InstanceMemberResetSession;
  connection: HostedConnection;
  onSignIn(): Promise<void>;
}) {
  const { t } = useTranslation(),
    { request } = useApiRequest();
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const [choice, setChoice] = useState<Choice | null>(null),
    [failure, setFailure] = useState<unknown>(null),
    [signingIn, setSigningIn] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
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
  const closed = state.status === "closed",
    busy = state.busy || signingIn;
  return (
    <section className="sharing-shell member-reset">
      <h2>{t("memberResetTitle")}</h2>
      <p>{t("memberResetGroup", { name: connection.name })}</p>
      <p>{t("memberResetIntroduction")}</p>
      {(failure !== null || state.error !== null) && (
        <p role="alert">
          {t(errorTranslationKey(failure ?? state.error), { ns: "errors" })}
        </p>
      )}
      {closed ? (
        <p role="status">{t("memberResetRetired")}</p>
      ) : (
        <>
          <div className="sharing-actions">
            <IonButton
              disabled={busy || state.recoveryError}
              onClick={() => {
                try {
                  setChoice({ requestId: crypto.randomUUID() });
                  setFailure(null);
                } catch (error) {
                  setFailure(error);
                }
              }}
            >
              {t("memberResetUseCode")}
            </IonButton>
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
          </div>
          {state.recoveryError && (
            <p role="alert">{t("memberResetStorageError")}</p>
          )}
          <h3>{t("memberResetHistory")}</h3>
          {state.entries.length === 0 && <p>{t("memberResetNoHistory")}</p>}
          <ol className="member-reset-history">
            {state.entries.map((entry, index) => (
              <li className="sharing-notice" key={entry.requestId}>
                <h4>{t("memberResetAttempt", { number: index + 1 })}</h4>
                <p role="status">
                  {t(
                    entry.outcome?.state === "committed"
                      ? "memberResetCommitted"
                      : entry.outcome?.state === "refused"
                        ? "memberResetRefused"
                        : entry.outcome?.state === "attempting"
                          ? "memberResetAttempting"
                          : entry.outcome?.state === "absent"
                            ? "memberResetAbsent"
                            : "memberResetUnknown",
                  )}
                </p>
                {entry.error && (
                  <p role="alert">
                    {t(errorTranslationKey(entry.error), { ns: "errors" })}
                  </p>
                )}
                {entry.outcome && !entry.outcomeSaved && (
                  <p>{t("memberResetUnsaved")}</p>
                )}
                <div className="sharing-actions">
                  <IonButton
                    fill="outline"
                    disabled={busy}
                    onClick={() =>
                      setChoice({
                        requestId: entry.requestId,
                        resetId: entry.resetId,
                      })
                    }
                  >
                    {t("memberResetCheckOriginal")}
                  </IonButton>
                  {entry.outcome && !entry.outcomeSaved && (
                    <IonButton
                      disabled={busy}
                      onClick={() => {
                        const active = lifetime.current;
                        if (!active) return;
                        void request(
                          ({ signal }) =>
                            owner.repairOutcome(entry.requestId, { signal }),
                          {
                            context: "member-reset-storage",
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
                  {entry.outcome?.state === "committed" && (
                    <IonButton
                      disabled={busy}
                      onClick={() => {
                        const active = lifetime.current;
                        if (!active) return;
                        setSigningIn(true);
                        setFailure(null);
                        void onSignIn()
                          .catch((error: unknown) => {
                            if (!active.signal.aborted) setFailure(error);
                          })
                          .finally(() => {
                            if (!active.signal.aborted) setSigningIn(false);
                          });
                      }}
                    >
                      {t("memberResetSignInAgain")}
                    </IonButton>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {choice && (
            <MemberResetForm
              key={choice.requestId}
              owner={owner}
              projectReference={connection.projectReference}
              {...choice}
              onClose={() => setChoice(null)}
            />
          )}
        </>
      )}
    </section>
  );
}
