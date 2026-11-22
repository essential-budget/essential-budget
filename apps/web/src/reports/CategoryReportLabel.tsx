import { type CategoryReportDisplayNode } from "@essential-budget/platform";
import { useTranslation } from "react-i18next";
import { categoryEventDate } from "./category-chart.js";
import { checkmarkOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";

export function CategoryReportLabel({
  node,
  locale,
  includeName,
}: {
  node: CategoryReportDisplayNode;
  locale: string;
  includeName: boolean;
}) {
  const { t } = useTranslation();
  if (node.kind !== "event") return <>{node.name}</>;
  const event = node.events[0]!;
  const date = categoryEventDate(event.payOnDate, locale);
  return (
    <>
      {includeName
        ? t("reportLabelValue", { label: node.name, value: date })
        : date}
      {event.status === "resolved" ||
      (event.kind === "occurrence" && event.occurrence.paidDate !== null) ? (
        <span
          aria-label={t(
            event.status === "resolved" ? "historyResolved" : "plannerPaid",
          )}
        >
          <Icon ionIcon={checkmarkOutline} size="1em" />
        </span>
      ) : null}
    </>
  );
}
