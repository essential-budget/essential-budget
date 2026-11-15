import { useEffect, useRef, useState } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type createBrowserInvitationDelivery,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";

export function GroupInvitationLinkDialog({
  delivery,
  requestId,
  onClose,
}: {
  delivery: ReturnType<typeof createBrowserInvitationDelivery>;
  requestId: string;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [link, setLink] = useState<string | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    try {
      setLink(delivery.read(requestId));
    } catch (error) {
      setFailure(error);
    }
    return () => {
      mounted.current = false;
    };
  }, [delivery, requestId]);
  return (
    <StandardModalLayout
      className="sharing-modal"
      isOpen
      title={t("groupInvitationViewLink")}
      onClose={onClose}
      busy={busy}
    >
      <p>{t("groupInvitationLinkHelp")}</p>
      {link && (
        <label className="group-invitation-link">
          {t("groupInvitationLinkLabel")}
          <textarea
            readOnly
            rows={5}
            value={link}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
      {link && delivery.available && (
        <IonButton
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setCopied(false);
            setFailure(null);
            void delivery
              .copy(requestId)
              .then(
                () => {
                  if (mounted.current) setCopied(true);
                },
                (error: unknown) => {
                  if (mounted.current) setFailure(error);
                },
              )
              .finally(() => {
                if (mounted.current) setBusy(false);
              });
          }}
        >
          {t("groupInvitationCopy")}
        </IonButton>
      )}
      {copied && <p role="status">{t("groupInvitationCopied")}</p>}
      {failure !== null && (
        <p role="alert">{t(errorTranslationKey(failure), { ns: "errors" })}</p>
      )}
    </StandardModalLayout>
  );
}
