import { forwardRef, type ReactNode } from "react";
import "./Toolbar.scss";

/** Shared retained toolbar frame, including fixed modal controls. */
export const Toolbar = forwardRef<
  HTMLDivElement,
  {
    title?: string;
    rightContent?: ReactNode;
    children?: ReactNode;
    className?: string;
  }
>(function Toolbar({ title, rightContent, children, className = "" }, ref) {
  return (
    <div ref={ref} className={`eb-toolbar ${className}`}>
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
});
