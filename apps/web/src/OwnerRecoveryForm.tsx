import { useEffect, useId, useRef, useState } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  instanceOwnerRecoveryCredentialSchema,
  platformError,
  type BrowserInstanceOwnerRecoveryView,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";

export function OwnerRecoveryForm({
  owner,
  projectReference,
  operation,
  onClose,
}: {
  owner: BrowserInstanceOwnerRecoveryView;
  projectReference: string;
  operation:
    | { kind: "lookup" }
    | { kind: "issue"; requestId: string; email: string }
    | { kind: "read"; instanceId: string; requestId: string; email: string };
  onClose(): void;
}) {
  const { t } = useTranslation(),
    { request } = useApiRequest(),
    id = useId();
  const [email, setEmail] = useState(""),
    [token, setToken] = useState(""),
    [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [invalid, setInvalid] = useState({ email: false, token: false }),
    [failure, setFailure] = useState<unknown>(null),
    [originalOnly, setOriginalOnly] = useState(false);
  const lifetime = useRef<AbortController | null>(null),
    running = useRef(false),
    error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const value = new AbortController();
    lifetime.current = value;
    return () => {
      value.abort();
      lifetime.current = null;
    };
  }, [owner]);
  useEffect(() => {
    if (failure !== null || originalOnly) error.current?.focus();
  }, [failure, originalOnly]);
  const title =
    operation.kind === "lookup"
      ? "ownerRecoveryFind"
      : operation.kind === "issue"
        ? "memberResetAdminCreate"
        : "memberResetAdminCheckGrant";
  return (
    <StandardModalLayout
      isOpen
      title={t(title)}
      onClose={onClose}
      className="sharing-modal member-reset-modal"
      onBeforeClose={async () => {
        setToken("");
        setEmail("");
        setVisible(false);
        lifetime.current?.abort();
      }}
    >
      <form
        className="member-reset-form"
        method="post"
        aria-labelledby={`${id}-heading`}
        onSubmit={(event) => {
          event.preventDefault();
          const active = lifetime.current;
          if (
            !active ||
            active.signal.aborted ||
            running.current ||
            originalOnly
          )
            return;
          setFailure(null);
          setInvalid({ email: false, token: false });
          const credential = instanceOwnerRecoveryCredentialSchema.safeParse({
            projectReference,
            managementToken: token,
          });
          if (!credential.success) {
            setInvalid((value) => ({ ...value, token: true }));
            setFailure(platformError("invalid_input"));
            return;
          }
          setToken("");
          setVisible(false);
          let requestId: string;
          try {
            requestId =
              operation.kind === "lookup"
                ? crypto.randomUUID()
                : operation.requestId;
          } catch {
            setFailure(platformError("retry_later"));
            return;
          }
          running.current = true;
          setBusy(true);
          void request(
            async ({ signal }) => {
              if (operation.kind === "lookup")
                return owner.ownerLookup.lookup(
                  {
                    ...credential.data,
                    command: "instance-owner-recovery.lookup",
                    requestId,
                    email,
                  },
                  { signal },
                );
              if (operation.kind === "read")
                return owner.checkOriginal(
                  operation.instanceId,
                  requestId,
                  credential.data,
                  { signal },
                );
              return owner.issue(requestId, credential.data, { signal });
            },
            {
              context: "owner-recovery",
              signal: active.signal,
              showErrorToast: false,
              onSuccess: onClose,
              onError: (failure) => {
                setFailure(failure);
                if (
                  operation.kind === "issue" &&
                  owner
                    .getSnapshot()
                    .entries.some((entry) => entry.requestId === requestId)
                )
                  setOriginalOnly(true);
              },
              onSettled: () => {
                running.current = false;
                if (!active.signal.aborted) setBusy(false);
              },
            },
          );
        }}
      >
        <h2 id={`${id}-heading`}>{t(title)}</h2>
        <p>{t("ownerRecoveryProject", { project: projectReference })}</p>
        {operation.kind === "lookup" ? (
          <>
            <label htmlFor={`${id}-email`}>{t("ownerRecoveryEmail")}</label>
            <input
              id={`${id}-email`}
              name="owner-email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={254}
              required
              disabled={busy}
              value={email}
              aria-invalid={invalid.email}
              aria-describedby={invalid.email ? `${id}-error` : undefined}
              onInvalid={(event) => {
                event.preventDefault();
                setInvalid((value) => ({ ...value, email: true }));
                setFailure(platformError("invalid_input"));
              }}
              onChange={(event) => {
                setEmail(event.currentTarget.value);
                setInvalid((value) => ({ ...value, email: false }));
                if (!invalid.token) setFailure(null);
              }}
            />
          </>
        ) : (
          <p>
            {t(
              operation.kind === "issue"
                ? "memberResetAdminConfirm"
                : "ownerRecoveryCheckHelp",
              { email: operation.email },
            )}
          </p>
        )}
        {operation.kind === "issue" && <p>{t("ownerRecoveryReplace")}</p>}
        <label htmlFor={`${id}-token`}>{t("ownerRecoveryToken")}</label>
        <p id={`${id}-help`}>{t("ownerRecoveryTokenHelp")}</p>
        <input
          id={`${id}-token`}
          name="management-token"
          type={visible ? "text" : "password"}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={8192}
          value={token}
          disabled={busy || originalOnly}
          aria-invalid={invalid.token}
          aria-describedby={`${id}-help${invalid.token ? ` ${id}-error` : ""}`}
          onInvalid={(event) => {
            event.preventDefault();
            setInvalid((value) => ({ ...value, token: true }));
            setFailure(platformError("invalid_input"));
          }}
          onChange={(event) => {
            setToken(event.currentTarget.value);
            setInvalid((value) => ({ ...value, token: false }));
            if (!invalid.email) setFailure(null);
          }}
        />
        <IonButton
          type="button"
          fill="clear"
          aria-pressed={visible}
          disabled={busy || originalOnly}
          onClick={() => setVisible((value) => !value)}
        >
          {t("ownerRecoveryShowToken")}
        </IonButton>
        {(failure !== null || originalOnly) && (
          <p role="alert" id={`${id}-error`} tabIndex={-1} ref={error}>
            {originalOnly
              ? t("ownerRecoveryOriginalOnly")
              : t(errorTranslationKey(failure), { ns: "errors" })}
          </p>
        )}
        <IonButton type="submit" disabled={busy || originalOnly}>
          {t(title)}
        </IonButton>
      </form>
    </StandardModalLayout>
  );
}
