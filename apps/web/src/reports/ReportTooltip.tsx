import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { placeReportTooltip } from "./report-tooltip.js";
export function ReportTooltip({
  position,
  container,
  children,
}: {
  position: { x: number; y: number };
  container: { width: number; height: number };
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 220, height: 100 });
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      setSize((old) =>
        old.width === bounds.width && old.height === bounds.height
          ? old
          : { width: bounds.width, height: bounds.height },
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  const placement = placeReportTooltip(position, size, container);
  return (
    <div
      ref={ref}
      role="status"
      className="report-tooltip"
      data-side={placement.side}
      style={{
        left: placement.left,
        top: placement.top,
        maxWidth: Math.max(0, Math.min(280, container.width - 20)),
      }}
    >
      {children}
    </div>
  );
}
