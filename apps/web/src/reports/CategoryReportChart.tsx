import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  type CategoryReportDisplay,
  type CategoryReportDisplayNode,
} from "@essential-budget/platform";
import { categorySunburst, categoryEventDate } from "./category-chart.js";
import "./CategoryReport.scss";

export function CategoryReportChart({
  dateFormat = "medium",
  report,
  colors,
  currency,
  locale,
  dark,
  zoom,
  fontScale = 1,
  selected,
  hovered,
  onSelect,
  onHover,
  onOpen,
  onClear,
  onScrollContainer,
}: {
  dateFormat?: DateStyle;
  report: CategoryReportDisplay;
  colors: ReadonlyMap<string, string>;
  currency: string;
  locale: string;
  dark: boolean;
  zoom: number;
  fontScale?: number;
  selected: CategoryReportDisplayNode | null;
  hovered: string | null;
  onSelect(node: CategoryReportDisplayNode): void;
  onHover(key: string | null): void;
  onOpen(node: CategoryReportDisplayNode): void;
  onClear(): void;
  onScrollContainer(node: HTMLDivElement | null): void;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const pattern = useId().replaceAll(":", ""),
    help = useId();
  const lastTouch = useRef(0),
    tap = useRef<{ key: string; at: number } | null>(null);
  useLayoutEffect(() => {
    const element = root.current!;
    let closed = false,
      frame = 0;
    const measure = () => {
      if (closed) return;
      const value = element.getBoundingClientRect();
      setSize((previous) =>
        previous.width === value.width && previous.height === value.height
          ? previous
          : { width: value.width, height: value.height },
      );
    };
    const schedule = () => {
      if (closed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    const appearance = new MutationObserver(schedule);
    appearance.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    void document.fonts.ready.then(schedule);
    document.fonts.addEventListener?.("loadingdone", schedule);
    measure();
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      appearance.disconnect();
      document.fonts.removeEventListener?.("loadingdone", schedule);
    };
  }, []);
  const width = size.width * zoom,
    height = size.height * zoom;
  const drawing = useMemo(
    () => categorySunburst(report, width, height),
    [report, width, height],
  );
  const active =
    selected ??
    drawing.nodes.find(({ node }) => node.key === hovered)?.node ??
    null;
  const event = active?.kind === "event" ? active.events[0]! : null;
  const empty = report.emptyReason;
  const status =
    event?.status === "resolved"
      ? t("historyResolved")
      : event?.kind === "occurrence" && event.occurrence.paidDate !== null
        ? t("plannerPaid")
        : null;
  const nameSize = Math.round(16 * fontScale),
    valueSize = Math.round(14 * fontScale),
    detailSize = Math.round(13 * fontScale);

  return (
    <div ref={root} className="report-category-chart">
      <div className="report-category-scroll" ref={onScrollContainer}>
        <div
          className="report-category-canvas"
          style={{
            width: Math.max(size.width, width),
            height: Math.max(size.height, height),
          }}
        >
          <svg
            width={width}
            height={height}
            viewBox={`${-width / 2} ${-height / 2} ${width || 1} ${height || 1}`}
            role="group"
            aria-label={t("reportCategory")}
            aria-describedby={help}
            onClick={(event) => {
              if (event.target === event.currentTarget) onClear();
            }}
          >
            <defs>
              <pattern
                id={pattern}
                patternUnits="userSpaceOnUse"
                width={6}
                height={6}
                patternTransform="rotate(45)"
              >
                <rect
                  width={2}
                  height={6}
                  fill={dark ? "#ffffff" : "#000000"}
                  fillOpacity={dark ? 0.4 : 0.15}
                />
              </pattern>
            </defs>
            {drawing.nodes.map(({ node, path, hit, start, end, value }) => (
              <g
                key={node.key}
                data-node-key={node.key}
                data-node-kind={node.kind}
                data-amount={value}
                data-angle={end - start}
                opacity={active && active.key !== node.key ? 0.3 : 1}
              >
                <path
                  className="report-category-segment"
                  d={path}
                  fill={colors.get(node.key)}
                />
                {node.kind === "event" &&
                  node.events[0]!.kind === "history" && (
                    <path
                      d={path}
                      fill={`url(#${pattern})`}
                      pointerEvents="none"
                    />
                  )}
                <path
                  className="report-category-hit"
                  d={hit}
                  fill="transparent"
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected?.key === node.key}
                  aria-label={t("reportLabelValue", {
                    label:
                      node.kind === "event"
                        ? t("reportLabelValue", {
                            label: node.name,
                            value: DateUtils.formatDate(
                              node.events[0]!.payOnDate,
                              locale,
                              dateFormat,
                            ),
                          })
                        : node.name,
                    value: NumberUtils.formatCurrency(
                      node.amount,
                      currency,
                      locale,
                    ),
                  })}
                  onPointerEnter={(event) => {
                    if (
                      event.pointerType === "mouse" &&
                      Date.now() - lastTouch.current > 1000
                    )
                      onHover(node.key);
                  }}
                  onPointerLeave={() => onHover(null)}
                  onFocus={() => onHover(node.key)}
                  onBlur={() => onHover(null)}
                  onPointerUp={(event) => {
                    if (event.pointerType !== "touch") return;
                    const now = Date.now();
                    lastTouch.current = now;
                    if (
                      tap.current?.key === node.key &&
                      now - tap.current.at < 400
                    ) {
                      tap.current = null;
                      onOpen(node);
                    } else tap.current = { key: node.key, at: now };
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(node);
                  }}
                  onDoubleClick={() => {
                    if (Date.now() - lastTouch.current > 1000) onOpen(node);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelect(node);
                    } else if (event.key === "Escape") onClear();
                  }}
                />
              </g>
            ))}
            {active && !empty && (
              <g className="report-category-center" role="status">
                {event && (
                  <text
                    className="report-category-center-name"
                    dy="-1.8em"
                    fontSize={nameSize}
                  >
                    {active.name}
                  </text>
                )}
                {event && status && (
                  <g className="report-category-center-status">
                    <svg
                      x={
                        -(
                          (status.length * detailSize * 0.6) / 2 +
                          detailSize * 1.2
                        )
                      }
                      y={-detailSize * 1.7}
                      width={detailSize}
                      height={detailSize}
                      viewBox={
                        event.status === "resolved"
                          ? "0 0 24 24"
                          : "0 0 512 512"
                      }
                      aria-hidden="true"
                    >
                      {event.status === "resolved" && (
                        <path
                          d="M21.801 10A10 10 0 1 1 17 3.335"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      <path
                        d={
                          event.status === "resolved"
                            ? "m9 11 3 3L22 4"
                            : "M416 128L192 384l-96-96"
                        }
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={event.status === "resolved" ? 2 : 32}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <text dy="-0.8em" fontSize={detailSize}>
                      {status}
                    </text>
                  </g>
                )}
                <text
                  className={
                    event
                      ? "report-category-center-detail report-category-center-date"
                      : "report-category-center-name"
                  }
                  dy={event && status ? "0.5em" : "-0.5em"}
                  fontSize={event ? valueSize : nameSize}
                >
                  {event
                    ? categoryEventDate(event.payOnDate, locale)
                    : active.name}
                </text>
                <text
                  className="report-category-center-detail"
                  dy={event && status ? "2em" : "1em"}
                  fontSize={valueSize}
                >
                  {NumberUtils.formatCurrency(active.amount, currency, locale)}
                </text>
                <text
                  className="report-category-center-detail"
                  dy={event && status ? "3.5em" : "2.5em"}
                  fontSize={detailSize}
                >
                  {new Intl.NumberFormat(locale, {
                    style: "percent",
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  }).format(active.amount / report.totalAmount)}
                </text>
              </g>
            )}
          </svg>
        </div>
      </div>
      {empty && (
        <div className="report-category-empty">
          <p>
            {t(
              empty === "hidden-levels"
                ? "reportCategoryHidden"
                : empty === "no-visible-levels"
                  ? "reportCategoryNoLevels"
                  : empty === "zero-amount"
                    ? "reportCategoryZero"
                    : "reportCategoryEmpty",
            )}
          </p>
        </div>
      )}
      <p className="report-category-help" id={help}>
        {t("reportCategoryKeyboardHelp")}
      </p>
    </div>
  );
}
