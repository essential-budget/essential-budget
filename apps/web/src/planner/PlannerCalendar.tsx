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
  type PlannerMoveTarget,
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
    movementDisabled: boolean;
    movementWritable: boolean;
    onMove(target: PlannerMoveTarget): Promise<boolean>;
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
    movementDisabled,
    movementWritable,
    onMove,
  },
  ref,
) {
  const calendar = useRef<FullCalendar>(null);
  const host = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const gesture = useRef<{
    id: string;
    started: boolean;
    rows: readonly PlannerOccurrenceRow[];
    apply: typeof onMove;
    target: PlannerMoveTarget | null;
    width: number;
    lastNavigation: number;
  } | null>(null);
  const edge = useRef<{
    timer: ReturnType<typeof setTimeout>;
    direction: "prev" | "next";
  } | null>(null);
  const clearEdge = () => {
    if (edge.current) clearTimeout(edge.current.timer);
    edge.current = null;
  };
  const [hasGesture, setHasGesture] = useState(false);
  const [dropTarget, setDropTarget] = useState<PlannerMoveTarget | null>(null);
  const clearHighlight = () => {
    if (alive.current) setDropTarget(null);
  };
  const track = (event: MouseEvent | TouchEvent) => {
    const current = gesture.current;
    if (!current?.started) return;
    const point = event instanceof MouseEvent ? event : event.changedTouches[0];
    clearHighlight();
    current.target = null;
    if (!point) return;
    const bounds = host.current?.getBoundingClientRect();
    const margin = current.width * (0.5 - 0.33);
    const direction =
      bounds && point.clientY >= bounds.top && point.clientY < bounds.bottom
        ? point.clientX < bounds.left + margin
          ? "prev"
          : point.clientX > bounds.right - margin
            ? "next"
            : null
        : null;
    if (edge.current?.direction !== direction) clearEdge();
    if (
      direction &&
      !edge.current &&
      performance.now() - current.lastNavigation >= 800
    ) {
      edge.current = {
        direction,
        timer: setTimeout(() => {
          edge.current = null;
          if (!alive.current || gesture.current !== current) return;
          current.lastNavigation = performance.now();
          current.target = null;
          clearHighlight();
          calendar.current?.getApi()[direction]();
        }, 300),
      };
    }
    const day = document
      .elementsFromPoint(point.clientX, point.clientY)
      .map((element) => element.closest<HTMLElement>("[data-planner-day]"))
      .find((element) => {
        if (!element || !host.current?.contains(element)) return false;
        // A fixed drag mirror can remain a descendant of its original day.
        // The destination must physically contain the pointer.
        const rect = element.getBoundingClientRect();
        return (
          point.clientX >= rect.left &&
          point.clientX < rect.right &&
          point.clientY >= rect.top &&
          point.clientY < rect.bottom
        );
      });
    const date = day?.dataset.plannerDay;
    if (!day || !date) return;
    const peers = new Map(
      current.rows
        .filter(
          (row) => row.id !== current.id && row.occurrence.payOnDate === date,
        )
        .map((row) => [row.id, row]),
    );
    let after: HTMLElement | null = null;
    for (const element of day.querySelectorAll<HTMLElement>(
      "[data-planner-event-id]",
    )) {
      if (
        !peers.has(element.dataset.plannerEventId!) ||
        element.classList.contains("fc-event-mirror")
      )
        continue;
      const rect = element.getBoundingClientRect();
      if (rect.height > 0 && point.clientY >= rect.top + rect.height / 2)
        after = element;
    }
    current.target = {
      eventId: current.id,
      payOnDate: date,
      afterId: after?.dataset.plannerEventId ?? null,
    };
    setDropTarget(current.target);
  };
  useEffect(() => {
    alive.current = true;
    const cancel = () => {
      gesture.current = null;
      clearEdge();
      clearHighlight();
      if (alive.current) setHasGesture(false);
    };
    const finishPending = () => {
      if (gesture.current && !gesture.current.started) cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    document.addEventListener("mousemove", track);
    document.addEventListener("touchmove", track, { passive: true });
    document.addEventListener("touchcancel", cancel);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("pointerup", finishPending);
    document.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      alive.current = false;
      cancel();
      document.removeEventListener("mousemove", track);
      document.removeEventListener("touchmove", track);
      document.removeEventListener("touchcancel", cancel);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("pointerup", finishPending);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
    };
  }, []);
  useEffect(() => {
    if (!movementWritable) {
      gesture.current = null;
      setHasGesture(false);
      clearEdge();
      clearHighlight();
    }
  }, [movementWritable]);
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
          preferences.dateFormat ?? "short",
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
      ref={host}
      className={`planner-calendar${movementDisabled ? " drag-disabled" : ""}`}
      onPointerDownCapture={(event) => {
        if (
          event.button !== 0 ||
          !event.isPrimary ||
          movementDisabled ||
          !movementWritable ||
          !alive.current ||
          gesture.current ||
          !(event.target instanceof Element)
        )
          return;
        const element = event.target.closest<HTMLElement>(
          "[data-planner-event-id]",
        );
        const id = element?.dataset.plannerEventId;
        if (!element || !id || !rows.some((row) => row.id === id)) return;
        // Pin the eligible press before the library's drag distance/long press.
        // A read in between must not replace or erase this original gesture.
        gesture.current = {
          id,
          started: false,
          rows,
          apply: onMove,
          target: null,
          width: element.getBoundingClientRect().width,
          lastNavigation: performance.now() - 800,
        };
        setHasGesture(true);
      }}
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
        editable={!movementDisabled || hasGesture}
        dayCellClassNames={({ date }) =>
          dropTarget?.payOnDate === DateUtils.toDateOnlyString(date, "UTC")
            ? [
                "fc-day-drop-target",
                ...(dropTarget.afterId === null ? ["planner-move-first"] : []),
              ]
            : []
        }
        eventClassNames={({ event }) =>
          event.id === dropTarget?.afterId ? ["planner-move-after"] : []
        }
        dayCellDidMount={({ el, date }) => {
          el.dataset.plannerDay = DateUtils.toDateOnlyString(date, "UTC");
        }}
        eventDidMount={({ el, event }) => {
          el.dataset.plannerEventId = event.id;
        }}
        eventDragStart={({ event, jsEvent }) => {
          const current = gesture.current;
          if (
            !current ||
            current.id !== event.id ||
            !movementWritable ||
            !alive.current
          )
            return;
          current.started = true;
          onSelect(event.id);
          track(jsEvent);
        }}
        eventDragStop={({ event, jsEvent }) => {
          const current = gesture.current;
          if (current?.started && current.id === event.id) track(jsEvent);
          gesture.current = null;
          setHasGesture(false);
          clearEdge();
          clearHighlight();
          // Stop also fires for same-day moves. Drop only reverts the library's
          // provisional date; one shared owner publishes the controlled update.
          if (movementWritable && current?.target) {
            const target = current.target;
            queueMicrotask(() => {
              if (alive.current) void current.apply(target);
            });
          }
        }}
        eventDrop={({ revert }) => revert()}
        dragRevertDuration={0}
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
          title={DateUtils.formatDate(
            overflow.date,
            preferences.formatLocale,
            preferences.dateFormat ?? "short",
          )}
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
