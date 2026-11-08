import { IonBadge } from "@ionic/react";
import type { CSSProperties, ReactNode } from "react";

export function ScalableBadge({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <IonBadge
      style={{
        fontSize: "0.6875rem",
        minWidth: "1.125rem",
        height: "1.125rem",
        padding: "0.125rem 0.25rem",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        ...style,
      }}
    >
      {children}
    </IonBadge>
  );
}
