import type { ReactNode } from "react";
import "./Toolbar.scss";

/** The fixed-content branch of the shared toolbar; feature overflow is ported with its consumers. */
export function Toolbar({
  title,
  rightContent,
  children,
  className = "",
}: {
  title?: string;
  rightContent?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`eb-toolbar ${className}`}>
      {children ?? (
        <>
          <div className="eb-toolbar-left">
            <span className="eb-toolbar-title" role="heading" aria-level={2}>
              {title}
            </span>
          </div>
          <div className="eb-toolbar-right">{rightContent}</div>
        </>
      )}
    </div>
  );
}
