import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { select } from "d3-selection";
import "d3-transition";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  type UnresolvedReport,
} from "@essential-budget/platform";
import { checkmarkOutline, checkmarkCircleOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { ReportTooltip } from "./ReportTooltip.js";
import {
  unresolvedAmountLabel,
  unresolvedBarLabel,
  unresolvedColors,
  unresolvedGeometry,
  unresolvedJaggedPath,
} from "./unresolved-chart.js";
import "./UnresolvedReport.scss";

export function UnresolvedReportChart({
  dateFormat = "medium",
  report,
  normalize,
  current,
  fontScale,
  zoom,
  currency,
  locale,
  selected,
  hovered,
  onSelect,
  onHover,
  onOpen,
  onScrollContainer,
}: {
  dateFormat?: DateStyle;
  report: UnresolvedReport;
  normalize: boolean;
  current: boolean;
  fontScale: number;
  zoom: number;
  currency: string;
  locale: string;
  selected: string | null;
  hovered: string | null;
  onSelect(key: string | null): void;
  onHover(key: string | null): void;
  onOpen(key: string): void;
  onScrollContainer(node: HTMLDivElement | null): void;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    scroll = useRef<HTMLDivElement | null>(null),
    axis = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [measurements, setMeasurements] = useState({
    longestWidth: 0,
    longestHeight: 0,
    firstWidth: 0,
  });
  const [axisWidth, setAxisWidth] = useState(50);
  const [scrollTop, setScrollTop] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [tooltip, setTooltip] = useState<{
    key: string;
    x: number;
    y: number;
  } | null>(null);
  const pointerFrame = useRef(0),
    animated = useRef(false),
    lastTouch = useRef(0),
    tap = useRef<{ key: string; at: number } | null>(null);
  const prefix = useId().replaceAll(":", ""),
    help = useId();
  const fontSize = Math.round(13 * fontScale),
    mobile = size.width < 768;
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      scroll.current = node;
      onScrollContainer(node);
    },
    [onScrollContainer],
  );
  useLayoutEffect(() => {
    const element = root.current!;
    let closed = false,
      frame = 0;
    const measure = () => {
      if (closed) return;
      const bounds = element.getBoundingClientRect();
      setSize((old) =>
        old.width === bounds.width && old.height === bounds.height
          ? old
          : { width: bounds.width, height: bounds.height },
      );
      let longestWidth = 0,
        longestHeight = 0,
        firstWidth = 0;
      svg
        .current!.querySelectorAll<SVGTextElement>(".report-unresolved-measure")
        .forEach((text, index) => {
          const box = text.getBBox();
          if (index === 0) firstWidth = box.width;
          longestWidth = Math.max(longestWidth, box.width);
          longestHeight = Math.max(longestHeight, box.height);
        });
      setMeasurements((old) =>
        old.longestWidth === longestWidth &&
        old.longestHeight === longestHeight &&
        old.firstWidth === firstWidth
          ? old
          : { longestWidth, longestHeight, firstWidth },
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
      cancelAnimationFrame(pointerFrame.current);
      observer.disconnect();
      appearance.disconnect();
      document.fonts.removeEventListener?.("loadingdone", schedule);
    };
  }, [report.bills, fontSize, mobile]);
  const drawing = useMemo(
    () =>
      unresolvedGeometry({
        bills: report.bills,
        normalize,
        width: size.width,
        height: size.height,
        axisWidth: normalize ? 0 : axisWidth,
        fontSize,
        ...measurements,
      }),
    [report.bills, normalize, size, axisWidth, fontSize, measurements],
  );
  useLayoutEffect(() => {
    if (normalize) return;
    let width = 50;
    axis.current!.querySelectorAll<SVGTextElement>("text").forEach((text) => {
      width = Math.max(width, Math.ceil(text.getBBox().width) + 21);
    });
    setAxisWidth(width);
  }, [normalize, drawing, currency, locale, fontSize]);
  useLayoutEffect(() => {
    if (size.width <= 0 || size.height <= 0 || !drawing.bars.length) return;
    const bars = select(svg.current!).selectAll<SVGRectElement, unknown>(
      ".report-unresolved-bar",
    );
    bars.interrupt("unresolved");
    bars.each(function (_, index) {
      const bar = drawing.bars[index]!;
      select(this).attr("y", bar.y).attr("height", bar.height);
    });
    if (
      !animated.current &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      bars
        .attr("y", drawing.innerHeight)
        .attr("height", 0)
        .transition("unresolved")
        .duration(400)
        .delay((_, index) => index * 30)
        .attr("y", (_, index) => drawing.bars[index]!.y)
        .attr("height", (_, index) => drawing.bars[index]!.height);
    }
    animated.current = true;
    return () => {
      bars.interrupt("unresolved");
    };
  }, [drawing, size]);
  useEffect(() => {
    const key = selected ?? hovered;
    if (!key) return;
    const index = report.bills.findIndex((bill) => bill.key === key),
      bar = drawing.bars[index];
    const container = scroll.current;
    if (!bar || !container) return;
    const left = (drawing.left + bar.x) * zoom,
      right = left + bar.width * zoom;
    if (
      left < container.scrollLeft ||
      right > container.scrollLeft + container.clientWidth
    )
      container.scrollTo({
        left: Math.max(0, (left + right - container.clientWidth) / 2),
        behavior: "smooth",
      });
  }, [selected, hovered, drawing, report.bills, zoom]);
  const pointed = tooltip
    ? report.bills.find((bill) => bill.key === tooltip.key)
    : null;
  const active = selected ?? hovered;
  return (
    <div ref={root} className="report-unresolved-chart">
      <svg
        ref={axis}
        className="report-unresolved-axis"
        width={normalize ? 0 : axisWidth}
        height={size.height}
        aria-hidden="true"
      >
        {!normalize &&
          drawing.ticks.map((tick, index) => (
            <text
              key={tick}
              x={axisWidth - 15}
              y={(10.5 + drawing.tickPositions[index]!) * zoom - scrollTop}
              dy=".32em"
              textAnchor="end"
              fontSize={fontSize}
            >
              {unresolvedAmountLabel(Math.round(tick), currency, locale, true)}
            </text>
          ))}
      </svg>
      <div
        ref={attach}
        className="report-unresolved-scroll"
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
          setTooltip(null);
        }}
      >
        <svg
          ref={svg}
          width={drawing.width * zoom}
          height={size.height * zoom}
          viewBox={`0 0 ${drawing.width} ${size.height || 1}`}
          role="group"
          aria-label={t("reportUnresolvedExpenses")}
          aria-describedby={help}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onSelect(null);
              setTooltip(null);
            }
          }}
        >
          <g visibility="hidden" aria-hidden="true">
            {report.bills.map((bill) => (
              <text
                className="report-unresolved-measure"
                key={bill.key}
                fontSize={fontSize}
              >
                {unresolvedBarLabel(bill.displayName, mobile)}
              </text>
            ))}
          </g>
          {size.width > 0 && size.height > 0 && (
            <g transform={`translate(${drawing.left},10)`}>
              <g className="report-unresolved-grid">
                {drawing.gridPositions.map((y, index) => (
                  <line
                    key={index}
                    x1={0}
                    x2={drawing.innerWidth}
                    y1={y}
                    y2={y}
                  />
                ))}
              </g>
              {drawing.bars.map((bar, index) => {
                const bill = bar.bill;
                const clip = `${prefix}-bar-${index}`;
                const highlight =
                  !active ||
                  active === bill.key ||
                  active === `account:${bill.row.occurrence.accountId}`;
                return (
                  <g key={bill.key} data-bill-key={bill.key}>
                    {bar.capped && (
                      <defs>
                        <clipPath id={clip}>
                          <path
                            d={unresolvedJaggedPath(bar.width, bar.height + 6)}
                            transform={`translate(${bar.x},${bar.y})`}
                          />
                        </clipPath>
                      </defs>
                    )}
                    <rect
                      className="report-unresolved-bar"
                      x={bar.x}
                      y={bar.y}
                      width={bar.width}
                      height={bar.height}
                      rx={bar.capped ? 0 : 4}
                      fill={unresolvedColors[bill.urgency]}
                      fillOpacity={highlight ? 1 : 0.3}
                      clipPath={bar.capped ? `url(#${clip})` : undefined}
                    />
                    <text
                      className="report-unresolved-amount"
                      x={bar.x + bar.width / 2}
                      y={bar.y - 8}
                      textAnchor="middle"
                      fontSize={fontSize}
                    >
                      {unresolvedAmountLabel(bill.amount, currency, locale)}
                    </text>
                    {bill.row.occurrence.status === "pending" && (
                      <foreignObject
                        x={bar.x + bar.width / 2 - 10}
                        y={bar.y + bar.height / 2 - 10}
                        width={20}
                        height={20}
                        className="report-unresolved-paid"
                      >
                        <Icon ionIcon={checkmarkOutline} size="20px" />
                      </foreignObject>
                    )}
                    <text
                      className="report-unresolved-label"
                      x={0}
                      y={8}
                      dx="-.8em"
                      dy=".15em"
                      transform={`translate(${bar.x + bar.width / 2 + 0.5},${drawing.innerHeight + 0.5}) rotate(-45)`}
                      textAnchor="end"
                      fontSize={fontSize}
                    >
                      {unresolvedBarLabel(bill.displayName, mobile)}
                    </text>
                    <rect
                      className="report-unresolved-hit"
                      x={bar.x}
                      y={Math.min(bar.y, drawing.innerHeight - 8)}
                      width={bar.width}
                      height={Math.max(8, bar.height)}
                      fill="transparent"
                      role="button"
                      tabIndex={0}
                      aria-pressed={selected === bill.key}
                      aria-label={t("reportBillLabel", {
                        name: bill.row.name,
                        date: DateUtils.formatDate(
                          bill.row.payOnDate,
                          locale,
                          dateFormat,
                        ),
                        amount: NumberUtils.formatCurrency(
                          bill.amount,
                          currency,
                          locale,
                        ),
                      })}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(bill.key);
                      }}
                      onDoubleClick={() => {
                        if (Date.now() - lastTouch.current > 1000)
                          onOpen(bill.key);
                      }}
                      onPointerDown={(event) => {
                        if (event.pointerType === "touch")
                          touchStart.current = {
                            x: event.clientX,
                            y: event.clientY,
                          };
                      }}
                      onPointerCancel={() => {
                        touchStart.current = null;
                        tap.current = null;
                      }}
                      onPointerUp={(event) => {
                        if (event.pointerType !== "touch") return;
                        const now = Date.now();
                        lastTouch.current = now;
                        const origin = touchStart.current;
                        touchStart.current = null;
                        if (
                          !origin ||
                          Math.hypot(
                            event.clientX - origin.x,
                            event.clientY - origin.y,
                          ) > 8
                        ) {
                          tap.current = null;
                          return;
                        }
                        if (
                          tap.current?.key === bill.key &&
                          now - tap.current.at < 400
                        ) {
                          tap.current = null;
                          onOpen(bill.key);
                        } else tap.current = { key: bill.key, at: now };
                      }}
                      onPointerEnter={(event) => {
                        if (
                          event.pointerType !== "mouse" ||
                          Date.now() - lastTouch.current <= 1000
                        )
                          return;
                        onHover(bill.key);
                        const bounds = root.current!.getBoundingClientRect();
                        setTooltip({
                          key: bill.key,
                          x: event.clientX - bounds.left,
                          y: event.clientY - bounds.top,
                        });
                      }}
                      onPointerMove={(event) => {
                        if (event.pointerType !== "mouse") return;
                        cancelAnimationFrame(pointerFrame.current);
                        const x = event.clientX,
                          y = event.clientY;
                        pointerFrame.current = requestAnimationFrame(() => {
                          const bounds = root.current!.getBoundingClientRect();
                          setTooltip({
                            key: bill.key,
                            x: x - bounds.left,
                            y: y - bounds.top,
                          });
                        });
                      }}
                      onPointerLeave={() => {
                        cancelAnimationFrame(pointerFrame.current);
                        onHover(null);
                        setTooltip(null);
                      }}
                      onFocus={(event) => {
                        const bounds = root.current!.getBoundingClientRect(),
                          box = event.currentTarget.getBoundingClientRect();
                        onHover(bill.key);
                        setTooltip({
                          key: bill.key,
                          x: box.x + box.width / 2 - bounds.left,
                          y: box.y - bounds.top,
                        });
                      }}
                      onBlur={() => {
                        onHover(null);
                        setTooltip(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelect(bill.key);
                        } else if (event.key === "Escape") {
                          onSelect(null);
                          onHover(null);
                          setTooltip(null);
                        } else if (
                          event.key === "ArrowLeft" ||
                          event.key === "ArrowRight" ||
                          event.key === "Home" ||
                          event.key === "End"
                        ) {
                          event.preventDefault();
                          const next =
                            event.key === "Home"
                              ? 0
                              : event.key === "End"
                                ? drawing.bars.length - 1
                                : Math.max(
                                    0,
                                    Math.min(
                                      drawing.bars.length - 1,
                                      index +
                                        (event.key === "ArrowLeft" ? -1 : 1),
                                    ),
                                  );
                          const targets =
                            svg.current!.querySelectorAll<SVGRectElement>(
                              ".report-unresolved-hit",
                            );
                          targets[next]!.focus();
                        }
                      }}
                    />
                  </g>
                );
              })}
            </g>
          )}
        </svg>
      </div>
      {pointed && tooltip && (
        <ReportTooltip position={tooltip} container={size}>
          <strong>{pointed.row.name}</strong>
          <p>
            {t("reportBillAmount", {
              amount: NumberUtils.formatCurrency(
                pointed.amount,
                currency,
                locale,
              ),
            })}
          </p>
          <p>
            {t("reportBillDue", {
              date: DateUtils.formatDate(
                pointed.row.payOnDate,
                locale,
                dateFormat,
              ),
            })}
          </p>
          <p>
            {pointed.daysUntil < 0
              ? t("reportDaysOverdue", { count: -pointed.daysUntil })
              : pointed.daysUntil === 0
                ? t("reportDueToday")
                : t("reportDaysUntil", { count: pointed.daysUntil })}
          </p>
          <p>{pointed.row.category.name}</p>
          {pointed.urgency === "critical" && (
            <strong>{t("reportDueSoon")}</strong>
          )}
          {pointed.urgency === "warning" && (
            <strong>{t("reportDueThisWeek")}</strong>
          )}
          {pointed.row.occurrence.status === "pending" && (
            <p>
              <Icon ionIcon={checkmarkOutline} size="1em" />
              {t("plannerPaid")}
            </p>
          )}
        </ReportTooltip>
      )}
      {!report.bills.length && (
        <div className="report-unresolved-empty" role="status">
          {current ? (
            <>
              <div>
                <Icon
                  ionIcon={checkmarkCircleOutline}
                  size={`${Math.round(48 * fontScale)}px`}
                />
                <strong>{t("reportCaughtUp")}</strong>
              </div>
              <p>{t("reportNoUpcomingExpenses")}</p>
            </>
          ) : (
            <>
              <strong>{t("reportNoScheduledExpenses")}</strong>
              <p>{t("reportTryAnotherPeriod")}</p>
            </>
          )}
        </div>
      )}
      <p className="report-unresolved-help" id={help}>
        {t("reportUnresolvedKeyboardHelp")}
      </p>
    </div>
  );
}
