import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  type SankeyReport,
  type SavedChartPreferences,
} from "@essential-budget/platform";
import {
  sankeyChartColors,
  sankeyDrawingSettings,
  sankeyNodeLabel,
} from "./sankey-chart.js";
import { sankeyGeometry } from "./sankey-geometry.js";
import { sankeyHighlights, sankeyHistoryNode } from "./sankey-selection.js";
import { useReportMobile } from "./useReportMobile.js";
import "./SankeyReport.scss";

type Group = SankeyReport["legend"][number];
type Preferences = NonNullable<
  Extract<SavedChartPreferences, { version: 1 }>["sankey"]
>;

export function SankeyReportChart({
  report,
  preferences,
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
  report: SankeyReport;
  preferences: Preferences;
  currency: string;
  locale: string;
  dark: boolean;
  fontScale: number;
  zoom: number;
  selected: Group | null;
  hovered: Group | null;
  onSelect(key: string | null): void;
  onHover(key: string | null): void;
  onOpen(node: Group): void;
  onScrollContainer(node: HTMLDivElement | null): void;
}) {
  const { t } = useTranslation();
  const mobile = useReportMobile();
  const root = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    labels = useRef<SVGGElement>(null),
    scroll = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [labelWidth, setLabelWidth] = useState(0);
  const prefix = useId().replaceAll(":", ""),
    help = useId();
  const settings = useMemo(
    () => sankeyDrawingSettings(preferences, fontScale, mobile),
    [preferences, fontScale, mobile],
  );
  const colors = useMemo(() => sankeyChartColors(report), [report]);
  const drawing = useMemo(
    () => sankeyGeometry(report, settings, size.height, labelWidth),
    [report, settings, size.height, labelWidth],
  );
  const nodes = useMemo(
    () => new Map(drawing.nodes.map((node) => [node.original.key, node])),
    [drawing],
  );
  const text = useMemo(
    () =>
      new Map(
        drawing.nodes.map((node) => [
          node.original.key,
          sankeyNodeLabel(
            node.original,
            report,
            settings,
            currency,
            locale,
            node.depthTotal,
          ),
        ]),
      ),
    [drawing, report, settings, currency, locale],
  );
  const highlighted = useMemo(
    () => sankeyHighlights(report, selected?.key ?? hovered?.key ?? null),
    [report, selected, hovered],
  );
  const width = Math.max(size.width, drawing.width),
    height = Math.max(size.height, drawing.height);
  const tap = useRef<{ key: string; at: number } | null>(null),
    lastTouch = useRef(0),
    touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      scroll.current = node;
      onScrollContainer(node);
    },
    [onScrollContainer],
  );

  useLayoutEffect(() => {
    let closed = false,
      frame = 0;
    const measure = () => {
      if (closed) return;
      const bounds = root.current!.getBoundingClientRect();
      setSize((old) =>
        old.width === bounds.width && old.height === bounds.height
          ? old
          : { width: bounds.width, height: bounds.height },
      );
      let maximum = 0;
      labels
        .current!.querySelectorAll<SVGTextElement>("text")
        .forEach((label) => {
          maximum = Math.max(maximum, label.getComputedTextLength());
        });
      setLabelWidth(maximum);
    };
    const schedule = () => {
      if (closed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule),
      appearance = new MutationObserver(schedule);
    observer.observe(root.current!);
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
  }, [report, settings, currency, locale]);
  useEffect(() => {
    tap.current = null;
    touchOrigin.current = null;
    onHover(null);
  }, [report, onHover]);
  useEffect(() => {
    if (!selected || !scroll.current) return;
    const node = nodes.get(selected.key),
      container = scroll.current;
    if (!node) return;
    const left = (drawing.margin.left + node.x) * zoom,
      top = (drawing.margin.top + node.y) * zoom;
    if (
      left < container.scrollLeft ||
      left + node.width * zoom > container.scrollLeft + container.clientWidth ||
      top < container.scrollTop ||
      top + node.height * zoom > container.scrollTop + container.clientHeight
    )
      container.scrollTo({
        left: Math.max(
          0,
          left + (node.width * zoom - container.clientWidth) / 2,
        ),
        top: Math.max(
          0,
          top + (node.height * zoom - container.clientHeight) / 2,
        ),
        behavior: "smooth",
      });
  }, [selected, nodes, drawing.margin, zoom]);

  const select = (node: Group) =>
    onSelect(selected?.key === node.key ? null : node.key);
  const pointerUp = (event: PointerEvent<SVGElement>, node: Group) => {
    if (event.pointerType !== "touch") return;
    const now = Date.now(),
      origin = touchOrigin.current;
    lastTouch.current = now;
    touchOrigin.current = null;
    if (
      !origin ||
      Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 8
    ) {
      tap.current = null;
      return;
    }
    if (tap.current?.key === node.key && now - tap.current.at < 400) {
      tap.current = null;
      onOpen(node);
    } else tap.current = { key: node.key, at: now };
  };
  const keyboard = (event: KeyboardEvent<SVGElement>, node: Group) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(node);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onSelect(null);
      onHover(null);
    } else if (
      [
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ].includes(event.key)
    ) {
      event.preventDefault();
      const targets = [
          ...svg.current!.querySelectorAll<SVGElement>(
            ".report-sankey-node-hit",
          ),
        ],
        current = targets.indexOf(event.currentTarget);
      const index =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? targets.length - 1
            : Math.max(
                0,
                Math.min(
                  targets.length - 1,
                  current +
                    (event.key === "ArrowLeft" || event.key === "ArrowUp"
                      ? -1
                      : 1),
                ),
              );
      targets[index]?.focus();
    }
  };
  const interaction = (node: Group) => ({
    tabIndex: 0,
    role: "button",
    "aria-pressed": selected?.key === node.key,
    onClick: (event: MouseEvent<SVGElement>) => {
      event.stopPropagation();
      select(node);
    },
    onDoubleClick: (event: MouseEvent<SVGElement>) => {
      event.stopPropagation();
      if (Date.now() - lastTouch.current > 1000) onOpen(node);
    },
    onPointerEnter: (event: PointerEvent<SVGElement>) => {
      if (
        event.pointerType === "mouse" &&
        Date.now() - lastTouch.current > 1000
      )
        onHover(node.key);
    },
    onPointerLeave: () => onHover(null),
    onFocus: () => onHover(node.key),
    onBlur: () => onHover(null),
    onPointerDown: (event: PointerEvent<SVGElement>) => {
      if (event.pointerType === "touch")
        touchOrigin.current = { x: event.clientX, y: event.clientY };
    },
    onPointerCancel: () => {
      touchOrigin.current = null;
      tap.current = null;
    },
    onPointerUp: (event: PointerEvent<SVGElement>) => pointerUp(event, node),
    onKeyDown: (event: KeyboardEvent<SVGElement>) => keyboard(event, node),
  });
  return (
    <div ref={root} className="report-sankey-chart">
      <div ref={attach} className="report-sankey-scroll">
        <svg
          ref={svg}
          width={width * zoom}
          height={height * zoom}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={t("reportSankey")}
          aria-describedby={help}
          onClick={() => onSelect(null)}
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
            {drawing.links.map((link, index) => (
              <linearGradient
                key={link.original.key}
                id={`${prefix}-link-${index}`}
                gradientUnits="userSpaceOnUse"
                x1={link.sourceX}
                x2={link.targetX}
              >
                <stop
                  offset="0%"
                  stopColor={colors.get(link.original.source)}
                />
                <stop
                  offset="100%"
                  stopColor={colors.get(link.original.target)}
                />
              </linearGradient>
            ))}
          </defs>
          <g
            ref={labels}
            className="report-sankey-measure"
            aria-hidden="true"
            fontSize={drawing.fontSize}
          >
            {drawing.nodes
              .filter((node) => node.original.kind === "entity")
              .map((node) => (
                <text key={node.original.key}>
                  {text.get(node.original.key)}
                </text>
              ))}
          </g>
          {size.width > 0 && size.height > 0 && (
            <g
              transform={`translate(${drawing.margin.left},${drawing.margin.top})`}
            >
              <g className="report-sankey-links">
                {drawing.links.map((link, index) => {
                  const source = nodes.get(link.original.source)!.original,
                    target = nodes.get(link.original.target)!.original;
                  return (
                    <path
                      key={link.original.key}
                      data-link-key={link.original.key}
                      data-link-amount={link.original.amount}
                      d={link.path}
                      stroke={`url(#${prefix}-link-${index})`}
                      strokeWidth={link.width}
                      fill="none"
                      opacity={
                        highlighted
                          ? highlighted.links.has(link.original.key)
                            ? 0.85
                            : 0.2
                          : sankeyHistoryNode(source) ||
                              sankeyHistoryNode(target)
                            ? 0.4
                            : 0.6
                      }
                      {...(source.kind === "entity"
                        ? interaction(source.group)
                        : {})}
                      aria-label={
                        source.kind === "entity"
                          ? t("reportLabelValue", {
                              label: source.group.name,
                              value: NumberUtils.formatCurrency(
                                link.original.amount,
                                currency,
                                locale,
                              ),
                            })
                          : undefined
                      }
                    />
                  );
                })}
              </g>
              <g className="report-sankey-nodes">
                {drawing.nodes.map((node) => {
                  if (node.original.kind === "junction") return null;
                  const original = node.original,
                    active =
                      !highlighted || highlighted.nodes.has(original.key);
                  return (
                    <g
                      key={original.key}
                      data-node-key={original.key}
                      data-node-kind={original.group.kind}
                      data-node-amount={original.amount}
                    >
                      <rect
                        className="report-sankey-node-hit"
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        rx={4}
                        ry={4}
                        fill={colors.get(original.key)}
                        opacity={active ? 1 : 0.3}
                        {...interaction(original.group)}
                        aria-label={t("reportLabelValue", {
                          label: text.get(original.key)!,
                          value: NumberUtils.formatCurrency(
                            original.amount,
                            currency,
                            locale,
                          ),
                        })}
                      />
                      {sankeyHistoryNode(original) && (
                        <rect
                          className="report-sankey-history"
                          x={node.x}
                          y={node.y}
                          width={node.width}
                          height={node.height}
                          rx={4}
                          ry={4}
                          fill={`url(#${prefix}-history)`}
                        />
                      )}
                    </g>
                  );
                })}
              </g>
              <g className="report-sankey-labels" fontSize={drawing.fontSize}>
                {drawing.nodes
                  .filter((node) => node.showLabel)
                  .map((node) => (
                    <text
                      key={node.original.key}
                      x={node.labelX}
                      y={node.labelY}
                      dy=".35em"
                      textAnchor="start"
                    >
                      {text.get(node.original.key)}
                    </text>
                  ))}
              </g>
            </g>
          )}
        </svg>
      </div>
      {report.emptyReason && (
        <div className="report-sankey-empty">
          <p>
            {t(
              report.emptyReason === "hidden-levels"
                ? "reportCategoryHidden"
                : report.emptyReason === "no-visible-levels"
                  ? "reportSankeyNoLevels"
                  : report.emptyReason === "zero-amount"
                    ? "reportCategoryZero"
                    : "reportCashflowEmpty",
            )}
          </p>
        </div>
      )}
      <p id={help} className="report-sankey-help">
        {t("reportSankeyKeyboardHelp")}
      </p>
    </div>
  );
}
