import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { DateUtils, errorTranslationKey } from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import type { EmailSettingsOwner } from "./GroupEmailSettingsFields.js";

export function GroupEmailSettingsHistory({
  state,
  busy,
  check,
  recover,
}: {
  state: ReturnType<EmailSettingsOwner["getSnapshot"]>;
  busy: boolean;
  check(requestId: string): void;
  recover(): void;
}) {
  const { t } = useTranslation(),
    { preferences, session } = useLocaleSession();
  return (
    <section aria-label={t("groupEmailSettingsHistory")}>
      <h2>{t("groupEmailSettingsHistory")}</h2>
      <p>{t("groupEmailSettingsHistoryHelp")}</p>
      {state.recoveryError && (
        <div role="alert">
          <p>{t("groupEmailSettingsRecoveryError")}</p>
          <IonButton disabled={busy} onClick={recover}>
            {t("groupEmailSettingsReloadHistory")}
          </IonButton>
        </div>
      )}
      {state.entries.length === 0 && <p>{t("groupEmailSettingsNoHistory")}</p>}
      {state.entries.map((entry, index) => (
        <article className="sharing-invitation" key={entry.requestId}>
          <h3>{t("groupEmailSettingsAttempt", { number: index + 1 })}</h3>
          <p>
            {t(
              entry.intent.command === "instance-email.configure"
                ? "groupEmailSettingsConfigureAction"
                : "groupEmailSettingsDisableAction",
            )}
          </p>
          <p role="status">
            {t(
              entry.receipt
                ? "groupEmailSettingsRecorded"
                : entry.status === "not-recorded"
                  ? "groupEmailSettingsAbsent"
                  : entry.status === "saving"
                    ? "saving"
                    : entry.status === "checking"
                      ? "groupInvitationEmailChecking"
                      : "groupEmailSettingsUnknown",
            )}
          </p>
          {entry.receipt && (
            <p>
              {t("groupEmailSettingsRecordedAt", {
                when: DateUtils.formatDateTime(
                  entry.receipt.committedAt,
                  preferences.formatLocale,
                  session.timeZone,
                ),
              })}
            </p>
          )}
          {entry.receipt && !entry.receiptSaved && (
            <p role="alert">{t("groupEmailSettingsUnsaved")}</p>
          )}
          {entry.error && (
            <p role="alert">
              {t(errorTranslationKey(entry.error), { ns: "errors" })}
            </p>
          )}
          <IonButton
            fill="outline"
            disabled={busy}
            onClick={() => check(entry.requestId)}
          >
            {t(
              entry.receipt && !entry.receiptSaved
                ? "groupEmailSettingsSaveReceipt"
                : "groupEmailSettingsCheckOriginal",
            )}
          </IonButton>
        </article>
      ))}
    </section>
  );
}
