import { IonIcon } from "@ionic/react";
import type { CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";
import "./Icon.scss";

interface IconProps {
  ionIcon?: string | undefined;
  icon?: LucideIcon | undefined;
  size?: string;
  slot?: string;
  className?: string;
  style?: CSSProperties;
}

export function Icon({
  ionIcon,
  icon: Glyph,
  size = "1.75rem",
  slot,
  className = "",
  style,
}: IconProps) {
  if (Glyph) {
    return (
      <Glyph
        className={`eb-icon ${className}`}
        aria-hidden="true"
        style={{
          transition: "all 0.2s ease",
          border: "unset",
          padding: 0,
          width: size,
          minWidth: size,
          height: size,
          minHeight: size,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          strokeWidth: 2,
          ...style,
        }}
        slot={slot}
      />
    );
  }
  return (
    <span
      className={`eb-icon ${className}`}
      aria-hidden="true"
      slot={slot}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        flexShrink: 0,
        ...style,
      }}
    >
      <IonIcon
        {...(ionIcon ? { icon: ionIcon } : {})}
        style={{ fontSize: size, width: size, height: size }}
      />
    </span>
  );
}
