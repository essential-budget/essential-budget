import { useEffect, useId, useRef, useState } from "react";
import { IonDatetime, IonDatetimeButton } from "@ionic/react";
import { closeCircleOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  datePickerBounds,
  datePickerSelection,
} from "@essential-budget/platform";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { useLocaleSession } from "../LocaleProvider.js";
import { Icon } from "./Icon.js";
import "./DatePicker.scss";

export function DatePicker({
  value,
  onChange,
  label,
  disabled = false,
  clearable = true,
  wide = false,
  onFocus,
  placeholder,
  invalid = false,
  errorDescription,
}: {
  value: string | null;
  onChange(value: string | null): void;
  label: string;
  disabled?: boolean;
  clearable?: boolean;
  wide?: boolean;
  onFocus?: () => void;
  placeholder?: string;
  invalid?: boolean;
  errorDescription?: string;
}) {
  const { t } = useTranslation();
  const { session, preferences } = useLocaleSession();
  const id = "date-picker-" + useId();
  const datetime = useRef<HTMLIonDatetimeElement>(null);
  const button = useRef<HTMLIonDatetimeButtonElement>(null);
  const restoreFocus = useRef(false);
  const [generation, setGeneration] = useState(0);
  const [phase, setPhase] = useState<"closed" | "presenting" | "presented">(
    "closed",
  );
  const open = phase === "presented";
  const [today, setToday] = useState(() =>
    DateUtils.toDateOnlyString(new Date(), session.timeZone),
  );
  useEffect(() => {
    const update = () =>
      setToday(DateUtils.toDateOnlyString(new Date(), session.timeZone));
    update();
    const timer = setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [session.timeZone]);
  const bounds = datePickerBounds(today, value);
  useEffect(() => {
    const element = button.current;
    if (!element) return;
    let active = true;
    let observer: MutationObserver | undefined;
    void customElements.whenDefined(element.localName).then(() => {
      if (!active || !element.shadowRoot) return;
      const root = element.shadowRoot;
      const labelButton = () => {
        const native = root.querySelector("button");
        if (!native) return;
        native.setAttribute("aria-label", label);
        native.setAttribute("aria-invalid", String(invalid));
        // The native button lives in a shadow root; outer error IDs cannot describe it.
        if (invalid && errorDescription)
          native.setAttribute("aria-description", errorDescription);
        else native.removeAttribute("aria-description");
        if (restoreFocus.current) {
          restoreFocus.current = false;
          native.focus();
        }
      };
      observer = new MutationObserver(labelButton);
      observer.observe(root, { childList: true, subtree: true });
      labelButton();
    });
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [label, generation, invalid, errorDescription]);
  useEffect(() => {
    const element = datetime.current;
    const root = element?.shadowRoot;
    if (!open || !element || !root) return;
    const setLabel = (target: Element | null, text: string) => {
      if (target && target.getAttribute("aria-label") !== text)
        target.setAttribute("aria-label", text);
    };
    const localize = () => {
      setLabel(
        root.querySelector(".calendar-month-year-toggle"),
        t(
          element.classList.contains("month-year-picker-open")
            ? "datePickerHideYear"
            : "datePickerShowYear",
        ),
      );
      for (const [selector, text] of [
        ['[part~="previous-button"]', t("datePickerPreviousMonth")],
        ['[part~="next-button"]', t("datePickerNextMonth")],
        [".month-column", t("datePickerMonth")],
        [".year-column", t("datePickerYear")],
      ] as const) {
        const control = root.querySelector(selector);
        setLabel(control, text);
        setLabel(
          control?.shadowRoot?.querySelector('button, [role="slider"]') ?? null,
          text,
        );
      }
    };
    const observer = new MutationObserver(localize);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-label", "class"],
    });
    observer.observe(element, { attributes: true, attributeFilter: ["class"] });
    localize();
    return () => observer.disconnect();
  }, [open, generation, t]);
  useEffect(() => {
    const element = datetime.current;
    if (!open || !element) return;
    // Ionic keeps the calendar invisible until it sees itself on screen. On a slow opening
    // it can miss both of its checks. Attaching it again, now that the dialog is open,
    // repeats them.
    const timer = setTimeout(() => {
      if (!element.classList.contains("datetime-ready"))
        element.parentNode?.insertBefore(element, element.nextSibling);
    }, 200);
    return () => clearTimeout(timer);
  }, [open, generation]);
  useEffect(() => {
    if (disabled) setPhase("closed");
  }, [disabled]);
  const dismissed = () => {
    setPhase("closed");
    // Recreate both linked elements after dismissal so hidden scroll animations
    // cannot change the next visible month. The form remains the date authority.
    restoreFocus.current = !disabled;
    setGeneration((value) => value + 1);
  };
  return (
    <div key={generation} className="date-picker-container">
      <IonDatetimeButton
        ref={button}
        datetime={id}
        onFocus={onFocus}
        disabled={disabled}
        aria-label={label}
        className={`date-picker-button${wide ? " date-picker-button-wide" : ""}`}
      >
        <span slot="date-target">
          {value === null
            ? (placeholder ?? t("datePickerNone"))
            : wide
              ? DateUtils.formatWeekdayDate(value, preferences.formatLocale)
              : DateUtils.formatDate(
                  value,
                  preferences.formatLocale,
                  preferences.dateFormat ?? "short",
                )}
        </span>
      </IonDatetimeButton>
      {value !== null && !disabled && clearable && (
        <button
          type="button"
          className="date-picker-clear-container"
          aria-label={t("clearDate", { field: label })}
          onClick={() => onChange(null)}
        >
          <Icon ionIcon={closeCircleOutline} className="date-picker-clear" />
        </button>
      )}
      <StandardModalLayout
        isOpen={phase !== "closed"}
        onClose={dismissed}
        // Synchronize imperative opening before a dismissal can queue behind it.
        // Date changes still require the completed presentation below.
        onPresenting={() => setPhase("presenting")}
        onPresented={() => {
          setPhase("presented");
        }}
        title={label}
        className="date-picker-calendar"
        variant="calendar"
        keepContentsMounted
      >
        <IonDatetime
          ref={datetime}
          id={id}
          presentation="date"
          value={value}
          locale={preferences.formatLocale}
          min={bounds.min}
          max={bounds.max}
          formatOptions={{
            date: wide
              ? {
                  weekday: "short",
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                }
              : { dateStyle: preferences.dateFormat ?? "short" },
          }}
          onIonChange={(event) => {
            if (!open || disabled || event.target !== datetime.current) return;
            const day = datePickerSelection(
              event.detail.value,
              event.target.classList.contains("month-year-picker-open"),
            );
            if (day === null) return;
            onChange(day);
            setPhase("closed");
          }}
        />
      </StandardModalLayout>
    </div>
  );
}
