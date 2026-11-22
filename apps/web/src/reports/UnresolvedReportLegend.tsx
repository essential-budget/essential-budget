import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { isPlatform } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  defaultAccountColor,
  type UnresolvedReport,
} from "@essential-budget/platform";
import {
  checkmarkOutline,
  chevronDownOutline,
  chevronForwardOutline,
} from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { categoryEventDate } from "./category-chart.js";
import { unresolvedColors } from "./unresolved-chart.js";
import "./CategoryReport.scss";
import "./UnresolvedReport.scss";

type Props = {
  report: UnresolvedReport;
  currency: string;
  locale: string;
  fontScale: number;
  dark: boolean;
  selected: string | null;
  hovered: string | null;
  onSelect(key: string | null): void;
  onHover(key: string | null): void;
  onOpen(key: string): void;
  onOpenAccount(id: string): void;
};
function LegendButton({
  name,
  amount,
  color,
  active,
  onSelect,
  onOpen,
  onHover,
  children,
}: {
  name: string;
  amount: string;
  color: string;
  active: boolean;
  onSelect(): void;
  onOpen(): void;
  onHover(value: boolean): void;
  children?: ReactNode;
}) {
  const lastTouch = useRef(0),
    lastTap = useRef(0),
    start = useRef<{ x: number; y: number } | null>(null);
  return (
    <button
      type="button"
      className="report-category-select"
      aria-pressed={active}
      onClick={onSelect}
      onDoubleClick={() => {
        if (Date.now() - lastTouch.current > 1000) onOpen();
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "touch")
          start.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerCancel={() => {
        start.current = null;
        lastTap.current = 0;
      }}
      onPointerUp={(event) => {
        if (event.pointerType !== "touch") return;
        const origin = start.current;
        start.current = null;
        const now = Date.now();
        lastTouch.current = now;
        if (
          !origin ||
          Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 8
        ) {
          lastTap.current = 0;
          return;
        }
        if (now - lastTap.current < 400) {
          lastTap.current = 0;
          onOpen();
        } else lastTap.current = now;
      }}
      onPointerEnter={(event) => {
        if (
          event.pointerType === "mouse" &&
          Date.now() - lastTouch.current > 1000
        )
          onHover(true);
      }}
      onPointerLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
    >
      <span
        className="report-category-swatch"
        style={{ backgroundColor: color }}
      />
      <span className="report-category-text">
        <span className="report-category-name" title={name}>
          <span className="report-category-label">
            {name}
            {children}
          </span>
        </span>
        <span className="report-category-value">{amount}</span>
      </span>
    </button>
  );
}
function AccountRow({
  account,
  index,
  mobile,
  ...props
}: Props & {
  account: UnresolvedReport["accounts"][number];
  index: number;
  mobile: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(!mobile);
  useEffect(() => setExpanded(!mobile), [mobile]);
  useEffect(() => {
    if (account.bills.some((bill) => bill.key === props.selected))
      setExpanded(true);
  }, [account.bills, props.selected, mobile]);
  const groupKey = `account:${account.id}`;
  return (
    <li className="report-category-row" data-account-id={account.id}>
      <div
        className={`report-category-row-content${props.hovered === groupKey ? " report-category-row-active" : ""}`}
      >
        <button
          type="button"
          className="report-category-expand"
          aria-label={t(
            expanded ? "reportCollapseGroup" : "reportExpandGroup",
            { name: account.name },
          )}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon
            ionIcon={expanded ? chevronDownOutline : chevronForwardOutline}
            size="var(--category-icon-size)"
          />
        </button>
        <LegendButton
          name={account.name}
          amount={NumberUtils.formatCurrency(
            account.totalAmount,
            props.currency,
            props.locale,
          )}
          color={defaultAccountColor(index % 4, props.dark)}
          active={false}
          onSelect={() => props.onSelect(null)}
          onOpen={() => props.onOpenAccount(account.id)}
          onHover={(value) => props.onHover(value ? groupKey : null)}
        />
      </div>
      {expanded && (
        <ul>
          {account.bills.map((bill) => (
            <li
              className="report-category-row"
              key={bill.key}
              data-bill-key={bill.key}
            >
              <div
                className={`report-category-row-content${props.selected === bill.key || props.hovered === bill.key ? " report-category-row-active" : ""}`}
              >
                <span className="report-category-expand" />
                <LegendButton
                  name={t("reportLabelValue", {
                    label: bill.row.name,
                    value: categoryEventDate(bill.row.payOnDate, props.locale),
                  })}
                  amount={NumberUtils.formatCurrency(
                    bill.amount,
                    props.currency,
                    props.locale,
                  )}
                  color={unresolvedColors[bill.urgency]}
                  active={props.selected === bill.key}
                  onSelect={() => props.onSelect(bill.key)}
                  onOpen={() => props.onOpen(bill.key)}
                  onHover={(value) => props.onHover(value ? bill.key : null)}
                >
                  {bill.row.occurrence.status === "pending" && (
                    <>
                      <Icon ionIcon={checkmarkOutline} size="1em" />
                      <span className="report-unresolved-help">
                        {t("plannerPaid")}
                      </span>
                    </>
                  )}
                </LegendButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
export function UnresolvedReportLegend(props: Props) {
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
      className="report-category-legend report-unresolved-legend"
      style={style}
    >
      <div className="report-category-total">
        <strong>{t("reportTotalUnpaid")}</strong>
        <span>
          {NumberUtils.formatCurrency(
            props.report.totalAmount,
            props.currency,
            props.locale,
          )}
        </span>
      </div>
      <ul>
        {props.report.accounts.map((account, index) => (
          <AccountRow
            {...props}
            account={account}
            index={index}
            key={account.id}
            mobile={mobile}
          />
        ))}
      </ul>
    </div>
  );
}
