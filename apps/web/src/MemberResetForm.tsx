import { useEffect, useId, useRef, useState } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  parseInstanceMemberResetCode,
  platformError,
  type InstanceMemberResetSession,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";

export function MemberResetForm({
  owner,
  projectReference,
  requestId,
  resetId,
  onClose,
}: {
  owner: InstanceMemberResetSession;
  projectReference: string;
  requestId: string;
  resetId?: string;
  onClose(): void;
}) {
  const { t } = useTranslation(),
    { request } = useApiRequest(),
    id = useId();
  const [code, setCode] = useState(""),
    [password, setPassword] = useState(""),
    [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [invalid, setInvalid] = useState({ code: false, password: false }),
    [failure, setFailure] = useState<unknown>(null),
    [originalOnly, setOriginalOnly] = useState(false);
  const lifetime = useRef<AbortController | null>(null),
    error = useRef<HTMLParagraphElement>(null),
    running = useRef(false);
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
  return (
    <StandardModalLayout
      isOpen
      title={t(resetId ? "memberResetCheckOriginal" : "memberResetSetPassword")}
      onClose={onClose}
      onBeforeClose={async () => {
        setCode("");
        setPassword("");
        setVisible(false);
        lifetime.current?.abort();
      }}
      className="sharing-modal member-reset-modal"
    >
      <form
        className="member-reset-form"
        method="post"
        aria-labelledby={`${id}-heading`}
        onSubmit={(event) => {
          event.preventDefault();
          const active = lifetime.current;
          if (!active || active.signal.aborted || running.current) return;
          setFailure(null);
          setInvalid({ code: false, password: false });
          setOriginalOnly(false);
          let parsed: ReturnType<typeof parseInstanceMemberResetCode>;
          try {
            parsed = parseInstanceMemberResetCode(code, projectReference);
            if (resetId && parsed.resetId !== resetId)
              throw platformError("invalid_input");
          } catch {
            setInvalid((value) => ({ ...value, code: true }));
            setFailure(platformError("invalid_input"));
            return;
          }
          const submitted = password;
          setCode("");
          setPassword("");
          setVisible(false);
          if (
            !resetId &&
            owner
              .getSnapshot()
              .entries.some((entry) => entry.resetId === parsed.resetId)
          ) {
            setOriginalOnly(true);
            return;
          }
          running.current = true;
          setBusy(true);
          void request(
            ({ signal }) =>
              resetId
                ? owner.checkOriginal(requestId, parsed.token, { signal })
                : owner.redeem(
                    {
                      command: "instance-member-reset.redeem",
                      requestId,
                      resetId: parsed.resetId,
                      token: parsed.token,
                      password: submitted,
                    },
                    { signal },
                  ),
            {
              context: "member-reset",
              signal: active.signal,
              showErrorToast: false,
              onSuccess: onClose,
              onError: (error) => setFailure(error),
              onSettled: () => {
                running.current = false;
                if (!active.signal.aborted) setBusy(false);
              },
            },
          );
        }}
      >
        <h2 id={`${id}-heading`}>
          {t(
            resetId
              ? "memberResetOriginalFormTitle"
              : "memberResetNewFormTitle",
          )}
        </h2>
        <label htmlFor={`${id}-code`}>{t("memberResetCode")}</label>
        <p id={`${id}-help`}>
          {t(resetId ? "memberResetOriginalCodeHelp" : "memberResetCodeHelp")}
        </p>
        <input
          id={`${id}-code`}
          name="reset-code"
          type="text"
          value={code}
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={256}
          required
          disabled={busy || originalOnly}
          aria-invalid={invalid.code}
          aria-describedby={`${id}-help${invalid.code ? ` ${id}-error` : ""}`}
          onInvalid={(event) => {
            event.preventDefault();
            setInvalid((value) => ({ ...value, code: true }));
            setFailure(platformError("invalid_input"));
          }}
          onChange={(event) => {
            setCode(event.currentTarget.value);
            if (!invalid.password) setFailure(null);
            setInvalid((value) => ({ ...value, code: false }));
          }}
        />
        {!resetId && (
          <>
            <label htmlFor={`${id}-password`}>
              {t("memberResetNewPassword")}
            </label>
            <p id={`${id}-password-help`}>{t("memberResetPasswordHelp")}</p>
            <input
              id={`${id}-password`}
              name="new-password"
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              maxLength={1024}
              required
              disabled={busy || originalOnly}
              value={password}
              aria-invalid={invalid.password}
              aria-describedby={`${id}-password-help${invalid.password ? ` ${id}-error` : ""}`}
              onInvalid={(event) => {
                event.preventDefault();
                setInvalid((value) => ({ ...value, password: true }));
                setFailure(platformError("invalid_input"));
              }}
              onChange={(event) => {
                setPassword(event.currentTarget.value);
                if (!invalid.code) setFailure(null);
                setInvalid((value) => ({ ...value, password: false }));
              }}
            />
            <IonButton
              type="button"
              fill="clear"
              aria-pressed={visible}
              disabled={busy || originalOnly}
              onClick={() => setVisible((value) => !value)}
            >
              {t("memberResetShowPassword")}
            </IonButton>
          </>
        )}
        {(failure !== null || originalOnly) && (
          <p role="alert" id={`${id}-error`} tabIndex={-1} ref={error}>
            {originalOnly
              ? t("memberResetUseOriginal")
              : t(errorTranslationKey(failure), { ns: "errors" })}
          </p>
        )}
        {failure !== null &&
          owner
            .getSnapshot()
            .entries.some((entry) => entry.requestId === requestId) && (
            <p>{t("memberResetUseOriginal")}</p>
          )}
        <IonButton
          type="submit"
          disabled={
            busy ||
            originalOnly ||
            (!resetId &&
              owner
                .getSnapshot()
                .entries.some((entry) => entry.requestId === requestId))
          }
        >
          {t(resetId ? "memberResetCheckOriginal" : "memberResetSetPassword")}
        </IonButton>
      </form>
    </StandardModalLayout>
  );
}
