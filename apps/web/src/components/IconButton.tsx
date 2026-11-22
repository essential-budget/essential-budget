import { forwardRef, type ComponentProps, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { ScalableBadge } from "./ScalableBadge.js";
import { Icon } from "./Icon.js";
import "./IconButton.scss";

interface IconButtonProps extends Pick<
  ComponentProps<typeof Icon>,
  "ionIcon" | "icon"
> {
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  type?: "button" | "submit";
  form?: string;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
  badgeCount?: number;
  showBadgeWhenZero?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      ionIcon,
      icon,
      onClick,
      type = "button",
      form,
      disabled = false,
      ariaLabel,
      className = "",
      badgeCount,
      showBadgeWhenZero = false,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    return (
      <button
        ref={ref}
        type={type}
        form={form}
        className={`eb-icon-button ${disabled ? "disabled" : ""} ${className}`}
        onClick={onClick}
        disabled={disabled}
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        {badgeCount !== undefined && (badgeCount > 0 || showBadgeWhenZero) ? (
          <span style={{ position: "relative", display: "inline-flex" }}>
            <Icon ionIcon={ionIcon} icon={icon} />
            <ScalableBadge
              style={{
                position: "absolute",
                top: "-0.375rem",
                right: "-0.375rem",
                borderRadius: "50%",
                pointerEvents: "none",
              }}
            >
              {badgeCount > 99 ? t("badgeOverflow") : badgeCount}
            </ScalableBadge>
          </span>
        ) : (
          <Icon ionIcon={ionIcon} icon={icon} />
        )}
      </button>
    );
  },
);
IconButton.displayName = "IconButton";
