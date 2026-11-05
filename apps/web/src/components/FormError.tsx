import { IonNote } from "@ionic/react";
import "./FormError.scss";

export function FormError({
  message,
  show = true,
  id,
}: {
  message: string;
  show?: boolean;
  id: string;
}) {
  return show && message ? (
    <IonNote id={id} role="alert" className="form-error">
      {message}
    </IonNote>
  ) : null;
}
