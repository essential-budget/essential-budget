import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import esLocale from "@fullcalendar/core/locales/es.js";
import { checkmarkOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  DateUtils,
  createDefaultCategoryColor,
  categoryTileTextColor,
  type CategoryEntity,
  type PlannerOccurrenceRow,
  type PlannerFocusRequest,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { PlannerPositionBadge } from "./PlannerPositionBadge.js";
import "./PlannerCalendar.scss";

export interface PlannerCalendarHandle {
  previous(): void;
  next(): void;
  today(): void;
  gotoDate(date: string): void;
  changeView(view: "dayGridMonth" | "dayGridWeek" | "dayGridDay"): void;
}

const PlannerCalendar = forwardRef<
  PlannerCalendarHandle,
  {
    rows: readonly PlannerOccurrenceRow[];
    categories: readonly CategoryEntity[];
    currency: string;
    dark: boolean;
    selected: string | null;
    focus: PlannerFocusRequest | null;
    initialDate: string;
    today: string;
    viewMode: "dayGridMonth" | "dayGridWeek" | "dayGridDay";
    maxEventsPerDay: number | null;
    onSelect(id: string): void;
    onTitleChange(title: string): void;
    onDateChange(date: string): void;
  }
>(function PlannerCalendar(
  {
    rows,
    categories,
    currency,
    dark,
    selected,
    focus,
    initialDate,
    today,
    viewMode,
    maxEventsPerDay,
    onSelect,
    onTitleChange,
    onDateChange,
  },
  ref,
) {
  const calendar = useRef<FullCalendar>(null);
  const focusedRevision = useRef<number | null>(null);
  useEffect(() => {
    const api = calendar.current?.getApi();
    if (!focus || !api || focusedRevision.current === focus.revision) return;
    api.gotoDate(focus.date);
    focusedRevision.current = focus.revision;
  }, [focus]);
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const [overflow, setOverflow] = useState<{
    date: string;
    ids: string[];
  } | null>(null);
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const colors = useMemo(() => {
    const rows = categories.map((category) => ({ ...category, pending: null }));
    const color = createDefaultCategoryColor(rows, dark);
    return new Map(rows.map((category) => [category.id, color(category)]));
  }, [categories, dark]);
  useImperativeHandle(
    ref,
    () => ({
      previous: () => calendar.current?.getApi().prev(),
      next: () => calendar.current?.getApi().next(),
      today: () => calendar.current?.getApi().today(),
      gotoDate: (date) => calendar.current?.getApi().gotoDate(date),
      changeView: (view) => calendar.current?.getApi().changeView(view),
    }),
    [],
  );
  const events = useMemo(
    () =>
      rows.map((row, order) => {
        const color = colors.get(row.occurrence.categoryId)!;
        return {
          id: row.id,
          title: row.occurrence.name,
          start: row.occurrence.payOnDate,
          allDay: true,
          color,
          textColor: categoryTileTextColor(color),
          borderColor: row.id === selected ? "#fbbf24" : color,
          extendedProps: { order },
        };
      }),
    [rows, colors, selected],
  );
  const tile = (row: PlannerOccurrenceRow) => (
    <button
      type="button"
      className="fc-event-content planner-event-button"
      aria-pressed={row.id === selected}
      aria-label={t("plannerSelectEvent", {
        name: row.occurrence.name,
        date: DateUtils.formatDate(
          row.occurrence.payOnDate,
          preferences.formatLocale,
        ),
      })}
      onClick={() => onSelect(row.id)}
    >
      <span className="planner-event-body">
        <span className="fc-event-amount">
          <span
            style={
              row.calendarStrikeAmount
                ? { textDecoration: "line-through" }
                : undefined
            }
          >
            {row.occurrence.direction === "income"
              ? t("plannerIncomeAmount", {
                  amount: NumberUtils.formatCurrency(
                    row.calendarAmount,
                    currency,
                    preferences.formatLocale,
                  ),
                })
              : NumberUtils.formatCurrency(
                  row.calendarAmount,
                  currency,
                  preferences.formatLocale,
                )}
          </span>
          <span className="planner-event-badges">
            <PlannerPositionBadge row={row} outlined />
            {row.occurrence.status === "pending" && (
              <Icon
                ionIcon={checkmarkOutline}
                size="1rem"
                aria-label={t("plannerPaid")}
              />
            )}
          </span>
        </span>
        <span className="fc-event-title">{row.occurrence.name}</span>
      </span>
    </button>
  );
  const openOverflow = (event: {
    target: EventTarget;
    preventDefault(): void;
    stopPropagation(): void;
  }) => {
    if (!(event.target instanceof Element)) return;
    const more = event.target.closest(".fc-daygrid-more-link");
    const date = more?.closest("[data-date]")?.getAttribute("data-date");
    if (!more || !date) return;
    DateUtils.dateOnlyToNoonUtc(date);
    event.preventDefault();
    event.stopPropagation();
    setOverflow({
      date,
      ids: rows
        .filter((row) => row.occurrence.payOnDate === date)
        .map((row) => row.id),
    });
  };
  return (
    <div
      className="planner-calendar drag-disabled"
      onClickCapture={openOverflow}
      onKeyDownCapture={(event) => {
        if (event.key === "Enter" || event.key === " ") openOverflow(event);
      }}
    >
      <FullCalendar
        ref={calendar}
        plugins={[dayGridPlugin, interactionPlugin]}
        locales={[esLocale]}
        locale={preferences.language}
        initialView={viewMode}
        initialDate={initialDate}
        now={today}
        timeZone="UTC"
        headerToolbar={false}
        events={events}
        eventOrder="order"
        eventOrderStrict
        eventContent={({ event }) => {
          const row = byId.get(event.id);
          return row ? tile(row) : null;
        }}
        datesSet={({ view }) => {
          onTitleChange(view.title);
          onDateChange(
            DateUtils.toDateOnlyString(view.calendar.getDate(), "UTC"),
          );
        }}
        editable={false}
        eventDurationEditable={false}
        height="100%"
        dayMaxEvents={maxEventsPerDay ?? false}
        moreLinkContent={({ num }) => t("plannerMoreEvents", { count: num })}
        eventDisplay="block"
        displayEventTime={false}
        displayEventEnd={false}
        weekends
        firstDay={0}
        dayHeaderFormat={{ weekday: "short", day: "numeric" }}
        views={{
          dayGridMonth: {
            dayMaxEvents: maxEventsPerDay ?? false,
            titleFormat: { year: "numeric", month: "short" },
          },
          dayGridWeek: {
            dayMaxEvents: 30,
            titleFormat: { year: "numeric", month: "short", day: "numeric" },
          },
          dayGridDay: {
            dayMaxEvents: false,
            titleFormat: { year: "numeric", month: "short", day: "numeric" },
          },
        }}
      />
      {overflow && (
        <StandardModalLayout
          isOpen
          title={DateUtils.formatDate(overflow.date, preferences.formatLocale)}
          onClose={() => setOverflow(null)}
        >
          <div className="planner-overflow-events">
            {overflow.ids.map((id) => {
              const row = byId.get(id);
              if (!row) return null;
              const backgroundColor = colors.get(row.occurrence.categoryId)!;
              return (
                <div
                  className="fc-event"
                  key={id}
                  style={{
                    backgroundColor,
                    color: categoryTileTextColor(backgroundColor),
                  }}
                >
                  {tile(row)}
                </div>
              );
            })}
          </div>
        </StandardModalLayout>
      )}
    </div>
  );
});
export default PlannerCalendar;
