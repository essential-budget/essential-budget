import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { pencilOutline } from "ionicons/icons";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  type AccountEntity,
  type ReportBalancePeriod,
} from "@essential-budget/platform";
import { IconButton } from "../components/IconButton.js";
import type { BalanceChartFocus } from "./AccountBalanceChart.js";

export function AccountBalanceLegend({
  dateFormat = "medium",
  period,
  accounts,
  colors,
  currency,
  locale,
  blocked,
  onFocus,
  onOpenAccount,
  onOpenOccurrence,
}: {
  dateFormat?: DateStyle;
  period: ReportBalancePeriod;
  accounts: readonly Readonly<AccountEntity>[];
  colors: ReadonlyMap<string, string>;
  currency: string;
  locale: string;
  blocked: boolean;
  onFocus(value: BalanceChartFocus): void;
  onOpenAccount(id: string): void;
  onOpenOccurrence(key: string): void;
}) {
  const { t } = useTranslation();
  const rows = useMemo(() => {
    const names = new Map(accounts.map((row) => [row.id, row.name]));
    const collator = new Intl.Collator(locale, { sensitivity: "base" });
    return period.accounts.map((row) => ({
      ...row,
      events: row.events
        .map((entry) => {
          const occurrence = entry.occurrence;
          const incoming = occurrence.transferToAccountId === row.account.id;
          const name =
            occurrence.direction === "transfer"
              ? t(incoming ? "reportTransferFrom" : "reportTransferTo", {
                  name: names.get(
                    incoming
                      ? occurrence.accountId
                      : occurrence.transferToAccountId!,
                  )!,
                })
              : occurrence.name;
          return {
            ...entry,
            key: `${occurrence.scheduleId}:${occurrence.position}`,
            label: t("reportLabelValue", {
              label: name,
              value: DateUtils.formatDate(
                occurrence.payOnDate,
                locale,
                dateFormat,
              ),
            }),
          };
        })
        .toSorted(
          (a, b) =>
            collator.compare(a.label, b.label) ||
            a.key.localeCompare(b.key, "en"),
        ),
    }));
  }, [period, accounts, locale, dateFormat, t]);
  const format = (value: number) =>
    NumberUtils.formatCurrency(value, currency, locale);
  return (
    <>
      <div className="report-balance-total">
        <strong>{t("reportTotal")}</strong>
        <span>
          {t("reportBalanceChange", {
            start: format(period.startingTotal),
            end: format(period.endingTotal),
          })}
        </span>
      </div>
      {rows.map((row) => (
        <details className="report-balance-account" key={row.account.id}>
          <summary>
            <span
              className="report-balance-swatch"
              style={{ background: colors.get(row.account.id) }}
              aria-hidden="true"
            />
            <span>{row.account.name}</span>
            <span className="report-balance-values">
              {t("reportBalanceChange", {
                start: format(row.startingBalance),
                end: format(row.endingBalance),
              })}
            </span>
          </summary>
          <div className="report-balance-account-actions">
            <IconButton
              ionIcon={pencilOutline}
              ariaLabel={t("reportOpenAccount", { name: row.account.name })}
              onClick={() => onOpenAccount(row.account.id)}
              disabled={blocked}
            />
          </div>
          <ul>
            {row.events.map((entry) => (
              <li key={entry.key}>
                <button
                  type="button"
                  disabled={blocked}
                  onFocus={() =>
                    onFocus({
                      date: entry.occurrence.payOnDate,
                      accountId: row.account.id,
                      reveal: true,
                    })
                  }
                  onPointerEnter={() =>
                    onFocus({
                      date: entry.occurrence.payOnDate,
                      accountId: row.account.id,
                      reveal: true,
                    })
                  }
                  onClick={() => onOpenOccurrence(entry.key)}
                >
                  <span>{entry.label}</span>
                  <span>{format(entry.amount)}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </>
  );
}
