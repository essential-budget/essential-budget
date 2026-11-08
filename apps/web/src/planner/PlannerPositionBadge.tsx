import { IonBadge } from "@ionic/react";
import { useTranslation } from "react-i18next";
import type { PlannerOccurrenceRow } from "@essential-budget/platform";

export function PlannerPositionBadge({
  row,
  outlined = false,
}: {
  row: PlannerOccurrenceRow;
  outlined?: boolean;
}) {
  const { t } = useTranslation();
  const position = t("scheduleOrdinal", {
    count: row.occurrence.position,
    ordinal: true,
  });
  return (
    <IonBadge
      className={`planner-badge${outlined ? " planner-badge-outlined" : ""}`}
    >
      {row.badgePeriod
        ? t("plannerBadge", {
            position,
            period: t(`plannerPeriod_${row.badgePeriod.unit}`, {
              count: row.badgePeriod.count,
            }),
          })
        : position}
    </IonBadge>
  );
}
