import { IonText, IonButton } from "@ionic/react";
import "./EmptyListMessage.scss";

export function EmptyListMessage({
  title,
  description,
  action,
  testId,
}: {
  title: string;
  description?: string | undefined;
  action?: { label: string; onClick: () => void } | undefined;
  testId: string;
}) {
  return (
    <IonText className="empty-list-message" color="medium" data-testid={testId}>
      <h2>{title}</h2>
      {description && <p className="description">{description}</p>}
      {action && (
        <IonButton
          className="empty-list-message-action"
          onClick={action.onClick}
        >
          {action.label}
        </IonButton>
      )}
    </IonText>
  );
}
