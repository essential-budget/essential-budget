import { NumberUtils } from "@essential-budget/platform";

export function reportAmountLabel(
  amount: number,
  currency: string,
  locale: string,
  axis = false,
) {
  const major = NumberUtils.currencyToMajorUnits(amount, currency);
  const whole = BigInt(major.split(".")[0]!);
  return whole >= 1000n || whole <= -1000n
    ? new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(Number(major))
    : axis
      ? new Intl.NumberFormat(locale, {
          style: "currency",
          currency,
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(Number(major))
      : NumberUtils.formatCurrency(amount, currency, locale);
}
