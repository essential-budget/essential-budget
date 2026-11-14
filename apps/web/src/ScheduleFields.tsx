import { useId, useMemo, useState, type ReactNode } from "react";
import {
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonText,
} from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  type DateStyle,
  scheduleFormValidation,
  scheduleFormPreview,
  scheduleFormSelection,
  type ScheduleFormDraft,
  type ScheduleFormIssue,
} from "@essential-budget/platform";
import { CurrencyInput } from "./components/CurrencyInput.js";
import { DatePicker } from "./components/DatePicker.js";
import { FormError } from "./components/FormError.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";
import "./ScheduleFields.scss";

const presets = [
  { value: "weekly", kind: "weekly", interval: "1", label: "scheduleWeekly" },
  {
    value: "biweekly",
    kind: "weekly",
    interval: "2",
    label: "scheduleBiweekly",
  },
  {
    value: "monthly",
    kind: "monthly",
    interval: "1",
    label: "scheduleMonthly",
  },
  {
    value: "quarterly",
    kind: "monthly",
    interval: "3",
    label: "scheduleQuarterly",
  },
  {
    value: "semiannual",
    kind: "monthly",
    interval: "6",
    label: "scheduleSemiannual",
  },
  { value: "annual", kind: "monthly", interval: "12", label: "scheduleAnnual" },
] as const;
const weekdayKeys = [
  "scheduleSun",
  "scheduleMon",
  "scheduleTue",
  "scheduleWed",
  "scheduleThu",
  "scheduleFri",
  "scheduleSat",
] as const;
function ScheduleLabel({
  label,
  required = false,
}: {
  label: string;
  required?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <IonLabel>
      {label}
      {required && (
        <>
          {" "}
          <IonText color="danger" aria-hidden="true">
            {t("requiredIndicator")}
          </IonText>
        </>
      )}
    </IonLabel>
  );
}
export function ScheduleFields({
  dateFormat = "medium",
  draft,
  currency,
  locale,
  today,
  spansPeriod,
  disabled,
  readOnly = false,
  reviewNote,
  onChange,
}: {
  dateFormat?: DateStyle;
  draft: ScheduleFormDraft;
  currency: string;
  locale: string;
  today: string;
  spansPeriod: boolean;
  disabled: boolean;
  readOnly?: boolean;
  reviewNote?: ReactNode;
  onChange(draft: ScheduleFormDraft): void;
}) {
  const { t } = useTranslation();
  const [touched, setTouched] = useState(false);
  const [custom, setCustom] = useState(false);
  const errorId = useId();
  const preset = presets.find(
    (value) =>
      value.kind === draft.kind && value.interval === draft.intervalText,
  );
  const showCustom = custom || !preset;
  const recurring = draft.kind !== "one-time";
  const preview = useMemo(
    () => scheduleFormPreview(draft, currency, locale, spansPeriod),
    [draft, currency, locale, spansPeriod],
  );
  const startDate = recurring ? draft.startDate : draft.oneTimeDate;
  const hasDays =
    draft.kind === "weekly"
      ? draft.weekdays.length > 0
      : draft.monthDays.length > 0;
  const validation = scheduleFormValidation(
    draft,
    currency,
    locale,
    spansPeriod,
  );
  const messages: Record<ScheduleFormIssue, string> = {
    form: t("scheduleCheckFields"),
    amount: t("scheduleAmountNonnegative"),
    startingPosition: t("schedulePositionInvalid"),
    interval: t("scheduleIntervalInvalid"),
    days: t(
      draft.kind === "weekly"
        ? "scheduleDaysRequired"
        : "scheduleDatesRequired",
    ),
    oneTimeDate: t("scheduleDateRequired"),
    startDate: t("scheduleStartRequired"),
    startSelection: t("scheduleStartSelection"),
    endDate: t("scheduleEndInvalid"),
    endRequired: t("scheduleEndRequired"),
    endOrder: t(
      recurring ? "scheduleEndAfterStart" : "scheduleEndOnAfterStart",
    ),
  };
  const fieldMessage = (...codes: ScheduleFormIssue[]) => {
    const issue = codes.find((code) => validation.issues.includes(code));
    return touched && !readOnly && issue ? messages[issue] : "";
  };
  const positionError = fieldMessage("startingPosition");
  const intervalError = fieldMessage("interval");
  const daysError = fieldMessage("days");
  const startError = fieldMessage("oneTimeDate", "startDate", "startSelection");
  const endError = fieldMessage("endRequired", "endDate", "endOrder");
  const positionRef = useInputAccessibility(
    t("scheduleFirstPayment"),
    Boolean(positionError),
    errorId + "-position",
  );
  const intervalRef = useInputAccessibility(
    t("scheduleInterval"),
    Boolean(intervalError),
    errorId + "-interval",
  );
  const patch = (value: Partial<ScheduleFormDraft>) => {
    if (disabled) return;
    setTouched(true);
    onChange({ ...draft, ...value });
  };
  return (
    <IonList className="eb-form schedule-fields">
      <IonSegment
        value={recurring ? "recurring" : "once"}
        aria-label={t("scheduleFrequency")}
        disabled={disabled}
        onIonChange={(event) => {
          if (event.detail.value === "once")
            patch({ kind: "one-time", endDate: null });
          if (event.detail.value === "recurring" && !recurring)
            patch({ kind: "monthly" });
        }}
      >
        <IonSegmentButton value="once">
          <IonLabel>{t("scheduleOneTime")}</IonLabel>
        </IonSegmentButton>
        <IonSegmentButton value="recurring">
          <IonLabel>{t("scheduleRecurring")}</IonLabel>
        </IonSegmentButton>
      </IonSegment>
      {spansPeriod && !readOnly && (
        <IonNote className="schedule-range-note">
          {t(recurring ? "scheduleRecurringRange" : "scheduleOneTimeRange")}
        </IonNote>
      )}
      {reviewNote}
      {recurring && (
        <IonItem button={false} detail={false}>
          <div className="schedule-field-row">
            <IonLabel>{t("scheduleFirstPayment")}</IonLabel>
            {readOnly ? (
              <span>{draft.startingPosition}</span>
            ) : (
              <div className="schedule-field-value">
                <IonInput
                  ref={positionRef}
                  className="schedule-first-payment"
                  type="number"
                  min={1}
                  value={draft.startingPosition}
                  disabled={disabled}
                  onIonInput={(event) =>
                    patch({ startingPosition: Number(event.detail.value) })
                  }
                />
                <FormError id={errorId + "-position"} message={positionError} />
              </div>
            )}
          </div>
        </IonItem>
      )}
      <IonItem button={false} detail={false}>
        <div className="schedule-field-row">
          <ScheduleLabel label={t("scheduleAmount")} required={!disabled} />
          <div className="schedule-field-value">
            {readOnly ? (
              <div
                className="schedule-read-value"
                data-testid="schedule-read-amount"
              >
                {draft.amountText}
              </div>
            ) : (
              <CurrencyInput
                value={draft.amountText}
                currency={currency}
                locale={locale}
                label={t("scheduleAmount")}
                validationMessage={fieldMessage("amount")}
                touched={touched}
                disabled={disabled}
                onValueChange={(amountText) => patch({ amountText })}
                onTouched={() => setTouched(true)}
              />
            )}
          </div>
        </div>
      </IonItem>
      {recurring && (
        <>
          <IonItem button={false} detail={false}>
            <div className="schedule-field-row">
              <ScheduleLabel
                label={t("scheduleFrequency")}
                required={!disabled}
              />
              <div className="schedule-frequency-controls">
                {readOnly ? (
                  <div className="schedule-read-value">
                    {preset
                      ? t(preset.label)
                      : t(
                          draft.kind === "weekly"
                            ? "scheduleEveryWeeks"
                            : "scheduleEveryMonths",
                          { count: Number(draft.intervalText) },
                        )}
                  </div>
                ) : (
                  <>
                    {" "}
                    <IonSelect
                      value={showCustom ? "custom" : preset?.value}
                      label={t("scheduleFrequency")}
                      disabled={disabled}
                      interface="alert"
                      interfaceOptions={{ header: t("scheduleFrequency") }}
                      cancelText={t("cancel")}
                      okText={t("welcomeContinue")}
                      onIonChange={(event) => {
                        if (disabled) return;
                        if (event.detail.value === "custom") {
                          setCustom(true);
                          return;
                        }
                        const next = presets.find(
                          (item) => item.value === event.detail.value,
                        );
                        if (next) {
                          setCustom(false);
                          patch({
                            kind: next.kind,
                            intervalText: next.interval,
                            weekdays: [],
                            monthDays: [],
                            startDate: "",
                            endDate: null,
                          });
                        }
                      }}
                    >
                      {presets.map((item) => (
                        <IonSelectOption key={item.value} value={item.value}>
                          {t(item.label)}
                        </IonSelectOption>
                      ))}
                      <IonSelectOption value="custom">
                        {t("scheduleEvery")}
                      </IonSelectOption>
                    </IonSelect>
                    {showCustom && (
                      <>
                        <IonInput
                          ref={intervalRef}
                          type="number"
                          min={1}
                          max={10000}
                          value={draft.intervalText}
                          disabled={disabled}
                          onIonInput={(event) =>
                            patch({ intervalText: event.detail.value ?? "" })
                          }
                        />
                        <IonSelect
                          value={draft.kind}
                          label={t("schedulePeriod")}
                          disabled={disabled}
                          interface="alert"
                          interfaceOptions={{ header: t("schedulePeriod") }}
                          cancelText={t("cancel")}
                          okText={t("welcomeContinue")}
                          onIonChange={(event) => {
                            const kind: unknown = event.detail.value;
                            if (kind === "weekly" || kind === "monthly")
                              patch({
                                kind,
                                weekdays: [],
                                monthDays: [],
                                startDate: "",
                                endDate: null,
                              });
                          }}
                        >
                          <IonSelectOption value="weekly">
                            {t("scheduleWeeks", {
                              count: Number(draft.intervalText),
                            })}
                          </IonSelectOption>
                          <IonSelectOption value="monthly">
                            {t("scheduleMonths", {
                              count: Number(draft.intervalText),
                            })}
                          </IonSelectOption>
                        </IonSelect>
                      </>
                    )}
                  </>
                )}
                <FormError id={errorId + "-interval"} message={intervalError} />
              </div>
            </div>
          </IonItem>
          <IonItem button={false} detail={false}>
            <div className="schedule-field-row schedule-day-row">
              <ScheduleLabel
                label={t(
                  draft.kind === "weekly"
                    ? "scheduleOnDays"
                    : "scheduleOnDates",
                )}
                required={!disabled}
              />
              {readOnly ? (
                <div className="schedule-read-value">
                  {(draft.kind === "weekly"
                    ? draft.weekdays.map((day) => t(weekdayKeys[day - 1]!))
                    : draft.monthDays.map((day) =>
                        day === 32
                          ? t("scheduleLastDay")
                          : t("scheduleOrdinal", { count: day, ordinal: true }),
                      )
                  ).join(", ")}
                </div>
              ) : (
                <IonSelect
                  className={daysError ? "ion-invalid ion-touched" : ""}
                  errorText={daysError}
                  multiple
                  value={
                    draft.kind === "weekly" ? draft.weekdays : draft.monthDays
                  }
                  disabled={disabled}
                  interface="alert"
                  label={t(
                    draft.kind === "weekly"
                      ? "scheduleOnDays"
                      : "scheduleOnDates",
                  )}
                  interfaceOptions={{
                    header: t(
                      draft.kind === "weekly"
                        ? "scheduleOnDays"
                        : "scheduleOnDates",
                    ),
                  }}
                  cancelText={t("cancel")}
                  okText={t("welcomeContinue")}
                  placeholder={t("scheduleSelectDays")}
                  onIonChange={(event) => {
                    if (disabled) return;
                    try {
                      onChange(
                        scheduleFormSelection(draft, event.detail.value, today),
                      );
                      setTouched(true);
                    } catch {
                      setTouched(true);
                    }
                  }}
                >
                  {draft.kind === "weekly"
                    ? weekdayKeys.map((key, index) => (
                        <IonSelectOption key={key} value={index + 1}>
                          {t(key)}
                        </IonSelectOption>
                      ))
                    : Array.from({ length: 32 }, (_, index) => (
                        <IonSelectOption key={index} value={index + 1}>
                          {index === 31
                            ? t("scheduleLastDay")
                            : t("scheduleOrdinal", {
                                count: index + 1,
                                ordinal: true,
                              })}
                        </IonSelectOption>
                      ))}
                </IonSelect>
              )}
            </div>
          </IonItem>
        </>
      )}
      {(!recurring || hasDays) && (
        <IonItem button={false} detail={false}>
          <div className="schedule-field-row">
            <ScheduleLabel
              label={t(recurring ? "scheduleStartDate" : "scheduleOnDate")}
              required={!disabled}
            />
            {readOnly ? (
              <div
                className="schedule-read-value"
                data-testid="schedule-read-start"
              >
                {draft.kind === "weekly" && startDate
                  ? DateUtils.formatWeekdayDate(startDate, locale)
                  : DateUtils.formatDateSafe(
                      startDate,
                      t("datePickerNone"),
                      locale,
                      dateFormat,
                    )}
              </div>
            ) : (
              <div
                className={`schedule-date-field${draft.kind === "weekly" ? " schedule-date-field-wide" : ""}`}
              >
                <DatePicker
                  value={startDate || null}
                  label={t(recurring ? "scheduleStartDate" : "scheduleOnDate")}
                  invalid={Boolean(startError)}
                  errorDescription={startError}
                  disabled={disabled}
                  clearable={false}
                  wide={draft.kind === "weekly"}
                  onFocus={() => setTouched(true)}
                  onChange={(value) =>
                    patch(
                      recurring
                        ? { startDate: value ?? "" }
                        : { oneTimeDate: value ?? "" },
                    )
                  }
                />
                <FormError id={errorId + "-start"} message={startError} />
              </div>
            )}
          </div>
        </IonItem>
      )}
      {((recurring && draft.startDate) ||
        (spansPeriod && !recurring && draft.oneTimeDate)) && (
        <IonItem
          button={false}
          detail={false}
          lines={recurring ? "none" : "inset"}
        >
          <div className="schedule-field-row">
            <ScheduleLabel
              label={t("scheduleEndDate")}
              required={spansPeriod && !recurring && !disabled}
            />
            <div className="schedule-end-date">
              {readOnly ? (
                <div className="schedule-read-value">
                  {draft.endDate
                    ? DateUtils.formatDate(draft.endDate, locale, dateFormat)
                    : t("scheduleNoEndDate")}
                </div>
              ) : (
                <DatePicker
                  value={draft.endDate}
                  label={t("scheduleEndDate")}
                  placeholder={t("scheduleNoEndDate")}
                  invalid={Boolean(endError)}
                  errorDescription={endError}
                  disabled={disabled}
                  clearable={recurring}
                  onFocus={() => setTouched(true)}
                  onChange={(endDate) => patch({ endDate })}
                />
              )}
              {recurring &&
                draft.endDate &&
                preview &&
                preview.count !== null && (
                  <IonNote>
                    {t("scheduleCountTotal", { count: preview.count })}
                  </IonNote>
                )}
              <FormError id={errorId + "-end"} message={endError} />
            </div>
          </div>
        </IonItem>
      )}
      <FormError id={errorId} message={fieldMessage("form")} />
    </IonList>
  );
}
