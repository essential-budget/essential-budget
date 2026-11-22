import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  type CategoryReportDisplay,
  type CategoryReportDisplayNode,
} from "@essential-budget/platform";
import { chevronDownOutline, chevronForwardOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { CategoryReportLabel } from "./CategoryReportLabel.js";
import { isPlatform } from "@ionic/react";
import { findCategoryNode, categoryLegendNodes } from "./category-chart.js";
import "./CategoryReport.scss";

type Props = {
  report: CategoryReportDisplay;
  colors: ReadonlyMap<string, string>;
  currency: string;
  fontScale?: number;
  locale: string;
  selected: CategoryReportDisplayNode | null;
  hovered: string | null;
  onSelect(node: CategoryReportDisplayNode): void;
  onHover(key: string | null): void;
  onOpen(node: CategoryReportDisplayNode): void;
};
function Row({
  node,
  mobile,
  ...props
}: Props & { node: CategoryReportDisplayNode; mobile: boolean }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(() => !mobile);
  useEffect(() => setExpanded(!mobile), [mobile]);
  const lastTouch = useRef(0),
    lastTap = useRef(0);
  const selected = props.selected?.key === node.key;
  // Expand the displayed ancestry without inferring relationships from names or encoded keys.
  useEffect(() => {
    if (props.selected && findCategoryNode(node.children, props.selected.key))
      setExpanded(true);
  }, [props.selected, node.children]);
  const includeName =
    props.report.includeEventName || !props.report.levels.items;
  return (
    <li
      className="report-category-row"
      data-node-kind={node.kind}
      data-node-key={node.key}
    >
      <div
        className={`report-category-row-content${selected || props.hovered === node.key ? " report-category-row-active" : ""}`}
      >
        {node.children.length > 0 ? (
          <button
            type="button"
            className="report-category-expand"
            aria-label={t(
              expanded ? "reportCollapseGroup" : "reportExpandGroup",
              { name: node.name },
            )}
            aria-expanded={expanded}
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
          type="button"
          className="report-category-select"
          aria-pressed={selected}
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
          onPointerUp={(event) => {
            if (event.pointerType !== "touch") return;
            const now = Date.now();
            lastTouch.current = now;
            if (now - lastTap.current < 400) {
              lastTap.current = 0;
              props.onOpen(node);
            } else lastTap.current = now;
          }}
          onClick={() => props.onSelect(node)}
          onDoubleClick={() => {
            if (Date.now() - lastTouch.current > 1000) props.onOpen(node);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              event.preventDefault();
              setExpanded(true);
            } else if (event.key === "ArrowLeft") {
              event.preventDefault();
              setExpanded(false);
            }
          }}
        >
          <span
            className={`report-category-swatch${node.kind === "event" && node.events[0]!.kind === "history" ? " report-category-history" : ""}`}
            style={{ backgroundColor: props.colors.get(node.key) }}
          />
          <span className="report-category-text">
            <span className="report-category-name" title={node.name}>
              <span className="report-category-label">
                <CategoryReportLabel
                  node={node}
                  locale={props.locale}
                  includeName={includeName}
                />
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
          {categoryLegendNodes(node.children).map((child) => (
            <Row {...props} node={child} mobile={mobile} key={child.key} />
          ))}
        </ul>
      )}
    </li>
  );
}
export function CategoryReportLegend(props: Props) {
  const { t } = useTranslation();
  const [mobile, setMobile] = useState(
    () =>
      isPlatform("mobile") ||
      isPlatform("mobileweb") ||
      window.innerWidth <= 768,
  );
  useEffect(() => {
    const update = () =>
      setMobile(
        isPlatform("mobile") ||
          isPlatform("mobileweb") ||
          window.innerWidth <= 768,
      );
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const fontSize = Math.round(13 * (props.fontScale ?? 1)),
    scale = fontSize / 14;
  const style = {
    fontSize,
    "--category-icon-size": `${Math.round(20 * scale)}px`,
    "--category-swatch-size": `${Math.round(14 * scale)}px`,
    "--category-icon-gap": `${Math.round(8 * scale)}px`,
  } as CSSProperties;
  return (
    <div className="report-category-legend" style={style}>
      <div className="report-category-total">
        <strong>{t("reportTotal")}</strong>
        <span>
          {NumberUtils.formatCurrency(
            props.report.totalAmount,
            props.currency,
            props.locale,
          )}
        </span>
      </div>
      {props.report.ownAmount > 0 && !props.report.emptyReason && (
        <p>
          {t("reportCollapsedAmount", {
            amount: NumberUtils.formatCurrency(
              props.report.ownAmount,
              props.currency,
              props.locale,
            ),
          })}
        </p>
      )}
      <ul>
        {categoryLegendNodes(props.report.nodes).map((node) => (
          <Row {...props} node={node} mobile={mobile} key={node.key} />
        ))}
      </ul>
    </div>
  );
}
