import { PersonalExportDialog } from "./PersonalExportDialog.js";
import { RestoreDialog } from "./RestoreDialog.js";
import { useState } from "react";
import { IonItem, IonLabel } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  type BrowserSession,
} from "@essential-budget/platform";
import { useBrowserSnapshot } from "./BrowserSessionProvider.js";

export function BrowserMenuItems({
  controller,
  open,
}: {
  controller: BrowserSession;
  open(path: string): void;
}) {
  const state = useBrowserSnapshot(controller);
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const restoreSetup =
    state.status === "ready" ? controller.ready().restoreSetup : undefined;
  const exportSetup =
    state.status === "ready"
      ? controller.ready().personalExportSetup
      : undefined;
  const [error, setError] = useState<unknown>(null);
  return (
    <>
      <IonItem button onClick={() => open("/groups")}>
        <IonLabel>{t("groups")}</IonLabel>
      </IonItem>
      {(state.status === "signed-out" ||
        state.status === "ready" ||
        state.status === "required") && (
        <>
          <IonItem button onClick={() => open("/reset-password")}>
            <IonLabel>{t("memberResetTitle")}</IonLabel>
          </IonItem>
          <IonItem button onClick={() => open("/owner-recovery")}>
            <IonLabel>{t("ownerRecoveryTitle")}</IonLabel>
          </IonItem>
        </>
      )}
      {state.status === "ready" && controller.ready().instanceMemberResets && (
        <IonItem button onClick={() => open("/group-member-recovery")}>
          <IonLabel>{t("memberResetAdminTitle")}</IonLabel>
        </IonItem>
      )}
      {state.status === "ready" && controller.ready().instanceInvitations && (
        <IonItem button onClick={() => open("/group-invitations")}>
          <IonLabel>{t("groupInvitationsTitle")}</IonLabel>
        </IonItem>
      )}
      {state.status === "ready" && controller.ready().notifications && (
        <IonItem button onClick={() => open("/notifications")}>
          <IonLabel>{t("notificationsTitle")}</IonLabel>
        </IonItem>
      )}
      {state.status === "ready" && controller.ready().personalSharing && (
        <IonItem button onClick={() => open("/invitations")}>
          <IonLabel>{t("invitationsTitle")}</IonLabel>
        </IonItem>
      )}
      {state.status === "ready" && controller.ready().budgetSharing && (
        <IonItem button onClick={() => open("/sharing-requests")}>
          <IonLabel>{t("budgetSharingRecoveryTitle")}</IonLabel>
        </IonItem>
      )}
      {exportSetup && (
        <IonItem button onClick={() => setExporting(true)}>
          <IonLabel>{t("personalExportTitle")}</IonLabel>
        </IonItem>
      )}
      {exporting && exportSetup && (
        <PersonalExportDialog
          create={exportSetup}
          onClose={() => setExporting(false)}
        />
      )}
      {restoreSetup && (
        <IonItem button onClick={() => setRestoring(true)}>
          <IonLabel>{t("restoreTitle")}</IonLabel>
        </IonItem>
      )}
      {restoring && restoreSetup && (
        <RestoreDialog
          create={restoreSetup}
          onClose={() => setRestoring(false)}
        />
      )}
      {state.status !== "unselected" &&
        state.status !== "signed-out" &&
        state.status !== "checking-auth" && (
          <IonItem
            button
            onClick={() => {
              setError(null);
              void Promise.resolve()
                .then(() => {
                  const completion = controller.signOut();
                  open("/");
                  return completion;
                })
                .catch((error: unknown) => setError(error));
            }}
          >
            <IonLabel>{t("signOut")}</IonLabel>
          </IonItem>
        )}
      {error !== null && (
        <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
      )}
    </>
  );
}
