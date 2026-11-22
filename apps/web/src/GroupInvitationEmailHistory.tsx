import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserInstanceInvitationSession,
} from "@essential-budget/platform";

type Email = NonNullable<BrowserInstanceInvitationSession["email"]>;
const outcomes = {
  attempting: "groupInvitationEmailAttempting",
  accepted: "groupInvitationEmailAccepted",
  rejected: "groupInvitationEmailRejected",
  unknown: "groupInvitationEmailUnknown",
} as const;

export function GroupInvitationEmailHistory({
  state,
  busy,
  onRecover,
  onCheck,
}: {
  state: ReturnType<Email["getSnapshot"]>;
  busy: boolean;
  onRecover(): void;
  onCheck(requestId: string): void;
}) {
  const { t } = useTranslation();
  if (
    state.status === "closed" ||
    (!state.recoveryError && state.entries.length === 0)
  )
    return null;
  return (
    <section
      className="sharing-notice"
      aria-label={t("groupInvitationEmailHistory")}
      aria-busy={busy}
    >
      <h2>{t("groupInvitationEmailHistory")}</h2>
      <p>{t("groupInvitationEmailHistoryHelp")}</p>
      {state.recoveryError && (
        <div role="alert">
          <p>{t("groupInvitationEmailRecoveryError")}</p>
          <IonButton disabled={busy} onClick={onRecover}>
            {t("groupInvitationCheckSaved")}
          </IonButton>
        </div>
      )}
      <div className="sharing-invitations">
        {state.entries.map((entry) => (
          <article key={entry.requestId} className="sharing-invitation">
            <h3>
              {t("groupInvitationEmailTo", { recipient: entry.recipient })}
            </h3>
            <p role="status">
              {t(
                entry.status === "sending"
                  ? "groupInvitationEmailSending"
                  : entry.status === "checking"
                    ? "groupInvitationEmailChecking"
                    : entry.receipt
                      ? outcomes[entry.receipt.state]
                      : entry.status === "not-recorded"
                        ? "groupInvitationEmailAbsent"
                        : "groupInvitationEmailUnknown",
              )}
            </p>
            {entry.receipt && !entry.receiptSaved && (
              <p role="alert">{t("groupInvitationEmailSaveError")}</p>
            )}
            {entry.error && (
              <p role="alert">
                {t(errorTranslationKey(entry.error), { ns: "errors" })}
              </p>
            )}
            <IonButton
              fill="outline"
              disabled={busy}
              onClick={() => onCheck(entry.requestId)}
            >
              {t("groupInvitationRetryOriginal")}
            </IonButton>
          </article>
        ))}
      </div>
    </section>
  );
}
