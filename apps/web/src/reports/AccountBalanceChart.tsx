import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { select, pointer as pointerPosition } from "d3-selection";
import {
  scaleLinear,
  scaleUtc,
  type ScaleLinear,
  type ScaleTime,
} from "d3-scale";
import { axisBottom, axisLeft } from "d3-axis";
import { curveMonotoneX, line } from "d3-shape";
import "d3-transition";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  type ReportBalancePeriod,
} from "@essential-budget/platform";
import { reportBalanceDomain } from "./chart-layout.js";
import "./AccountBalanceChart.scss";

export type BalanceChartFocus = {
  date: string;
  accountId: string | null;
  reveal?: boolean;
};

export function AccountBalanceChart({
  dateFormat = "medium",
  period,
  hasAccounts,
  currency,
  locale,
  colors,
  zoom,
  focus,
  onFocus,
  onInspect,
  onScrollContainer,
}: {
  dateFormat?: DateStyle;
  period: ReportBalancePeriod;
  hasAccounts: boolean;
  currency: string;
  locale: string;
  colors: ReadonlyMap<string, string>;
  zoom: number;
  focus: BalanceChartFocus | null;
  onFocus(value: BalanceChartFocus | null): void;
  onInspect(value: BalanceChartFocus): void;
  onScrollContainer(node: HTMLDivElement | null): void;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const fixedAxis = useRef<SVGSVGElement>(null);
  const scrollContainer = useRef<HTMLDivElement | null>(null);
  const attachScroll = useCallback(
    (node: HTMLDivElement | null) => {
      scrollContainer.current = node;
      onScrollContainer(node);
    },
    [onScrollContainer],
  );
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [axisWidth, setAxisWidth] = useState(70);
  const [fontRevision, setFontRevision] = useState(0);
  const animated = useRef(false);
  const movementFrame = useRef(0);
  const helpId = useId();
  const coordinates = useRef<{
    x: ScaleTime<number, number>;
    y: ScaleLinear<number, number>;
    height: number;
  } | null>(null);
  const chartWidth = Math.max(1, dimensions.width - axisWidth) * zoom;
  const chartHeight = Math.max(1, dimensions.height) * zoom;
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    let frame = 0,
      closed = false;
    const measure = () => {
      if (closed) return;
      const value = element.getBoundingClientRect();
      setDimensions((previous) =>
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
    const fontReady = () => {
      if (closed) return;
      setFontRevision((value) => value + 1);
      schedule();
    };
    void document.fonts.ready.then(fontReady);
    document.fonts.addEventListener?.("loadingdone", fontReady);
    const appearance = new MutationObserver(fontReady);
    appearance.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    measure();
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(movementFrame.current);
      observer.disconnect();
      appearance.disconnect();
      document.fonts.removeEventListener?.("loadingdone", fontReady);
    };
  }, []);
  useEffect(() => {
    const element = svg.current,
      axisElement = fixedAxis.current;
    if (
      !element ||
      !axisElement ||
      dimensions.width <= 90 ||
      dimensions.height <= 100
    )
      return;
    const width = Math.max(1, chartWidth - 20),
      height = Math.max(1, chartHeight - 80);
    const chart = select(element),
      axis = select(axisElement);
    chart.selectAll("*").interrupt("report");
    const x = scaleUtc()
      .domain([
        DateUtils.toDateAtNoon(period.range.start, "UTC"),
        DateUtils.toDateAtNoon(period.range.end, "UTC"),
      ])
      .range([0, width]);
    const y = scaleLinear()
      .domain(reportBalanceDomain(period.points))
      .range([height, 0]);
    coordinates.current = { x, y, height };
    const tickValues = [...new Set(y.ticks(5).map(Math.round))];
    const money = (value: number) =>
      NumberUtils.formatCurrency(value, currency, locale);
    const g = chart
      .selectAll<SVGGElement, number>("g.report-balance-drawing")
      .data([0])
      .join("g")
      .attr("class", "report-balance-drawing")
      .attr("transform", "translate(0,20)");
    g.selectAll<SVGGElement, number>("g.report-balance-grid")
      .data([0])
      .join("g")
      .attr("class", "report-balance-grid")
      .selectAll<SVGLineElement, number>("line")
      .data(tickValues)
      .join("line")
      .attr("x1", 0)
      .attr("x2", width)
      .attr("y1", y)
      .attr("y2", y);
    axis
      .selectAll<SVGGElement, number>("g.report-balance-y")
      .data([0])
      .join("g")
      .attr("class", "report-balance-y")
      .attr(
        "transform",
        `translate(${axisWidth - 1},${20 - (scrollContainer.current?.scrollTop ?? 0)})`,
      )
      .call(
        axisLeft(y)
          .tickValues(tickValues)
          .tickFormat((value) => money(Number(value))),
      );
    let labelWidth = 0;
    axis.selectAll<SVGTextElement, unknown>(".tick text").each(function () {
      labelWidth = Math.max(labelWidth, this.getBBox().width);
    });
    const measuredAxisWidth = Math.max(70, Math.ceil(labelWidth) + 12);
    if (measuredAxisWidth !== axisWidth) {
      setAxisWidth(measuredAxisWidth);
      return;
    }
    g.selectAll<SVGGElement, number>("g.report-balance-x")
      .data([0])
      .join("g")
      .attr("class", "report-balance-x")
      .attr("transform", `translate(0,${height})`)
      .call(
        axisBottom(x)
          .ticks(Math.max(2, Math.floor(width / 130)))
          .tickFormat((value) =>
            DateUtils.formatDate(
              DateUtils.toDateOnlyString(new Date(Number(value)), "UTC"),
              locale,
              "short",
            ),
          ),
      )
      .selectAll("text")
      .attr("text-anchor", "end")
      .attr("transform", "rotate(-35)")
      .attr("dx", "-0.5em")
      .attr("dy", "0.5em");
    const series = period.accounts.map((row, index) => ({
      id: row.account.id,
      index,
      color: colors.get(row.account.id)!,
      total: false,
    }));
    if (period.accounts.length)
      series.push({
        id: "total",
        index: 0,
        color: "var(--ion-color-secondary)",
        total: true,
      });
    const paths = g
      .selectAll<SVGPathElement, (typeof series)[number]>(
        "path.report-balance-series",
      )
      .data(series, (row) => row.id)
      .join("path")
      .attr(
        "class",
        (row) =>
          `report-balance-series${row.total ? " report-balance-series-total" : ""}`,
      )
      .attr("data-account-id", (row) => row.id)
      .attr("fill", "none")
      .attr("stroke", (row) => row.color)
      .attr("d", (row) =>
        line<ReportBalancePeriod["points"][number]>()
          .x((point) => x(DateUtils.toDateAtNoon(point.date, "UTC")))
          .y((point) =>
            y(row.total ? point.total : point.balances[row.index]!.balance),
          )
          .curve(curveMonotoneX)(period.points),
      );
    const points = g
      .selectAll<SVGCircleElement, (typeof series)[number]>(
        "circle.report-balance-point",
      )
      .data(period.points.length === 1 ? series : [], (row) => row.id)
      .join("circle")
      .attr("class", "report-balance-point")
      .attr("data-account-id", (row) => row.id)
      .attr("r", (row) => (row.total ? 4 : 3))
      .attr("fill", (row) => row.color)
      .attr("cx", x(DateUtils.toDateAtNoon(period.points[0]!.date, "UTC")))
      .attr("cy", (row) =>
        y(
          row.total
            ? period.points[0]!.total
            : period.points[0]!.balances[row.index]!.balance,
        ),
      );
    if (
      !animated.current &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      paths
        .attr("opacity", 0)
        .transition("report")
        .duration(500)
        .attr("opacity", 1);
      points
        .attr("opacity", 0)
        .transition("report")
        .duration(500)
        .attr("opacity", 1);
    } else {
      paths.attr("opacity", 1);
      points.attr("opacity", 1);
    }
    if (series.length > 0) animated.current = true;
    g.selectAll<SVGLineElement, number>("line.report-balance-crosshair")
      .data([0])
      .join("line")
      .attr("class", "report-balance-crosshair")
      .attr("y1", 0)
      .attr("y2", height)
      .attr("visibility", "hidden");
    g.selectAll<SVGCircleElement, number>("circle.report-balance-focus")
      .data([0])
      .join("circle")
      .attr("class", "report-balance-focus")
      .attr("r", 5)
      .attr("visibility", "hidden");
    chart.on("pointermove.report", (event: PointerEvent) => {
      const [px, py] = pointerPosition(event, element);
      cancelAnimationFrame(movementFrame.current);
      movementFrame.current = requestAnimationFrame(() => {
        if (!period.accounts.length) return;
        let nearest = period.points[0]!;
        for (const point of period.points)
          if (
            Math.abs(x(DateUtils.toDateAtNoon(point.date, "UTC")) - px) <
            Math.abs(x(DateUtils.toDateAtNoon(nearest.date, "UTC")) - px)
          )
            nearest = point;
        let accountId: string | null = null,
          distance = Math.abs(y(nearest.total) + 20 - py);
        for (const row of nearest.balances) {
          const next = Math.abs(y(row.balance) + 20 - py);
          if (next < distance) {
            distance = next;
            accountId = row.accountId;
          }
        }
        onFocus({ date: nearest.date, accountId });
      });
    });
    return () => {
      cancelAnimationFrame(movementFrame.current);
      chart.on(".report", null);
      chart.selectAll("*").interrupt("report");
      coordinates.current = null;
    };
  }, [
    period,
    currency,
    locale,
    colors,
    chartWidth,
    chartHeight,
    dimensions.width,
    dimensions.height,
    axisWidth,
    fontRevision,
    onFocus,
  ]);
  const selectedAccount = focus?.accountId
    ? period.accounts.find((row) => row.account.id === focus.accountId)
    : undefined;
  const selected =
    focus && (focus.accountId === null || selectedAccount)
      ? period.points.find((point) => point.date === focus.date)
      : undefined;
  const selectedBalance = selectedAccount
    ? selected?.balances.find(
        (row) => row.accountId === selectedAccount.account.id,
      )?.balance
    : selected?.total;
  useEffect(() => {
    const element = svg.current,
      scales = coordinates.current;
    if (!element || !scales) return;
    const chart = select(element),
      visible =
        selected !== undefined &&
        selectedBalance !== undefined &&
        period.accounts.length > 0;
    const guide = chart
      .select(".report-balance-crosshair")
      .attr("visibility", visible ? "visible" : "hidden");
    const marker = chart
      .select(".report-balance-focus")
      .attr("visibility", visible ? "visible" : "hidden");
    if (visible) {
      const x = scales.x(DateUtils.toDateAtNoon(selected.date, "UTC"));
      const y = scales.y(selectedBalance);
      guide.attr("x1", x).attr("x2", x);
      marker
        .attr("cx", x)
        .attr("cy", y)
        .attr(
          "fill",
          selectedAccount
            ? colors.get(selectedAccount.account.id)!
            : "var(--ion-color-secondary)",
        );
      const container = scrollContainer.current;
      if (focus?.reveal && container) {
        if (x < container.scrollLeft + 12)
          container.scrollLeft = Math.max(0, x - 12);
        else if (x > container.scrollLeft + container.clientWidth - 12)
          container.scrollLeft = x - container.clientWidth + 12;
        if (y + 20 < container.scrollTop + 12)
          container.scrollTop = Math.max(0, y + 8);
        else if (y + 20 > container.scrollTop + container.clientHeight - 12)
          container.scrollTop = y + 32 - container.clientHeight;
      }
    }
  }, [
    selected,
    selectedBalance,
    selectedAccount,
    colors,
    period,
    chartWidth,
    chartHeight,
    focus?.reveal,
    fontRevision,
  ]);
  return (
    <div ref={root} className="report-balance-chart">
      <span id={helpId} className="report-balance-chart-help">
        {t("reportChartKeyboardHelp")}
      </span>
      <svg
        ref={fixedAxis}
        width={axisWidth}
        height={Math.max(1, dimensions.height)}
        className="report-balance-chart-axis"
        aria-hidden="true"
      />
      <div
        className="report-balance-chart-scroll"
        ref={attachScroll}
        onScroll={(event) => {
          if (fixedAxis.current)
            select(fixedAxis.current)
              .select(".report-balance-y")
              .attr(
                "transform",
                `translate(${axisWidth - 1},${20 - event.currentTarget.scrollTop})`,
              );
        }}
      >
        <svg
          ref={svg}
          width={chartWidth}
          height={chartHeight}
          tabIndex={0}
          role="img"
          aria-label={t("reportAccountBalances")}
          aria-describedby={helpId}
          onDoubleClick={() => {
            if (focus && selected) onInspect(focus);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onFocus(null);
              return;
            }
            if (!period.accounts.length) return;
            const index = Math.max(
              0,
              period.points.findIndex((point) => point.date === focus?.date),
            );
            const accounts = [
              null,
              ...period.accounts.map((row) => row.account.id),
            ];
            const accountIndex = Math.max(
              0,
              accounts.indexOf(focus?.accountId ?? null),
            );
            let next = index,
              account = accountIndex;
            if (event.key === "ArrowLeft") next = Math.max(0, index - 1);
            else if (event.key === "ArrowRight")
              next = Math.min(period.points.length - 1, index + 1);
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = period.points.length - 1;
            else if (event.key === "ArrowUp")
              account = Math.max(0, accountIndex - 1);
            else if (event.key === "ArrowDown")
              account = Math.min(accounts.length - 1, accountIndex + 1);
            else if (event.key === "Enter") {
              event.preventDefault();
              onInspect({
                date: period.points[index]!.date,
                accountId: accounts[account]!,
              });
              return;
            } else return;
            event.preventDefault();
            onFocus({
              date: period.points[next]!.date,
              accountId: accounts[account]!,
              reveal: true,
            });
          }}
        />
      </div>
      {selected &&
        selectedBalance !== undefined &&
        period.accounts.length > 0 && (
          <div className="report-balance-chart-tooltip" role="status">
            <strong>
              {DateUtils.formatDate(selected.date, locale, dateFormat)}
            </strong>
            <span>
              {t("reportLabelValue", {
                label: selectedAccount?.account.name ?? t("reportTotal"),
                value: NumberUtils.formatCurrency(
                  selectedBalance,
                  currency,
                  locale,
                ),
              })}
            </span>
          </div>
        )}
      {period.accounts.length === 0 && (
        <div className="report-balance-chart-empty">
          <p>
            {t(hasAccounts ? "reportNoVisibleAccounts" : "reportNoAccounts")}
          </p>
        </div>
      )}
    </div>
  );
}
