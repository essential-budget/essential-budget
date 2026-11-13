import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  defaultAccountColor,
  type CashflowReport,
} from "@essential-budget/platform";
import {
  checkmarkOutline,
  chevronDownOutline,
  chevronForwardOutline,
} from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { categoryEventDate } from "./category-chart.js";
import { cashflowColors, findCashflowNode } from "./cashflow-chart.js";
import { useReportMobile } from "./useReportMobile.js";
import "./CategoryReport.scss";

type Node = CashflowReport["nodes"][number];
type Props = {
  report: Pick<CashflowReport, "nodes" | "net">;
  variant?: "bars" | "sankey";
  eventNames?: Readonly<{ income: boolean; expense: boolean }>;
  currency: string;
  locale: string;
  fontScale: number;
  dark: boolean;
  selected: Node | null;
  hovered: Node | null;
  onSelect(node: Node | null): void;
  onHover(key: string | null): void;
  onOpen(node: Node): void;
};

function Row({
  node,
  mobile,
  color,
  ...props
}: Props & { node: Node; mobile: boolean; color: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(!mobile);
  const lastTouch = useRef(0),
    tap = useRef(0),
    origin = useRef<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const selected = props.selected?.key === node.key;
  const event = node.kind === "event" ? node.events[0]! : null;
  useEffect(() => setExpanded(!mobile), [mobile]);
  useEffect(() => {
    if (props.selected && findCashflowNode(node.children, props.selected.key))
      setExpanded(true);
  }, [props.selected, node.children, mobile]);
  useEffect(() => {
    if (!selected) return;
    const frame = requestAnimationFrame(() =>
      button.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  return (
    <li
      className="report-category-row"
      data-node-kind={node.kind}
      data-node-key={node.key}
    >
      <div
        className={`report-category-row-content${selected || props.hovered?.key === node.key ? " report-category-row-active" : ""}`}
      >
        {node.children.length > 0 ? (
          <button
            type="button"
            className="report-category-expand"
            aria-expanded={expanded}
            aria-label={t(
              expanded ? "reportCollapseGroup" : "reportExpandGroup",
              { name: node.name },
            )}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon
              ionIcon={expanded ? chevronDownOutline : chevronForwardOutline}
              size="var(--category-icon-size)"
            />
          </button>
        ) : (
          <span className="report-category-expand" />
        )}
        <button
          ref={button}
          type="button"
          className="report-category-select"
          aria-pressed={selected}
          onClick={() => props.onSelect(selected ? null : node)}
          onDoubleClick={() => {
            if (Date.now() - lastTouch.current > 1000) props.onOpen(node);
          }}
          onPointerEnter={(event) => {
            if (
              event.pointerType === "mouse" &&
              Date.now() - lastTouch.current > 1000
            )
              props.onHover(node.key);
          }}
          onPointerLeave={() => props.onHover(null)}
          onFocus={() => props.onHover(node.key)}
          onBlur={() => props.onHover(null)}
          onPointerDown={(event) => {
            if (event.pointerType === "touch")
              origin.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerCancel={() => {
            origin.current = null;
            tap.current = 0;
          }}
          onPointerUp={(event) => {
            if (event.pointerType !== "touch") return;
            const now = Date.now(),
              start = origin.current;
            lastTouch.current = now;
            origin.current = null;
            if (
              !start ||
              Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8
            ) {
              tap.current = 0;
              return;
            }
            if (now - tap.current < 400) {
              tap.current = 0;
              props.onOpen(node);
            } else tap.current = now;
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
              event.preventDefault();
              setExpanded(event.key === "ArrowRight");
            } else if (event.key === "Escape") {
              props.onSelect(null);
              props.onHover(null);
            }
          }}
        >
          <span
            className={`report-category-swatch${event?.kind === "history" ? " report-category-history" : ""}`}
            style={{ backgroundColor: color }}
          />
          <span className="report-category-text">
            <span className="report-category-name" title={node.name}>
              <span className="report-category-label">
                {event
                  ? props.eventNames?.[
                      event.direction === "income" ? "income" : "expense"
                    ]
                    ? t("reportLabelValue", {
                        label: event.name,
                        value: categoryEventDate(event.payOnDate, props.locale),
                      })
                    : categoryEventDate(event.payOnDate, props.locale)
                  : node.name}
                {event &&
                  (event.status === "resolved" ||
                    event.status === "pending") && (
                    <span
                      aria-label={t(
                        event.status === "resolved"
                          ? "historyResolved"
                          : "plannerPaid",
                      )}
                    >
                      <Icon ionIcon={checkmarkOutline} size="1em" />
                    </span>
                  )}
              </span>
            </span>
            <span className="report-category-value">
              {NumberUtils.formatCurrency(
                node.amount,
                props.currency,
                props.locale,
              )}
            </span>
          </span>
        </button>
      </div>
      {expanded && node.children.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <Row
              {...props}
              node={child}
              mobile={mobile}
              color={
                child.events[0]!.direction === "income"
                  ? cashflowColors.income
                  : cashflowColors.expense
              }
              key={child.key}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function CashflowReportLegend(props: Props) {
  const { t } = useTranslation();
  const mobile = useReportMobile();
  const fontSize = Math.round(13 * props.fontScale),
    scale = fontSize / 14;
  const style = {
    fontSize,
    "--category-icon-size": `${Math.round(20 * scale)}px`,
    "--category-swatch-size": `${Math.round(14 * scale)}px`,
    "--category-icon-gap": `${Math.round(8 * scale)}px`,
  } as CSSProperties;
  return (
    <div
      className={`report-category-legend ${props.variant === "sankey" ? "report-sankey-legend" : "report-cashflow-legend"}`}
      style={style}
    >
      <div
        className="report-category-total"
        style={{ fontSize: Math.round(16 * props.fontScale) }}
      >
        <strong>{t("reportNetFlow")}</strong>
        <span
          style={{
            color:
              props.report.net >= 0
                ? cashflowColors.income
                : cashflowColors.expense,
          }}
        >
          {NumberUtils.formatCurrency(
            props.report.net,
            props.currency,
            props.locale,
          )}
        </span>
      </div>
      <ul>
        {props.report.nodes.map((node, index) => (
          <Row
            {...props}
            node={node}
            mobile={mobile}
            color={
              node.kind === "account"
                ? defaultAccountColor(
                    index % 4,
                    props.variant === "sankey" || props.dark,
                  )
                : node.events[0]!.direction === "income"
                  ? cashflowColors.income
                  : cashflowColors.expense
            }
            key={node.key}
          />
        ))}
      </ul>
    </div>
  );
}
