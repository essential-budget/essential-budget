import { z } from "zod";
import { dateOnlyToNoonUtc, parseUserInput, timeZoneSchema } from "./dates.js";
import { databaseTextSchema } from "./entity-fields.js";
import { currencyToMinorUnits } from "./money.js";
import {
  currencySchema,
  dateOnlySchema,
  minorUnitsSchema,
} from "./primitives.js";

/** Operational input bound, independent of the number of historical records. */
export const historySearchTextSchema = databaseTextSchema
  .refine((value) => [...value].length <= 4096)
  .transform((value) => value.trim());
const text = historySearchTextSchema;
export const historySearchQuerySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text }),
  z.strictObject({
    kind: z.literal("money"),
    text: text.refine((value) => value !== ""),
    amount: minorUnitsSchema,
  }),
  z.strictObject({
    kind: z.literal("date"),
    text: text.refine((value) => value !== ""),
    date: dateOnlySchema,
    timeZone: timeZoneSchema,
  }),
]);
export type HistorySearchQuery = z.infer<typeof historySearchQuerySchema>;

const optionsSchema = z.strictObject({
  currency: currencySchema,
  locale: z.string().min(1),
  timeZone: timeZoneSchema,
});

function normalized(value: string, locale: string): string {
  const numbers = new Intl.NumberFormat(locale, { useGrouping: false });
  let result = value.replace(/[\u061c\u200e\u200f]/g, "").normalize("NFKC");
  for (let digit = 0; digit < 10; digit++)
    result = result.replaceAll(numbers.format(digit), String(digit));
  return result.toLocaleLowerCase(locale);
}
function literal(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
}

/** Interpret a complete locale date only; ambiguous two-digit years remain literal search text. */
function localizedDate(text: string, locale: string): string | null {
  const input = normalized(text, locale);
  if (dateOnlySchema.safeParse(input).success) return input;
  for (const dateStyle of ["short", "medium", "long"] as const) {
    const formatter = new Intl.DateTimeFormat(locale, {
      dateStyle,
      calendar: "gregory",
      timeZone: "UTC",
    });
    const months = Array.from({ length: 12 }, (_, index) =>
      normalized(
        formatter
          .formatToParts(
            dateOnlyToNoonUtc(`2006-${String(index + 1).padStart(2, "0")}-22`),
          )
          .find((part) => part.type === "month")!.value,
        locale,
      ),
    );
    const pattern = formatter
      .formatToParts(dateOnlyToNoonUtc("2006-11-22"))
      .map((part) => {
        if (part.type === "year") return "(?<year>\\d{4})";
        if (part.type === "day") return "(?<day>\\d{1,2})";
        if (part.type === "month")
          return `(?<month>${/^\d+$/.test(months[0]!) ? "\\d{1,2}" : months.map(literal).join("|")})`;
        return literal(normalized(part.value, locale));
      })
      .join("");
    const match = new RegExp(`^${pattern}$`, "u").exec(input);
    if (match === null) continue;
    const { year, day, month } = match.groups!;
    const monthNumber = /^\d+$/.test(month!)
      ? Number(month)
      : months.indexOf(month!) + 1;
    try {
      return parseUserInput(
        `${year}-${String(monthNumber).padStart(2, "0")}-${day!.padStart(2, "0")}`,
        "yyyy-MM-dd",
      );
    } catch {
      return null;
    }
  }
  return null;
}

/** Preserve raw phrases/operators; only a whole recognized amount or date selects a typed alternative. */
export function historySearchQuery(
  input: unknown,
  optionsInput: unknown,
): HistorySearchQuery {
  const options = optionsSchema.parse(optionsInput);
  // Validate locale configuration before optional interpretations can fail harmlessly.
  new Intl.DateTimeFormat(options.locale);
  const text = historySearchTextSchema.parse(input);
  const date = localizedDate(text, options.locale);
  if (date !== null)
    return { kind: "date", text, date, timeZone: options.timeZone };
  try {
    return {
      kind: "money",
      text,
      amount: currencyToMinorUnits(text, options.currency, options.locale),
    };
  } catch {
    return { kind: "text", text };
  }
}
