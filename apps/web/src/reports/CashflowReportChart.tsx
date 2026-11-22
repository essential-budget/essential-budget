import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  defaultAccountColor,
  type CashflowReport,
} from "@essential-budget/platform";
import { checkmarkOutline, checkmarkCircleOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import {
  cashflowGeometry,
  cashflowPeriodLabel,
  cashflowTooltipLeft,
} from "./cashflow-geometry.js";
import { reportAmountLabel } from "./chart-amount.js";
import { cashflowColors } from "./cashflow-chart.js";
import { useReportMobile } from "./useReportMobile.js";
import "./CashflowReport.scss";

type Node = CashflowReport["nodes"][number];
function Details({
  center,
  width,
  mobile,
  children,
}: {
  center: number;
  width: number;
  mobile: boolean;
  children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  useLayoutEffect(() => {
    const measure = () =>
      setMeasured(element.current!.getBoundingClientRect().width);
    const observer = new ResizeObserver(measure);
    observer.observe(element.current!);
    measure();
    return () => observer.disconnect();
  }, [children]);
  const left = cashflowTooltipLeft(center, measured, width, mobile);
  return (
    <div
      ref={element}
      role="tooltip"
      className={`report-cashflow-tooltip${mobile ? " report-cashflow-tooltip-mobile" : ""}`}
      style={{ left, maxWidth: Math.max(0, width - 16) }}
    >
      {children}
    </div>
  );
}

export function CashflowReportChart({
  dateFormat = "medium",
  report,
  normalize,
  showTrend,
  currency,
  locale,
  dark,
  fontScale,
  zoom,
  selected,
  hovered,
  onSelect,
  onHover,
  onOpen,
  onScrollContainer,
}: {
  dateFormat?: DateStyle;
  report: CashflowReport;
  normalize: boolean;
  showTrend: boolean;
  currency: string;
  locale: string;
  dark: boolean;
  fontScale: number;
  zoom: number;
  selected: Node | null;
  hovered: Node | null;
  onSelect(key: string | null): void;
  onHover(key: string | null): void;
  onOpen(key: string): void;
  onScrollContainer(node: HTMLDivElement | null): void;
}) {
  const { t } = useTranslation();
  const mobile = useReportMobile();
  const root = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    axis = useRef<SVGSVGElement>(null),
    scroll = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [axisWidth, setAxisWidth] = useState(70),
    [scrollPosition, setScrollPosition] = useState({ top: 0, left: 0 });
  const [tooltip, setTooltip] = useState<{
    key: string;
    barKey: string;
  } | null>(null);
  const [aggregate, setAggregate] = useState(false);
  const keyboardFocus = useRef<string | null>(null),
    pointerFocus = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null),
    lastTouch = useRef(0),
    tap = useRef<{ key: string; at: number } | null>(null);
  const prefix = useId().replaceAll(":", ""),
    help = useId();
  const fontSize = Math.round(13 * fontScale),
    reserved = normalize ? 16 : axisWidth;
  const netColor = defaultAccountColor(1, dark);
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
    };
    const schedule = () => {
      if (closed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule),
      appearance = new MutationObserver(schedule);
    observer.observe(element);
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
  }, [fontScale]);
  const drawing = useMemo(
    () =>
      cashflowGeometry({
        report,
        normalize,
        width: size.width,
        height: size.height,
        axisWidth: reserved,
      }),
    [report, normalize, size, reserved],
  );
  useLayoutEffect(() => {
    if (normalize) return;
    let measured = 70;
    axis.current!.querySelectorAll<SVGTextElement>("text").forEach((text) => {
      measured = Math.max(measured, Math.ceil(text.getBBox().width) + 15);
    });
    setAxisWidth(measured);
  }, [normalize, drawing, currency, locale, fontSize]);
  useEffect(() => {
    keyboardFocus.current = null;
    setTooltip(null);
    onHover(null);
  }, [report, onHover]);
  useEffect(() => {
    setAggregate(false);
    tap.current = null;
    touchStart.current = null;
  }, [
    report.period,
    report.navigation.range.start,
    report.navigation.range.end,
  ]);
  useEffect(() => {
    const node = selected ?? hovered,
      container = scroll.current;
    if (!node || !container) return;
    const target = drawing.groups
      .flatMap((group) => [group.income, group.expense])
      .find((bar) =>
        bar.segments.some(
          ({ segment }) =>
            segment.kind === "event" && node.events.includes(segment.row),
        ),
      );
    if (!target) return;
    const left = target.x * zoom,
      right = (target.x + target.width) * zoom;
    if (
      left < container.scrollLeft ||
      right > container.scrollLeft + container.clientWidth
    )
      container.scrollTo({
        left: Math.max(0, (left + right - container.clientWidth) / 2),
        behavior: "smooth",
      });
  }, [selected, hovered, drawing, zoom]);
  const selectedEvent = selected?.kind === "event" ? selected : null;
  const pointed = tooltip
    ? drawing.groups.flatMap((group) =>
        [group.income, group.expense].flatMap((bar) =>
          bar.key === tooltip.barKey
            ? bar.segments
                .filter(({ segment }) => segment.key === tooltip.key)
                .map(({ segment }) => ({ group, bar, segment }))
            : [],
        ),
      )[0]
    : null;
  const binLabel = (bin: CashflowReport["bins"][number]) =>
    bin.weekNumber === null
      ? cashflowPeriodLabel(bin, report.period, locale)
      : t("reportWeek", { count: bin.weekNumber });
  const open = (
    segment: ReturnType<
      typeof cashflowGeometry
    >["groups"][number]["income"]["segments"][number]["segment"],
  ) => {
    if (segment.kind === "aggregate") {
      onSelect(null);
      setAggregate(true);
    } else onOpen(segment.key);
  };
  return (
    <div
      ref={root}
      className="report-cashflow-chart"
      style={{ fontSize: Math.round(14 * fontScale) }}
    >
      <svg
        ref={axis}
        className="report-cashflow-axis"
        width={reserved}
        height={size.height}
        aria-hidden="true"
      >
        {!normalize &&
          drawing.ticks.map((tick, index) => (
            <text
              key={tick}
              x={axisWidth - 15}
              y={
                (30.5 + drawing.tickPositions[index]!) * zoom -
                scrollPosition.top
              }
              dy=".32em"
              textAnchor="end"
              fontSize={fontSize}
            >
              {reportAmountLabel(Math.round(tick), currency, locale, true)}
            </text>
          ))}
      </svg>
      <div
        ref={attach}
        className="report-cashflow-scroll"
        onScroll={(event) => {
          setScrollPosition({
            top: event.currentTarget.scrollTop,
            left: event.currentTarget.scrollLeft,
          });
          if (!keyboardFocus.current) {
            setTooltip(null);
            onHover(null);
          }
        }}
      >
        <svg
          ref={svg}
          width={drawing.width * zoom}
          height={size.height * zoom}
          viewBox={`0 0 ${drawing.width} ${size.height || 1}`}
          role="group"
          aria-label={t("reportCashflowBars")}
          aria-describedby={help}
          onClick={() => {
            onSelect(null);
            setTooltip(null);
          }}
        >
          <defs>
            <pattern
              id={`${prefix}-history`}
              patternUnits="userSpaceOnUse"
              width={6}
              height={6}
              patternTransform="rotate(45)"
            >
              <rect
                width={2}
                height={6}
                fill={dark ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.15)"}
              />
            </pattern>
          </defs>
          {size.width > 0 && size.height > 0 && (
            <g transform="translate(0,30)">
              <g className="report-cashflow-grid">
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
              <line
                className="report-cashflow-baseline"
                x1={0}
                x2={drawing.innerWidth}
                y1={drawing.baseline}
                y2={drawing.baseline}
              />
              {drawing.groups.map((group, index) => (
                <g key={group.bin.key} data-period-key={group.bin.key}>
                  {[group.income, group.expense].map((bar) => {
                    const clip = `${prefix}-${index}-${bar.direction}`,
                      color =
                        bar.direction === "income"
                          ? cashflowColors.income
                          : cashflowColors.expense;
                    return (
                      <g key={bar.direction} data-bar-direction={bar.direction}>
                        <defs>
                          <clipPath id={clip}>
                            <path
                              d={bar.clip}
                              transform={`translate(${bar.x},${bar.y})`}
                            />
                          </clipPath>
                        </defs>
                        {bar.value === 0 && (
                          <rect
                            className="report-cashflow-placeholder"
                            x={bar.x}
                            y={drawing.baseline - 8}
                            width={bar.width}
                            height={8}
                            rx={2}
                          />
                        )}
                        <g clipPath={`url(#${clip})`}>
                          {bar.segments.map(
                            ({ segment, y, height }, segmentIndex) => {
                              const isEvent = segment.kind === "event",
                                highlight =
                                  !isEvent ||
                                  (!selectedEvent && !hovered) ||
                                  selectedEvent?.events.includes(segment.row) ||
                                  hovered?.events.includes(segment.row);
                              return (
                                <g
                                  key={segment.key}
                                  data-segment-key={segment.key}
                                  data-segment-kind={segment.kind}
                                >
                                  <rect
                                    className="report-cashflow-segment"
                                    x={bar.x}
                                    y={y}
                                    width={bar.width}
                                    height={height}
                                    fill={color}
                                    opacity={highlight ? 1 : 0.3}
                                  />
                                  {isEvent &&
                                    segment.row.kind === "history" && (
                                      <rect
                                        className="report-cashflow-history"
                                        x={bar.x}
                                        y={y}
                                        width={bar.width}
                                        height={height}
                                        fill={`url(#${prefix}-history)`}
                                        opacity={highlight ? 1 : 0.3}
                                      />
                                    )}
                                  {segmentIndex > 0 && (
                                    <line
                                      className="report-cashflow-separator"
                                      x1={bar.x - 1}
                                      x2={bar.x + bar.width + 1}
                                      y1={y + height}
                                      y2={y + height}
                                    />
                                  )}
                                  {height > 0 && (
                                    <rect
                                      className="report-cashflow-hit"
                                      x={bar.x}
                                      y={y}
                                      width={bar.width}
                                      height={height}
                                      fill="transparent"
                                      tabIndex={0}
                                      role="button"
                                      aria-pressed={
                                        isEvent &&
                                        Boolean(
                                          selected?.events.includes(
                                            segment.row,
                                          ),
                                        )
                                      }
                                      aria-label={
                                        isEvent
                                          ? t("reportBillLabel", {
                                              name: segment.row.name,
                                              date: DateUtils.formatDate(
                                                segment.row.payOnDate,
                                                locale,
                                                dateFormat,
                                              ),
                                              amount:
                                                NumberUtils.formatCurrency(
                                                  segment.amount,
                                                  currency,
                                                  locale,
                                                ),
                                            })
                                          : t("reportLabelValue", {
                                              label: t("reportSeriesPeriod", {
                                                label: t(
                                                  bar.direction === "income"
                                                    ? "reportCashflowIncome"
                                                    : "reportCashflowExpense",
                                                ),
                                                period: binLabel(group.bin),
                                              }),
                                              value: t("reportAmountAndCount", {
                                                amount:
                                                  NumberUtils.formatCurrency(
                                                    segment.amount,
                                                    currency,
                                                    locale,
                                                  ),
                                                events: t("reportEventCount", {
                                                  count: segment.eventCount,
                                                }),
                                              }),
                                            })
                                      }
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onSelect(
                                          isEvent &&
                                            selected?.id !== segment.key
                                            ? segment.key
                                            : null,
                                        );
                                      }}
                                      onDoubleClick={() => {
                                        if (
                                          Date.now() - lastTouch.current >
                                          1000
                                        )
                                          open(segment);
                                      }}
                                      onPointerDown={(event) => {
                                        pointerFocus.current = true;
                                        keyboardFocus.current = null;
                                        if (event.pointerType === "touch")
                                          touchStart.current = {
                                            x: event.clientX,
                                            y: event.clientY,
                                          };
                                      }}
                                      onPointerCancel={() => {
                                        pointerFocus.current = false;
                                        touchStart.current = null;
                                        tap.current = null;
                                      }}
                                      onPointerUp={(event) => {
                                        pointerFocus.current = false;
                                        if (event.pointerType !== "touch")
                                          return;
                                        const now = Date.now(),
                                          origin = touchStart.current;
                                        lastTouch.current = now;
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
                                          tap.current?.key === segment.key &&
                                          now - tap.current.at < 400
                                        ) {
                                          tap.current = null;
                                          open(segment);
                                        } else
                                          tap.current = {
                                            key: segment.key,
                                            at: now,
                                          };
                                      }}
                                      onPointerEnter={(event) => {
                                        if (
                                          event.pointerType === "mouse" &&
                                          Date.now() - lastTouch.current > 1000
                                        ) {
                                          onHover(isEvent ? segment.key : null);
                                          setTooltip({
                                            key: segment.key,
                                            barKey: bar.key,
                                          });
                                        }
                                      }}
                                      onPointerLeave={() => {
                                        if (
                                          keyboardFocus.current === segment.key
                                        )
                                          return;
                                        onHover(null);
                                        setTooltip(null);
                                      }}
                                      onFocus={() => {
                                        keyboardFocus.current =
                                          pointerFocus.current
                                            ? null
                                            : segment.key;
                                        onHover(isEvent ? segment.key : null);
                                        setTooltip({
                                          key: segment.key,
                                          barKey: bar.key,
                                        });
                                      }}
                                      onBlur={() => {
                                        keyboardFocus.current = null;
                                        onHover(null);
                                        setTooltip(null);
                                      }}
                                      onKeyDown={(event) => {
                                        if (
                                          event.key === "Enter" ||
                                          event.key === " "
                                        ) {
                                          event.preventDefault();
                                          if (!isEvent) open(segment);
                                          else
                                            onSelect(
                                              selected?.id === segment.key
                                                ? null
                                                : segment.key,
                                            );
                                        } else if (event.key === "Escape") {
                                          onSelect(null);
                                          onHover(null);
                                          keyboardFocus.current = null;
                                          setTooltip(null);
                                        } else if (
                                          [
                                            "ArrowLeft",
                                            "ArrowRight",
                                            "Home",
                                            "End",
                                          ].includes(event.key)
                                        ) {
                                          event.preventDefault();
                                          const targets = [
                                              ...svg.current!.querySelectorAll<SVGRectElement>(
                                                ".report-cashflow-hit",
                                              ),
                                            ],
                                            current = targets.indexOf(
                                              event.currentTarget,
                                            );
                                          const next =
                                            event.key === "Home"
                                              ? 0
                                              : event.key === "End"
                                                ? targets.length - 1
                                                : Math.max(
                                                    0,
                                                    Math.min(
                                                      targets.length - 1,
                                                      current +
                                                        (event.key ===
                                                        "ArrowLeft"
                                                          ? -1
                                                          : 1),
                                                    ),
                                                  );
                                          targets[next]!.focus();
                                        }
                                      }}
                                    />
                                  )}
                                </g>
                              );
                            },
                          )}
                        </g>
                        <text
                          className="report-cashflow-amount"
                          x={bar.x + bar.width / 2}
                          y={bar.y - 20}
                          textAnchor="middle"
                          fontSize={fontSize}
                        >
                          {bar.amount > 0
                            ? reportAmountLabel(bar.amount, currency, locale)
                            : ""}
                        </text>
                        <text
                          className="report-cashflow-count"
                          x={bar.x + bar.width / 2}
                          y={bar.y - 6}
                          textAnchor="middle"
                          fontSize={fontSize * 0.85}
                        >
                          {(bar.direction === "income"
                            ? group.bin.incomeEvents
                            : group.bin.expenseEvents
                          ).length > 0
                            ? t("reportEventCount", {
                                count: (bar.direction === "income"
                                  ? group.bin.incomeEvents
                                  : group.bin.expenseEvents
                                ).length,
                              })
                            : ""}
                        </text>
                      </g>
                    );
                  })}
                  <text
                    className="report-cashflow-net-label"
                    x={group.center}
                    y={drawing.baseline + 16}
                    textAnchor="middle"
                    fontSize={fontSize}
                    fill={
                      group.bin.net >= 0
                        ? cashflowColors.income
                        : cashflowColors.expense
                    }
                  >
                    {group.bin.net === 0
                      ? ""
                      : group.bin.net > 0
                        ? t("reportPositiveAmount", {
                            amount: reportAmountLabel(
                              group.bin.net,
                              currency,
                              locale,
                            ),
                          })
                        : reportAmountLabel(group.bin.net, currency, locale)}
                  </text>
                  <line
                    className="report-cashflow-tick"
                    x1={group.center}
                    x2={group.center}
                    y1={drawing.xAxisY}
                    y2={drawing.xAxisY + 6}
                  />
                  <text
                    className="report-cashflow-date"
                    x={0}
                    y={9}
                    dx="-.8em"
                    dy=".15em"
                    transform={`translate(${group.center},${drawing.xAxisY}) rotate(-45)`}
                    textAnchor="end"
                    fontSize={fontSize}
                  >
                    {binLabel(group.bin)}
                  </text>
                </g>
              ))}
              {showTrend && (
                <g className="report-cashflow-trend">
                  <path
                    d={drawing.trend ?? undefined}
                    fill="none"
                    stroke={netColor}
                    strokeWidth={3}
                    style={{ filter: `drop-shadow(0 2px 4px ${netColor}4D)` }}
                  />
                  {drawing.groups.map((group) => (
                    <circle
                      key={group.bin.key}
                      cx={group.center}
                      cy={group.netY}
                      r={4}
                      fill={
                        group.bin.net >= 0 ? netColor : cashflowColors.expense
                      }
                      stroke="var(--ion-background-color)"
                      strokeWidth={2}
                    />
                  ))}
                </g>
              )}
            </g>
          )}
        </svg>
      </div>
      {pointed && (
        <Details
          center={
            reserved +
            (pointed.bar.x + pointed.bar.width / 2) * zoom -
            scrollPosition.left
          }
          width={size.width}
          mobile={mobile}
        >
          <strong>
            {pointed.segment.kind === "event"
              ? pointed.segment.row.name
              : t("reportSeriesPeriod", {
                  label: t(
                    pointed.bar.direction === "income"
                      ? "reportCashflowIncome"
                      : "reportCashflowExpense",
                  ),
                  period: binLabel(pointed.group.bin),
                })}
            {pointed.segment.kind === "event" &&
              (pointed.segment.row.status === "resolved" ||
                pointed.segment.row.status === "pending") && (
                <span
                  aria-label={t(
                    pointed.segment.row.status === "resolved"
                      ? "historyResolved"
                      : "plannerPaid",
                  )}
                >
                  <Icon
                    ionIcon={
                      pointed.segment.row.status === "resolved"
                        ? checkmarkCircleOutline
                        : checkmarkOutline
                    }
                    size="1em"
                  />
                </span>
              )}
          </strong>
          <div>
            {pointed.segment.kind === "event" && (
              <span>
                {DateUtils.formatDate(
                  pointed.segment.row.payOnDate,
                  locale,
                  dateFormat,
                )}
              </span>
            )}
            <b
              style={{
                color:
                  pointed.bar.direction === "income"
                    ? cashflowColors.income
                    : cashflowColors.expense,
              }}
            >
              {NumberUtils.formatCurrency(
                pointed.segment.amount,
                currency,
                locale,
              )}
            </b>
            <span>
              {pointed.segment.kind === "aggregate"
                ? t("reportEventCount", { count: pointed.segment.eventCount })
                : new Intl.NumberFormat(locale, {
                    style: "percent",
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  }).format(
                    pointed.bar.amount > 0
                      ? pointed.segment.amount / pointed.bar.amount
                      : 0,
                  )}
            </span>
          </div>
        </Details>
      )}
      {report.income === 0 && report.expense === 0 && (
        <div className="report-cashflow-empty">
          <p>{t("reportCashflowEmpty")}</p>
        </div>
      )}
      <p id={help} className="report-cashflow-help">
        {t("reportCashflowKeyboardHelp")}
      </p>
      <StandardModalLayout
        isOpen={aggregate}
        onClose={() => setAggregate(false)}
        title={t("reportAggregateView")}
      >
        <div className="report-cashflow-aggregate">
          <p>{t("reportAggregateExplanation")}</p>
          <p>{t("reportAggregateDensity")}</p>
          <p>{t("reportAggregateEdit")}</p>
        </div>
      </StandardModalLayout>
    </div>
  );
}
