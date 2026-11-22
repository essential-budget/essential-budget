import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  platformError,
  type BrowserInstanceMemberReset,
  type HostedConnection,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { GroupMemberResetCodeDialog } from "./GroupMemberResetCodeDialog.js";
import "./Sharing.scss";
import "./MemberReset.scss";

type Choice = { kind: "issue" | "code"; requestId: string };
export function GroupMemberResetPanel({
  owner,
  connection,
}: {
  owner: BrowserInstanceMemberReset;
  connection: HostedConnection;
}) {
  const { t } = useTranslation(),
    { request, requestOrThrow } = useApiRequest(),
    id = useId();
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot),
    lookup = useSyncExternalStore(
      owner.memberLookup.subscribe,
      owner.memberLookup.getSnapshot,
    );
  const [email, setEmail] = useState(""),
    [matched, setMatched] = useState(false),
    [invalid, setInvalid] = useState(false),
    [choice, setChoice] = useState<Choice | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const lifetime = useRef<AbortController | null>(null),
    error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const value = new AbortController();
    lifetime.current = value;
    setChoice(null);
    setEmail("");
    setMatched(false);
    setInvalid(false);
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
    selected = matched && lookup.status === "ready" ? lookup.result : null;
  const eligible =
    selected?.status === "found" &&
    selected.target.active &&
    selected.target.role === "member" &&
    selected.target.userId !== selected.actorId;
  const material =
    choice?.kind === "code"
      ? state.entries.find(
          (entry) =>
            entry.requestId === choice.requestId &&
            entry.hasMaterial &&
            entry.receipt !== null,
        )
      : undefined;
  return (
    <section className="sharing-shell member-reset">
      <h2>{t("memberResetAdminTitle")}</h2>
      <p>{t("memberResetGroup", { name: connection.name })}</p>
      <p>{t("memberResetAdminIntroduction")}</p>
      {(failure !== null || state.error !== null || lookup.error !== null) && (
        <p role="alert" id={`${id}-error`} tabIndex={-1} ref={error}>
          {t(errorTranslationKey(failure ?? state.error ?? lookup.error), {
            ns: "errors",
          })}
        </p>
      )}
      {closed ? (
        <p role="status">{t("memberResetRetired")}</p>
      ) : (
        <>
          <form
            className="member-reset-form"
            method="post"
            aria-labelledby={`${id}-heading`}
            onSubmit={(event) => {
              event.preventDefault();
              const active = lifetime.current;
              if (!active || busy) return;
              setChoice(null);
              setMatched(false);
              setInvalid(false);
              setFailure(null);
              void request(() => owner.memberLookup.lookup({ email }), {
                context: "member-reset-lookup",
                signal: active.signal,
                showErrorToast: false,
                onSuccess: () => setMatched(true),
                onError: setFailure,
              });
            }}
          >
            <h3 id={`${id}-heading`}>{t("memberResetAdminFindMember")}</h3>
            <label htmlFor={`${id}-email`}>{t("email")}</label>
            <input
              id={`${id}-email`}
              name="member-email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              disabled={busy}
              value={email}
              spellCheck={false}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${id}-error` : undefined}
              onInvalid={(event) => {
                event.preventDefault();
                setInvalid(true);
                setFailure(platformError("invalid_input"));
              }}
              onChange={(event) => {
                setEmail(event.currentTarget.value);
                setMatched(false);
                setChoice(null);
                setInvalid(false);
                setFailure(null);
              }}
            />
            <IonButton type="submit" disabled={busy}>
              {t("memberResetAdminFindMember")}
            </IonButton>
          </form>
          {selected && (
            <div className="sharing-notice">
              <p role="status">
                {t(
                  selected.status === "not-found"
                    ? "memberResetAdminMissing"
                    : selected.status === "ambiguous"
                      ? "memberResetAdminAmbiguous"
                      : eligible
                        ? "memberResetAdminSelected"
                        : "memberResetAdminIneligible",
                  { email: selected.email },
                )}
              </p>
              {eligible && (
                <IonButton
                  disabled={busy || state.recoveryError}
                  onClick={() => {
                    try {
                      setChoice({
                        kind: "issue",
                        requestId: crypto.randomUUID(),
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
          <h3>{t("memberResetAdminHistory")}</h3>
          {state.entries.length === 0 && (
            <p>{t("memberResetAdminNoHistory")}</p>
          )}
          <ol className="member-reset-history">
            {state.entries.map((entry) => (
              <li className="sharing-notice" key={entry.requestId}>
                <h4>{entry.target.email}</h4>
                <p>
                  {t(
                    entry.receipt
                      ? "memberResetAdminIssued"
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
                        setChoice({ kind: "code", requestId: entry.requestId })
                      }
                    >
                      {t("memberResetAdminViewCode")}
                    </IonButton>
                  )}
                  <IonButton
                    fill="outline"
                    disabled={busy}
                    onClick={() => {
                      const active = lifetime.current;
                      if (!active) return;
                      void request(
                        ({ signal }) =>
                          owner.checkOriginal(entry.requestId, { signal }),
                        {
                          context: "member-reset-grant-read",
                          signal: active.signal,
                          checkOffline: !(entry.receipt && !entry.receiptSaved),
                          showErrorToast: false,
                          onError: setFailure,
                        },
                      );
                    }}
                  >
                    {t(
                      entry.receipt && !entry.receiptSaved
                        ? "memberResetRepairStorage"
                        : "memberResetAdminCheckGrant",
                    )}
                  </IonButton>
                </div>
              </li>
            ))}
          </ol>
          {choice?.kind === "issue" && eligible && (
            <StandardModalLayout
              isOpen
              title={t("memberResetAdminCreate")}
              className="sharing-modal"
              onClose={() => setChoice(null)}
              saveLabel={t("memberResetAdminCreate")}
              onSave={async (signal) => {
                await requestOrThrow(
                  ({ signal: requestSignal }) =>
                    owner.issue(choice.requestId, { signal: requestSignal }),
                  {
                    context: "member-reset-grant",
                    signal,
                    showErrorToast: false,
                  },
                );
              }}
            >
              <p>{t("memberResetAdminConfirm", { email: selected.email })}</p>
              <p>{t("memberResetAdminReplaceWarning")}</p>
            </StandardModalLayout>
          )}
          {material && choice && (
            <GroupMemberResetCodeDialog
              key={choice.requestId}
              owner={owner}
              projectReference={connection.projectReference}
              requestId={choice.requestId}
              onClose={() => setChoice(null)}
            />
          )}
        </>
      )}
    </section>
  );
}
