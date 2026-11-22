import { useEffect, useRef, useState } from "react";
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
} from "@ionic/react";
import { trashOutline } from "ionicons/icons";
import { UiError } from "@essential-budget/platform";
import { Trash } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocaleSession } from "./LocaleProvider.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { Icon } from "./components/Icon.js";

export function DevicePreferencesResetCard() {
  const { session } = useLocaleSession();
  const { t } = useTranslation();
  const { requestOrThrow } = useApiRequest();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  const trigger = useRef<HTMLIonButtonElement>(null),
    mounted = useRef(true),
    focus = useRef<number | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (focus.current !== null) cancelAnimationFrame(focus.current);
    };
  }, []);
  return (
    <>
      <IonCard id="clear-data">
        <IonCardHeader>
          <IonCardTitle>
            <div className="section-header">
              <Icon icon={Trash} />
              <span>{t("clearLocalData", { ns: "settings" })}</span>
            </div>
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <p className="section-description">
            {t("clearLocalDataDescription", { ns: "settings" })}
          </p>
          <IonButton
            ref={trigger}
            expand="block"
            color="medium"
            fill="outline"
            disabled={busy}
            style={{ marginTop: "16px" }}
            onClick={() => {
              if (busy) return;
              setSaved(false);
              setOpen(true);
            }}
          >
            {t("resetDevicePreferences", { ns: "settings" })}
          </IonButton>
          {saved && (
            <p role="status">
              {t("devicePreferencesReset", { ns: "settings" })}
            </p>
          )}
        </IonCardContent>
      </IonCard>
      <StandardModalLayout
        isOpen={open}
        title={t("resetDevicePreferences", { ns: "settings" })}
        className="device-reset-modal"
        busy={busy}
        saveLabel={t("resetPreferences", { ns: "settings" })}
        saveIcon={trashOutline}
        onClose={() => {
          setOpen(false);
          if (focus.current !== null) cancelAnimationFrame(focus.current);
          focus.current = requestAnimationFrame(() => {
            focus.current = null;
            const button = trigger.current?.shadowRoot?.querySelector("button");
            if (mounted.current && button && !button.disabled) button.focus();
          });
        }}
        onSave={async (signal) => {
          setBusy(true);
          try {
            await requestOrThrow(
              ({ signal: requestSignal }) => session.reset(requestSignal),
              {
                context: "device-preferences-reset",
                signal,
                showErrorToast: false,
                checkOffline: false,
              },
            );
            if (mounted.current && !signal.aborted) setSaved(true);
          } catch {
            throw new UiError("preferences_save");
          } finally {
            if (mounted.current) setBusy(false);
          }
        }}
      >
        <p>{t("resetPreferencesReview", { ns: "settings" })}</p>
        <p>{t("resetPreferencesPreserved", { ns: "settings" })}</p>
      </StandardModalLayout>
    </>
  );
}
