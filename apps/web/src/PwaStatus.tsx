import { useSyncExternalStore } from "react";
import { IonToast } from "@ionic/react";
import { useTranslation } from "react-i18next";
import type { PwaSession } from "./pwa-session.js";
export function PwaStatus({ session }: { session: PwaSession }) {
  const state = useSyncExternalStore(session.subscribe, session.read);
  const { t } = useTranslation();
  const failed = state.phase === "failed";
  return (
    <IonToast
      isOpen={!state.dismissed && (failed || state.update)}
      message={t(failed ? "pwa_setup_failed" : "pwa_update_ready")}
      position="bottom"
      buttons={[
        {
          text: t("pwa_later"),
          role: "cancel",
          handler: () => session.dismiss(),
        },
        {
          text: t(failed ? "pwa_retry" : "pwa_reload"),
          side: "end",
          handler: () => {
            if (failed) void session.retry();
            else session.apply();
            return false;
          },
        },
      ]}
    />
  );
}
