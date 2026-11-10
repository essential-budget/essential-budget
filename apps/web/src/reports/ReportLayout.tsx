import { isPlatform } from "@ionic/react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { reportLegendLimit, reportLegendSize } from "./chart-layout.js";
import "./ReportLayout.scss";

export function ReportLayout({
  legend,
  children,
  width = 400,
  height = 200,
  onSaveSize,
  className = "",
}: {
  legend: ReactNode;
  className?: string;
  children: ReactNode;
  width?: number;
  height?: number;
  onSaveSize(value: { width: number; height: number }): boolean;
}) {
  const { t } = useTranslation();
  const [mobile, setMobile] = useState(
    () =>
      isPlatform("mobile") ||
      isPlatform("mobileweb") ||
      window.innerWidth <= 768,
  );
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [sizes, setSizes] = useState({ width, height });
  const root = useRef<HTMLDivElement>(null);
  const pointer = useRef<{
    id: number;
    coordinate: number;
    size: number;
    original: { width: number; height: number };
    mobile: boolean;
  } | null>(null);
  const sizesRef = useRef(sizes);
  useEffect(() => {
    if (pointer.current) return;
    sizesRef.current = { width, height };
    setSizes(sizesRef.current);
  }, [width, height]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    let frame = 0,
      closed = false;
    const measure = () => {
      if (closed) return;
      const value = element.getBoundingClientRect();
      setBounds((previous) =>
        previous.width === value.width && previous.height === value.height
          ? previous
          : { width: value.width, height: value.height },
      );
      setMobile(
        isPlatform("mobile") ||
          isPlatform("mobileweb") ||
          window.innerWidth <= 768,
      );
    };
    const schedule = () => {
      if (closed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    window.addEventListener("resize", schedule);
    void document.fonts.ready.then(schedule);
    measure();
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      pointer.current = null;
    };
  }, []);
  const limit = reportLegendLimit(mobile, bounds.width, bounds.height);
  const size = reportLegendSize(mobile ? sizes.height : sizes.width, limit);
  const setSize = (value: number) => {
    const next = reportLegendSize(value, limit);
    sizesRef.current = mobile
      ? { ...sizesRef.current, height: next }
      : { ...sizesRef.current, width: next };
    setSizes(sizesRef.current);
  };
  const save = () => {
    if (!onSaveSize(sizesRef.current)) {
      sizesRef.current = { width, height };
      setSizes(sizesRef.current);
    }
  };
  return (
    <div
      ref={root}
      className={`report-layout${mobile ? " report-layout-mobile" : ""} ${className}`}
    >
      <aside
        className="report-layout-legend"
        aria-label={t("reportLegend")}
        style={mobile ? { height: size } : { width: size }}
        inert={size === 0}
      >
        <div className="report-layout-legend-content">{legend}</div>
      </aside>
      <div
        className="report-layout-splitter"
        role="separator"
        tabIndex={0}
        aria-label={t("reportResizeLegend")}
        aria-orientation={mobile ? "horizontal" : "vertical"}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={size}
        onPointerDown={(event) => {
          if (event.button !== 0 || pointer.current) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer.current = {
            id: event.pointerId,
            coordinate: mobile ? event.clientY : event.clientX,
            size,
            original: { ...sizesRef.current },
            mobile,
          };
        }}
        onPointerMove={(event) => {
          const drag = pointer.current;
          if (!drag || drag.id !== event.pointerId || drag.mobile !== mobile)
            return;
          const coordinate = mobile ? event.clientY : event.clientX;
          const next = reportLegendSize(
            drag.size + (coordinate - drag.coordinate) * (mobile ? -1 : 1),
            limit,
          );
          setSize(next);
          drag.coordinate = coordinate;
          drag.size = next;
        }}
        onPointerUp={(event) => {
          if (pointer.current?.id !== event.pointerId) return;
          pointer.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
          save();
        }}
        onPointerCancel={(event) => {
          const drag = pointer.current;
          if (!drag || drag.id !== event.pointerId) return;
          pointer.current = null;
          sizesRef.current = drag.original;
          setSizes(drag.original);
        }}
        onLostPointerCapture={() => {
          const drag = pointer.current;
          if (!drag) return;
          pointer.current = null;
          sizesRef.current = drag.original;
          setSizes(drag.original);
        }}
        onDoubleClick={() => {
          setSize(size > 0 ? 0 : mobile ? 200 : 400);
          save();
        }}
        onKeyDown={(event) => {
          let next: number;
          if (event.key === "Home") next = 0;
          else if (event.key === "End") next = limit;
          else if (event.key === "Enter" || event.key === " ")
            next = size > 0 ? 0 : mobile ? 200 : 400;
          else if (event.key === (mobile ? "ArrowUp" : "ArrowRight"))
            next = size + 16;
          else if (event.key === (mobile ? "ArrowDown" : "ArrowLeft"))
            next = size - 16;
          else return;
          event.preventDefault();
          setSize(next);
          save();
        }}
      >
        <span aria-hidden="true" />
      </div>
      <div className="report-layout-chart">{children}</div>
    </div>
  );
}
