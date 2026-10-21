import { forwardRef, type ComponentProps, type MouseEvent } from "react";
import { Icon } from "./Icon.js";
import "./IconButton.scss";

interface IconButtonProps extends Pick<
  ComponentProps<typeof Icon>,
  "ionIcon" | "icon"
> {
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    { ionIcon, icon, onClick, disabled = false, ariaLabel, className = "" },
    ref,
  ) => (
    <button
      ref={ref}
      type="button"
      className={`eb-icon-button ${disabled ? "disabled" : ""} ${className}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      title={ariaLabel}
    >
      <Icon ionIcon={ionIcon} icon={icon} />
    </button>
  ),
);
IconButton.displayName = "IconButton";
