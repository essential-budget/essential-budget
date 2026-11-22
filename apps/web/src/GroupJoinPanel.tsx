import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton, IonCard, IonInput } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  hostedProjectOrigin,
  platformError,
  type BrowserGroupLinks,
  type BrowserSession,
  type HostedInvitationLink,
  type InstanceAdmissionSession,
} from "@essential-budget/platform";
import { useBrowserSnapshot } from "./BrowserSessionProvider.js";
import { useNavigation } from "./useNavigation.js";
import "./LoginPage.scss";

type JoinProps = {
  controller: BrowserSession;
  links: BrowserGroupLinks;
  invitation: Readonly<HostedInvitationLink>;
};

export function GroupJoinPanel({ controller, links, invitation }: JoinProps) {
  const state = useBrowserSnapshot(controller);
  const selectedConnection = "connection" in state ? state.connection : null;
  const flow = useSyncExternalStore(links.subscribe, links.getSnapshot);
  const { t } = useTranslation(),
    { navigate } = useNavigation();
  const authKey =
    state.status === "ready" || state.status === "required"
      ? `${state.identity.userId}:${state.identity.sessionId}`
      : state.status === "signed-out"
        ? "new"
        : null;
  const [scoped, setScoped] = useState<{
    key: string;
    revision: number;
    owner: InstanceAdmissionSession;
  } | null>(null);
  const revision = useRef(0);
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    setScoped(null);
    setFailure(null);
    if (authKey === null) return;
    try {
      const owner = controller.admission();
      owner.recover();
      revision.current += 1;
      setScoped({ key: authKey, revision: revision.current, owner });
    } catch (error) {
      setFailure(error);
    }
  }, [controller, authKey, selectedConnection]);
  useEffect(() => {
    if (
      selectedConnection === null ||
      selectedConnection.id !== invitation.connection.id ||
      selectedConnection.projectReference !==
        invitation.connection.projectReference
    )
      links.clear();
  }, [selectedConnection, links, invitation]);
  useEffect(() => {
    if (
      flow.invitation === invitation &&
      flow.accepted &&
      state.status === "ready" &&
      state.context.connectionId === invitation.connection.id &&
      state.context.instanceId === flow.accepted.instanceId &&
      state.context.userId === flow.accepted.actorId &&
      !controller.admissionRecoveryError()
    ) {
      links.clear();
      navigate("/");
    }
  }, [flow, invitation, state, links, navigate, controller]);
  const accepted = flow.invitation === invitation ? flow.accepted : null;
  const authenticated = "identity" in state;
  const wrongAccount =
    accepted && authenticated && state.identity.userId !== accepted.actorId;
  return (
    <section className="group-join login-page">
      <h2>{t("joinGroup", { name: invitation.connection.name })}</h2>
      <p className="group-origin">
        {hostedProjectOrigin(invitation.connection.projectReference)}
      </p>
      {authenticated && state.identity.email && <p>{state.identity.email}</p>}
      {failure !== null && (
        <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
      )}
      {(state.status === "error" || state.status === "auth-error") && (
        <div role="alert">
          <p>{t(errorTranslationKey(state.error), { ns: "errors" })}</p>
          <IonButton
            onClick={() => {
              void controller.retry().catch(setFailure);
            }}
          >
            {t("retry")}
          </IonButton>
        </div>
      )}
      {wrongAccount ? (
        <div>
          <p role="alert">{t("groupJoinWrongAccount")}</p>
          <IonButton
            onClick={() => {
              void controller.signOut().catch(setFailure);
            }}
          >
            {t("signOut")}
          </IonButton>
        </div>
      ) : accepted && authenticated ? (
        <div>
          <p role="status">
            {t(
              state.status === "ready"
                ? "groupJoinAccessConfirmed"
                : state.status === "required"
                  ? "groupMembershipRequired"
                  : "groupJoinCheckingMembership",
            )}
          </p>
          {(state.status === "required" ||
            (state.status === "ready" &&
              controller.admissionRecoveryError())) && (
            <IonButton
              onClick={() => {
                try {
                  controller.reconnectAfterAdmission(accepted.requestId);
                } catch (error) {
                  setFailure(error);
                }
              }}
            >
              {t("retry")}
            </IonButton>
          )}
          {state.status === "ready" && controller.admissionRecoveryError() && (
            <IonButton
              onClick={() => {
                links.clear();
                navigate("/");
              }}
            >
              {t("openGroup")}
            </IonButton>
          )}
        </div>
      ) : scoped?.key === authKey ? (
        <JoinForm
          key={`${scoped.key}:${scoped.revision}`}
          controller={controller}
          links={links}
          invitation={invitation}
          owner={scoped.owner}
          authenticated={authenticated}
          accepted={accepted !== null}
        />
      ) : (
        !failure &&
        state.status !== "error" &&
        state.status !== "auth-error" && <p role="status">{t("loading")}</p>
      )}
      {controller.admissionRecoveryError() && (
        <p role="alert">{t("groupJoinRecoveryFailed")}</p>
      )}
      <IonButton fill="clear" onClick={() => links.clear()}>
        {t("cancel")}
      </IonButton>
    </section>
  );
}

function JoinForm({
  controller,
  links,
  invitation,
  owner,
  authenticated,
  accepted,
}: JoinProps & {
  owner: InstanceAdmissionSession;
  authenticated: boolean;
  accepted: boolean;
}) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const { t } = useTranslation();
  const pending = state.pending.filter(
    (entry) => entry.invitationId === invitation.invitationId,
  );
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    pending.length === 1 ? pending[0]!.requestId : null,
  );
  const recovery = pending.find((entry) => entry.requestId === selectedId);
  const recoveryEmail =
    recovery && "email" in recovery ? recovery.email : undefined;
  const [mode, setMode] = useState<"create" | "sign-in">("create");
  const signingIn = !authenticated && (accepted || mode === "sign-in");
  const [email, setEmail] = useState(() => recoveryEmail ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const operation = useRef<AbortController | null>(null),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operation.current?.abort();
      operation.current = null;
    };
  }, []);
  const blocked = busy || state.busy || state.status === "closed";
  const recoveryBlocked =
    state.recoveryError && !signingIn && !recovery?.receipt;
  const needsPassword =
    !authenticated && (signingIn || recovery?.receipt == null);
  const formEmail = signingIn && !accepted ? email : (recoveryEmail ?? email);
  async function submit() {
    if (operation.current || blocked || recoveryBlocked) return;
    const attempt = new AbortController();
    operation.current = attempt;
    const submittedPassword = password,
      submittedEmail = formEmail;
    setPassword("");
    setBusy(true);
    setError(null);
    const active = () => {
      if (
        attempt.signal.aborted ||
        links.getSnapshot().invitation !== invitation
      )
        throw platformError("cancelled");
    };
    try {
      active();
      if (signingIn) {
        await controller.signIn({
          email: submittedEmail,
          password: submittedPassword,
        });
        return;
      }
      if (pending.length > 0 && !recovery) throw platformError("retry_later");
      const receipt = recovery
        ? await owner.retry(
            recovery.requestId,
            {
              token: invitation.token,
              ...(recovery.kind === "create-account"
                ? { password: submittedPassword }
                : {}),
            },
            { signal: attempt.signal },
          )
        : await owner.join(
            {
              command: "instance-invitation.join",
              requestId: crypto.randomUUID(),
              invitationId: invitation.invitationId,
              token: invitation.token,
              ...(authenticated
                ? { kind: "existing-account" }
                : {
                    kind: "create-account",
                    email: submittedEmail,
                    password: submittedPassword,
                  }),
            },
            { signal: attempt.signal },
          );
      active();
      if (
        !owner
          .getSnapshot()
          .pending.find((entry) => entry.requestId === receipt.requestId)
          ?.receiptSaved
      )
        throw platformError("retry_later");
      if (authenticated) {
        // Reconnect starts the new read before acceptance can trigger ready-screen navigation.
        controller.reconnectAfterAdmission(receipt.requestId);
        links.accept(invitation, receipt);
      } else {
        links.accept(invitation, receipt);
        active();
        if (submittedPassword)
          await controller.signIn({
            email: submittedEmail,
            password: submittedPassword,
          });
      }
    } catch (failure) {
      if (mounted.current && links.getSnapshot().invitation === invitation)
        setError(failure);
    } finally {
      if (operation.current === attempt) operation.current = null;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <IonCard className="login-page__card group-join-card">
      {!authenticated && !accepted && (
        <div className="group-join-choices">
          <IonButton
            fill={mode === "create" ? "solid" : "outline"}
            disabled={blocked}
            onClick={() => {
              setPassword("");
              setMode("create");
            }}
          >
            {t("groupJoinCreateAccount")}
          </IonButton>
          <IonButton
            fill={mode === "sign-in" ? "solid" : "outline"}
            disabled={blocked}
            onClick={() => {
              setPassword("");
              setMode("sign-in");
            }}
          >
            {t("groupJoinExistingAccount")}
          </IonButton>
        </div>
      )}
      {accepted && !authenticated && (
        <p role="status">{t("groupJoinSignInToFinish")}</p>
      )}
      {state.recoveryError && (
        <div role="alert">
          <p>{t("groupJoinRecoveryFailed")}</p>
          <IonButton
            disabled={busy}
            onClick={() => {
              try {
                owner.recover();
              } catch (failure) {
                setError(failure);
              }
            }}
          >
            {t("retry")}
          </IonButton>
        </div>
      )}
      {!signingIn && pending.length > 0 && (
        <div>
          <p>{t("groupJoinRecoverOriginal")}</p>
          {pending.map((entry, index) => (
            <div key={entry.requestId}>
              <IonButton
                fill={selectedId === entry.requestId ? "solid" : "outline"}
                disabled={blocked}
                onClick={() => {
                  setSelectedId(entry.requestId);
                  setEmail("email" in entry ? entry.email : "");
                  setPassword("");
                  setError(null);
                }}
              >
                {t("groupJoinAttempt", { number: index + 1 })}
              </IonButton>
              {"email" in entry && <span>{entry.email}</span>}
              {entry.receipt && !entry.receiptSaved && (
                <p role="alert">{t("groupJoinSaveReceipt")}</p>
              )}
            </div>
          ))}
        </div>
      )}
      <form
        className="login-page__form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {authenticated ? (
          <p>{t("groupJoinCurrentAccount")}</p>
        ) : (
          <>
            <IonInput
              fill="outline"
              label={t("email")}
              labelPlacement="stacked"
              type="email"
              autocomplete="username"
              value={formEmail}
              onIonInput={(event) => setEmail(event.detail.value ?? "")}
              required
              maxlength={254}
              disabled={
                blocked || (Boolean(recoveryEmail) && (!signingIn || accepted))
              }
            />
            {needsPassword && (
              <IonInput
                fill="outline"
                label={t("password")}
                labelPlacement="stacked"
                type="password"
                autocomplete={signingIn ? "current-password" : "new-password"}
                value={password}
                onIonInput={(event) => setPassword(event.detail.value ?? "")}
                required
                maxlength={1024}
                disabled={blocked}
              />
            )}
          </>
        )}
        {error !== null && (
          <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
        )}
        <IonButton
          type="submit"
          disabled={
            blocked ||
            recoveryBlocked ||
            (!signingIn && pending.length > 0 && !recovery) ||
            (needsPassword && (!password || !formEmail.trim()))
          }
        >
          {t(
            busy
              ? "groupJoinWorking"
              : signingIn
                ? "signIn"
                : recovery
                  ? "groupJoinRecover"
                  : "groupJoinAccept",
          )}
        </IonButton>
      </form>
    </IonCard>
  );
}
