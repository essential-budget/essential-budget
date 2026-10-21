import { useEffect, useState, type ReactNode } from "react";
import { IonContent, IonSpinner } from "@ionic/react";
import { useTranslation } from "react-i18next";

export function DelayedSpinner({
  delay = 500,
  inline = false,
  message,
  children,
}: {
  delay?: number;
  inline?: boolean;
  message?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  if (!visible) return null;
  const spinner = (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        textAlign: "center",
      }}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-label={inline ? t("loading") : undefined}
      >
        <IonSpinner
          name="lines-sharp-small"
          color="primary"
          style={{ transform: "scale(2)" }}
          aria-hidden="true"
        />
        {!inline && (
          <div
            style={{
              marginTop: "1.5rem",
              fontSize: "0.875rem",
              color: "var(--eb-theme-text-muted, var(--ion-color-medium))",
            }}
          >
            {message ?? t("loading_caption")}
          </div>
        )}
      </div>
      {children}
    </div>
  );
  return inline ? (
    spinner
  ) : (
    <IonContent className="ion-text-center">{spinner}</IonContent>
  );
}
