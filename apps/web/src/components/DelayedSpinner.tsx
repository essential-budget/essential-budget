import { useEffect, useState } from "react";
import { IonSpinner } from "@ionic/react";
import { useTranslation } from "react-i18next";

export function DelayedSpinner({ delay }: { delay: number }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-label={t("loading")}
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        textAlign: "center",
      }}
    >
      <IonSpinner
        name="lines-sharp-small"
        color="primary"
        style={{ transform: "scale(2)" }}
      />
    </div>
  );
}
