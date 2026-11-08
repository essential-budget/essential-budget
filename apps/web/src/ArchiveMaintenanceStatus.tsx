import { useSyncExternalStore } from "react";
import { IonToast } from "@ionic/react";
import { useTranslation } from "react-i18next";
import type { BrowserArchiveMaintenance } from "@essential-budget/platform/browser-archive-maintenance";
export function ArchiveMaintenanceStatus({
  controller,
}: {
  controller: BrowserArchiveMaintenance;
}) {
  const state = useSyncExternalStore(
      controller.subscribe,
      controller.getSnapshot,
    ),
    { t } = useTranslation();
  return (
    <IonToast
      isOpen={
        !state.dismissed &&
        (state.phase === "pending" || state.phase === "failed")
      }
      message={t(
        state.foreign ? "archiveCleanupPreserved" : "archiveCleanupPending",
      )}
      position="bottom"
      buttons={[
        {
          text: t("pwa_later"),
          role: "cancel",
          handler: () => controller.dismiss(),
        },
        {
          text: t("retry"),
          side: "end",
          handler: () => {
            void controller.start();
            return false;
          },
        },
      ]}
    />
  );
}
