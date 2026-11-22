import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
} from "@ionic/react";
import {
  banOutline,
  chatbubbleEllipsesOutline,
  notificationsOutline,
} from "ionicons/icons";
import { Landmark } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Icon } from "./components/Icon.js";

const sections = {
  notifications: {
    id: "notifications",
    title: "notifications",
    description: "notificationsDescription",
    unavailable: "notificationsUnavailable",
    action: "notificationSettings",
    ionIcon: notificationsOutline,
    glyph: undefined,
    expand: false,
  },
  privacy: {
    id: "privacy",
    title: "privacyBlocking",
    description: "privacyDescription",
    unavailable: "privacyUnavailable",
    action: null,
    ionIcon: banOutline,
    glyph: undefined,
    expand: false,
  },
  banks: {
    id: "connected-banks",
    title: "linkedAccounts",
    description: "linkedAccountsDescription",
    unavailable: "linkedAccountsUnavailable",
    action: "connectBank",
    ionIcon: undefined,
    glyph: Landmark,
    expand: false,
  },
  support: {
    id: "support",
    title: "support",
    description: "supportDescription",
    unavailable: "supportUnavailable",
    action: "reportProblem",
    ionIcon: chatbubbleEllipsesOutline,
    glyph: undefined,
    expand: true,
  },
} as const;

/** Later feature owners replace these explicit unavailable states with their capabilities. */
export function DeferredSettingsCard({
  kind,
}: {
  kind: keyof typeof sections;
}) {
  const { t } = useTranslation();
  const section = sections[kind];
  return (
    <IonCard id={section.id}>
      <IonCardHeader>
        <IonCardTitle>
          <div className="section-header">
            <Icon ionIcon={section.ionIcon} icon={section.glyph} />
            <span>{t(section.title, { ns: "settings" })}</span>
          </div>
        </IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <p
          className={
            kind === "notifications" || kind === "support"
              ? undefined
              : "section-description"
          }
          style={
            kind === "notifications" || kind === "support"
              ? { color: "var(--ion-color-medium)", marginBottom: "16px" }
              : undefined
          }
        >
          {t(section.description, { ns: "settings" })}
        </p>
        <p id={`${section.id}-unavailable`}>
          {t(section.unavailable, { ns: "settings" })}
        </p>
        {section.action && (
          <IonButton
            fill="outline"
            {...(section.expand ? { expand: "block" } : {})}
            disabled
            aria-describedby={`${section.id}-unavailable`}
          >
            {t(section.action, { ns: "settings" })}
          </IonButton>
        )}
      </IonCardContent>
    </IonCard>
  );
}
