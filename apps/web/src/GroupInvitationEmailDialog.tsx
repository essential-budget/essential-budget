import { useState } from "react";
import {
  IonInput,
  IonItem,
  IonList,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  instanceInvitationEmailChoiceSchema,
  type InstanceInvitationEmailChoice,
  platformError,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { FormError } from "./components/FormError.js";
import { useLocaleSession } from "./LocaleProvider.js";

export function GroupInvitationEmailDialog({
  choice,
  busy,
  onSend,
  onClose,
}: {
  choice: Pick<InstanceInvitationEmailChoice, "issueRequestId" | "requestId">;
  busy: boolean;
  onSend(
    value: InstanceInvitationEmailChoice,
    signal: AbortSignal,
  ): Promise<void>;
  onClose(): void;
}) {
  const { t } = useTranslation(),
    { preferences } = useLocaleSession();
  const [recipient, setRecipient] = useState("");
  const [language, setLanguage] = useState<"en" | "es">(preferences.language);
  const value = instanceInvitationEmailChoiceSchema.safeParse({
    ...choice,
    recipient,
    language,
  });
  return (
    <StandardModalLayout
      className="sharing-modal"
      isOpen
      title={t("groupInvitationSendEmail")}
      onClose={onClose}
      busy={busy}
      timeoutMs={45_000}
      saveDisabled={busy || !value.success}
      saveLabel={t("groupInvitationSendEmail")}
      onSave={async (signal) => {
        if (!value.success) throw platformError("invalid_input");
        await onSend(value.data, signal);
      }}
    >
      <p>{t("groupInvitationEmailConsent")}</p>
      <p>{t("groupInvitationEmailOptional")}</p>
      <IonList inset>
        <IonItem>
          <IonInput
            label={t("groupInvitationEmailRecipient")}
            labelPlacement="stacked"
            type="email"
            value={recipient}
            autocomplete="email"
            autocapitalize="off"
            autocorrect="off"
            required
            aria-describedby="group-invitation-email-recipient-error"
            aria-invalid={recipient !== "" && !value.success}
            disabled={busy}
            onIonInput={(event) => setRecipient(event.detail.value ?? "")}
          />
        </IonItem>
        <IonItem>
          <IonSelect
            label={t("groupInvitationEmailLanguage")}
            labelPlacement="stacked"
            value={language}
            disabled={busy}
            interface="popover"
            onIonChange={(event) => {
              const value: unknown = event.detail.value;
              if (value === "en" || value === "es") setLanguage(value);
            }}
          >
            <IonSelectOption value="en">
              {t("groupInvitationEmailEnglish")}
            </IonSelectOption>
            <IonSelectOption value="es">
              {t("groupInvitationEmailSpanish")}
            </IonSelectOption>
          </IonSelect>
        </IonItem>
      </IonList>
      <FormError
        id="group-invitation-email-recipient-error"
        show={recipient !== "" && !value.success}
        message={t("groupInvitationEmailInvalidRecipient")}
      />
      <p>{t("groupInvitationEmailRepeatWarning")}</p>
    </StandardModalLayout>
  );
}
