import { useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { GroupEmailSettingsDialog } from "./GroupEmailSettingsDialog.js";
import type { EmailSettingsProps } from "./GroupEmailSettingsFields.js";

/** Opening settings owns only this view; copied invitations keep their own lifetime. */
export function GroupEmailSettingsPanel({
  available,
  ...props
}: EmailSettingsProps & { available: boolean }) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(
    props.owner.subscribe,
    props.owner.getSnapshot,
  );
  const [opened, setOpened] = useState<string | null>(null);
  return state.status === "closed" ? null : (
    <>
      <IonButton
        fill="outline"
        disabled={!available || props.busy || state.busy}
        onClick={() => setOpened(crypto.randomUUID())}
      >
        {t("groupEmailSettingsTitle")}
      </IonButton>
      {opened && (
        <GroupEmailSettingsDialog
          key={opened}
          {...props}
          onClose={() =>
            setOpened((value) => (value === opened ? null : value))
          }
        />
      )}
    </>
  );
}
