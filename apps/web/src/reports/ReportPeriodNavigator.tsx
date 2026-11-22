import { useEffect, useRef, useState, type ReactNode } from "react";
import { IonItem, IonLabel, IonList } from "@ionic/react";
import {
  checkmarkOutline,
  chevronBackOutline,
  chevronForwardOutline,
  todayOutline,
} from "ionicons/icons";
import { useTranslation } from "react-i18next";
import type { ReportPeriodInput } from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { IconButton } from "../components/IconButton.js";
import { Icon } from "../components/Icon.js";
import "./ReportPeriodNavigator.scss";

const periods = [
  "daily",
  "weekly",
  "payperiod",
  "monthly",
  "quarterly",
  "yearly",
] as const;

export function ReportPeriodNavigator({
  title,
  period,
  canPrevious,
  canNext,
  atToday,
  disabled,
  failure,
  onPrevious,
  onNext,
  onToday,
  onPeriod,
}: {
  title: string;
  period: ReportPeriodInput["period"];
  canPrevious: boolean;
  canNext: boolean;
  atToday: boolean;
  disabled: boolean;
  failure?: ReactNode;
  onPrevious(): void;
  onNext(): void;
  onToday(): void;
  onPeriod(period: ReportPeriodInput["period"]): boolean;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const scale = preferences.fontScale ?? 1;
  const [compact, setCompact] = useState(
    () => window.innerWidth < 1024 * scale,
  );
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const update = () => setCompact(window.innerWidth < 1024 * scale);
    window.addEventListener("resize", update);
    update();
    return () => window.removeEventListener("resize", update);
  }, [scale]);
  const previousAndToday = (
    <>
      <IconButton
        ionIcon={chevronBackOutline}
        ariaLabel={t("plannerPrevious")}
        disabled={disabled || !canPrevious}
        onClick={onPrevious}
      />
      <IconButton
        ionIcon={todayOutline}
        ariaLabel={t("plannerToday")}
        disabled={disabled || atToday}
        onClick={onToday}
      />
    </>
  );
  const next = (
    <IconButton
      ionIcon={chevronForwardOutline}
      ariaLabel={t("plannerNext")}
      disabled={disabled || !canNext}
      onClick={onNext}
    />
  );
  return (
    <>
      <div className="report-period-navigator">
        {!compact && previousAndToday}
        <button
          ref={trigger}
          type="button"
          className={`report-period-navigator-title${compact ? " report-period-navigator-title-compact" : ""}`}
          aria-label={t("reportChangePeriod")}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          {title}
        </button>
        {!compact && next}
      </div>
      <StandardModalLayout
        isOpen={open}
        title={t("reportTimePeriod")}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        {failure}
        {compact && (
          <div className="report-period-navigator-dialog-nav">
            {previousAndToday}
            {next}
          </div>
        )}
        <IonList>
          {periods.map((value) => (
            <IonItem
              key={value}
              button
              detail={false}
              disabled={disabled}
              aria-current={period === value ? "true" : undefined}
              onClick={() => {
                if (onPeriod(value)) setOpen(false);
              }}
            >
              <IonLabel>{t(`reportPeriod_${value}`)}</IonLabel>
              {period === value && (
                <Icon ionIcon={checkmarkOutline} slot="end" />
              )}
            </IonItem>
          ))}
        </IonList>
      </StandardModalLayout>
    </>
  );
}
