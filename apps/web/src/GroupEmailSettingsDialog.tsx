import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  instanceEmailConfigurationRequestSchema,
  platformError,
} from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import {
  GroupEmailSettingsFields,
  type EmailSettingsDraft,
} from "./GroupEmailSettingsFields.js";
import { GroupEmailSettingsHistory } from "./GroupEmailSettingsHistory.js";
import type { EmailSettingsProps } from "./GroupEmailSettingsFields.js";

const blank: EmailSettingsDraft = {
  provider: "resend",
  sender: "",
  groupName: "",
  appOrigin: "",
  apiKey: "",
  host: "",
  port: "465",
  security: "tls",
  username: "",
  password: "",
};
type Choice = {
  kind: "configure" | "disable";
  requestId: string;
  version: number;
  timeoutMs: number;
};

export function GroupEmailSettingsDialog({
  owner,
  connection,
  appOrigin,
  busy,
  onClose,
}: EmailSettingsProps & { onClose(): void }) {
  const { t } = useTranslation();
  const { requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [draft, setDraft] = useState<EmailSettingsDraft>(blank);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const live = useRef(false),
    operation = useRef(false),
    frame = useRef<number | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    live.current = true;
    owner.recover();
    void owner.refresh().catch(() => {});
    return () => {
      live.current = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      owner.close();
    };
  }, [owner]);
  const waiting = busy || state.busy || working;
  const current = state.configuration;
  const canEdit =
    !waiting && !state.refreshing && !state.recoveryError && current !== null;
  const changed =
    choice !== null &&
    !waiting &&
    !state.refreshing &&
    current?.version !== choice.version;
  const request =
    choice &&
    instanceEmailConfigurationRequestSchema.safeParse(
      choice.kind === "disable"
        ? {
            command: "instance-email.disable",
            requestId: choice.requestId,
            expectedVersion: choice.version,
          }
        : {
            command: "instance-email.configure",
            requestId: choice.requestId,
            expectedVersion: choice.version,
            configuration: {
              connectionId: connection.id,
              groupName: draft.groupName,
              appOrigin: draft.appOrigin,
              provider:
                draft.provider === "resend"
                  ? {
                      provider: "resend",
                      sender: draft.sender,
                      apiKey: draft.apiKey,
                      timeoutMs: choice.timeoutMs,
                    }
                  : {
                      provider: "smtp",
                      sender: draft.sender,
                      host: draft.host,
                      port: Number(draft.port),
                      security: draft.security,
                      username: draft.username,
                      password: draft.password,
                      timeoutMs: choice.timeoutMs,
                    },
            },
          },
    );
  const invalid = new Set(
    request && !request.success
      ? request.error.issues.map((issue) => String(issue.path.at(-1)))
      : [],
  );
  function clear() {
    setChoice(null);
    setDraft(blank);
    setTouched(new Set());
  }
  function begin(kind: Choice["kind"]) {
    if (!canEdit || operation.current || !current) return;
    const settings = current.configuration,
      provider = settings?.provider;
    setDraft({
      ...blank,
      groupName: settings?.groupName ?? connection.name,
      appOrigin: settings?.appOrigin ?? appOrigin,
      sender: provider?.sender ?? "",
      provider: provider?.provider ?? "resend",
      ...(provider?.provider === "smtp"
        ? {
            host: provider.host,
            port: String(provider.port),
            security: provider.security,
          }
        : {}),
    });
    setTouched(new Set());
    setFailure(null);
    setChoice({
      kind,
      requestId: crypto.randomUUID(),
      version: current.version,
      timeoutMs: provider?.timeoutMs ?? 10000,
    });
  }
  async function refresh() {
    if (operation.current || waiting) return;
    setFailure(null);
    await owner.refresh().catch(() => {});
  }
  async function save(signal: AbortSignal) {
    if (operation.current || waiting || !choice || changed)
      throw platformError("retry_later");
    if (!request?.success) {
      setTouched(new Set(Object.keys(draft)));
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        if (live.current)
          void form.current
            ?.querySelector<HTMLIonInputElement>("ion-input.ion-invalid")
            ?.setFocus();
      });
      throw platformError("invalid_input");
    }
    operation.current = true;
    setWorking(true);
    setFailure(null);
    try {
      await requestOrThrow(
        ({ signal: ownedSignal }) =>
          owner.write(request.data, { signal: ownedSignal }),
        { context: "group-email-settings", signal, showErrorToast: false },
      );
      if (live.current) clear();
      if (live.current && !signal.aborted)
        await owner.refresh({ signal }).catch(() => {});
    } catch (error) {
      if (live.current && !signal.aborted) setFailure(error);
    } finally {
      operation.current = false;
      if (live.current) {
        clear();
        setWorking(false);
      }
    }
  }
  async function check(requestId: string) {
    if (operation.current || waiting) return;
    operation.current = true;
    setWorking(true);
    setFailure(null);
    try {
      await owner.checkOriginal(requestId);
    } catch (error) {
      if (live.current) setFailure(error);
    } finally {
      operation.current = false;
      if (live.current) setWorking(false);
    }
  }
  const formId = choice ? `email-settings-${choice.requestId}` : undefined;
  const saveLabel = t(
    choice?.kind === "disable"
      ? "groupEmailSettingsDisable"
      : "groupEmailSettingsSave",
  );
  return (
    <StandardModalLayout
      isOpen
      title={t("groupEmailSettingsTitle")}
      className="sharing-modal email-settings-modal"
      onClose={onClose}
      busy={waiting}
      timeoutMs={55_000}
      dismissOnSave={false}
      {...(choice && formId ? { formId, onSave: save, onBack: clear } : {})}
      saveLabel={saveLabel}
      saveDisabled={
        waiting || changed || state.refreshing || state.recoveryError
      }
    >
      <p>{t("groupEmailSettingsHelp")}</p>
      {choice ? (
        <form id={formId} ref={form} noValidate>
          {choice.kind === "configure" ? (
            <>
              <p>{t("groupEmailSettingsCredentialsHelp")}</p>
              <GroupEmailSettingsFields
                draft={draft}
                errors={new Set([...invalid].filter((key) => touched.has(key)))}
                blur={(key) =>
                  setTouched((previous) => new Set([...previous, key]))
                }
                change={(key, value) => {
                  setDraft((previous) =>
                    key === "provider"
                      ? {
                          ...previous,
                          [key]: value,
                          apiKey: "",
                          username: "",
                          password: "",
                        }
                      : { ...previous, [key]: value },
                  );
                  setTouched((previous) => {
                    const next = new Set(previous);
                    next.delete(key);
                    return next;
                  });
                }}
              />
            </>
          ) : (
            <p>{t("groupEmailSettingsDisableConfirm")}</p>
          )}
          {changed && <p role="alert">{t("groupEmailSettingsChanged")}</p>}
          <IonButton
            type="submit"
            disabled={
              waiting || changed || state.refreshing || state.recoveryError
            }
          >
            {saveLabel}
          </IonButton>
        </form>
      ) : (
        <>
          <section aria-label={t("groupEmailSettingsCurrent")}>
            <h2>{t("groupEmailSettingsCurrent")}</h2>
            {state.refreshing && <p role="status">{t("loading")}</p>}
            {current && (
              <>
                <p role="status">
                  {t(
                    current.source === "none"
                      ? "groupEmailSettingsNone"
                      : current.source === "deployment"
                        ? "groupEmailSettingsDeployment"
                        : current.configuration
                          ? "groupEmailSettingsActive"
                          : "groupEmailSettingsDisabled",
                  )}
                </p>
                {current.configuration && (
                  <dl>
                    <dt>{t("groupEmailSettingsProvider")}</dt>
                    <dd>
                      {current.configuration.provider.provider === "resend"
                        ? t("groupEmailSettingsResend")
                        : t("groupEmailSettingsSmtp")}
                    </dd>
                    <dt>{t("groupEmailSettingsSender")}</dt>
                    <dd>{current.configuration.provider.sender}</dd>
                    <dt>{t("groupEmailSettingsGroup")}</dt>
                    <dd>{current.configuration.groupName}</dd>
                    <dt>{t("groupEmailSettingsSite")}</dt>
                    <dd>{current.configuration.appOrigin}</dd>
                    {current.configuration.provider.provider === "smtp" && (
                      <>
                        <dt>{t("groupEmailSettingsHost")}</dt>
                        <dd>{current.configuration.provider.host}</dd>
                        <dt>{t("groupEmailSettingsPort")}</dt>
                        <dd>{current.configuration.provider.port}</dd>
                        <dt>{t("groupEmailSettingsSecurity")}</dt>
                        <dd>
                          {current.configuration.provider.security === "tls"
                            ? t("groupEmailSettingsTls")
                            : t("groupEmailSettingsStarttls")}
                        </dd>
                      </>
                    )}
                  </dl>
                )}
              </>
            )}
            {state.configurationError && (
              <div role="alert">
                <p>{t("groupEmailSettingsReadError")}</p>
                <p>
                  {t(errorTranslationKey(state.configurationError), {
                    ns: "errors",
                  })}
                </p>
              </div>
            )}
            {!current && !state.refreshing && !state.configurationError && (
              <p role="status">{t("groupEmailSettingsRefreshNeeded")}</p>
            )}
            <div className="sharing-actions">
              <IonButton disabled={!canEdit} onClick={() => begin("configure")}>
                {t(
                  current?.configuration
                    ? "groupEmailSettingsReplace"
                    : "groupEmailSettingsConfigure",
                )}
              </IonButton>
              {current?.configuration && (
                <IonButton
                  fill="outline"
                  disabled={!canEdit}
                  onClick={() => begin("disable")}
                >
                  {t("groupEmailSettingsDisable")}
                </IonButton>
              )}
              <IonButton
                fill="outline"
                disabled={waiting || state.refreshing}
                onClick={() => {
                  void refresh();
                }}
              >
                {t("groupEmailSettingsRefresh")}
              </IonButton>
            </div>
          </section>
          {failure !== null && (
            <p role="alert">
              {t(errorTranslationKey(failure), { ns: "errors" })}
            </p>
          )}
          <GroupEmailSettingsHistory
            state={state}
            busy={waiting || state.refreshing}
            check={(requestId) => {
              void check(requestId);
            }}
            recover={() => {
              if (!waiting) owner.recover();
            }}
          />
        </>
      )}
    </StandardModalLayout>
  );
}
