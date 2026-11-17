import type {
  BrowserInstanceInvitationSession,
  HostedConnection,
} from "@essential-budget/platform";
import {
  IonInput,
  IonItem,
  IonList,
  IonRadio,
  IonRadioGroup,
} from "@ionic/react";
import { useTranslation } from "react-i18next";

export type EmailSettingsOwner = NonNullable<
  BrowserInstanceInvitationSession["emailConfiguration"]
>;
export type EmailSettingsProps = {
  owner: EmailSettingsOwner;
  connection: HostedConnection;
  appOrigin: string;
  busy: boolean;
};

export type EmailSettingsDraft = {
  provider: "resend" | "smtp";
  sender: string;
  groupName: string;
  appOrigin: string;
  apiKey: string;
  host: string;
  port: string;
  security: "tls" | "starttls";
  username: string;
  password: string;
};
type Field = Exclude<keyof EmailSettingsDraft, "provider" | "security">;

export function GroupEmailSettingsFields({
  draft,
  change,
  errors,
  blur,
}: {
  draft: EmailSettingsDraft;
  change<K extends keyof EmailSettingsDraft>(
    key: K,
    value: EmailSettingsDraft[K],
  ): void;
  errors: ReadonlySet<string>;
  blur(key: string): void;
}) {
  const { t } = useTranslation();
  const labels = {
    sender: "groupEmailSettingsSender",
    groupName: "groupEmailSettingsGroup",
    appOrigin: "groupEmailSettingsSite",
    apiKey: "groupEmailSettingsApiKey",
    host: "groupEmailSettingsHost",
    port: "groupEmailSettingsPort",
    username: "groupEmailSettingsUsername",
    password: "groupEmailSettingsPassword",
  } as const;
  const hints = {
    sender: "groupEmailSettingsSenderHelp",
    groupName: "groupEmailSettingsGroupHelp",
    appOrigin: "groupEmailSettingsSiteHelp",
    apiKey: "groupEmailSettingsApiKeyHelp",
    host: "groupEmailSettingsHostHelp",
    port: "groupEmailSettingsPortHelp",
    username: "groupEmailSettingsUsernameHelp",
    password: "groupEmailSettingsPasswordHelp",
  } as const;
  function field(
    key: Field,
    type: "text" | "email" | "password" | "url" = "text",
  ) {
    const invalid = errors.has(key);
    return (
      <div key={key}>
        <IonItem>
          <IonInput
            name={key}
            label={t(labels[key])}
            labelPlacement="stacked"
            type={type}
            value={draft[key]}
            required
            autocomplete={type === "password" ? "new-password" : "off"}
            autocapitalize="off"
            autocorrect="off"
            spellcheck={false}
            {...(key === "port" ? { inputmode: "numeric" as const } : {})}
            className={invalid ? "ion-invalid ion-touched" : ""}
            helperText={t(hints[key])}
            errorText={`${t("groupEmailSettingsFieldError", { field: t(labels[key]) })} ${t(hints[key])}`}
            onIonInput={(event) => change(key, event.detail.value ?? "")}
            onIonBlur={() => blur(key)}
          />
        </IonItem>
      </div>
    );
  }
  return (
    <>
      <fieldset className="email-settings-choices">
        <legend>{t("groupEmailSettingsProvider")}</legend>
        <IonRadioGroup
          name="provider"
          value={draft.provider}
          onIonChange={(event) => {
            const value: unknown = event.detail.value;
            if (value === "resend" || value === "smtp")
              change("provider", value);
          }}
        >
          <IonRadio value="resend" labelPlacement="end">
            {t("groupEmailSettingsResend")}
          </IonRadio>
          <IonRadio value="smtp" labelPlacement="end">
            {t("groupEmailSettingsSmtp")}
          </IonRadio>
        </IonRadioGroup>
      </fieldset>
      <IonList inset>
        {field("sender", "email")}
        {draft.provider === "resend" ? (
          field("apiKey", "password")
        ) : (
          <>
            {field("host")}
            {field("port")}
            <fieldset className="email-settings-choices">
              <legend>{t("groupEmailSettingsSecurity")}</legend>
              <IonRadioGroup
                name="security"
                value={draft.security}
                onIonChange={(event) => {
                  const value: unknown = event.detail.value;
                  if (value === "tls" || value === "starttls")
                    change("security", value);
                }}
              >
                <IonRadio value="tls" labelPlacement="end">
                  {t("groupEmailSettingsTls")}
                </IonRadio>
                <IonRadio value="starttls" labelPlacement="end">
                  {t("groupEmailSettingsStarttls")}
                </IonRadio>
              </IonRadioGroup>
            </fieldset>
            {field("username")}
            {field("password", "password")}
          </>
        )}
        {field("groupName")}
        {field("appOrigin", "url")}
      </IonList>
    </>
  );
}
