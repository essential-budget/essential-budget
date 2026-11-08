import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import { databaseTextSchema } from "./entity-fields.js";
import { languageSchema } from "./localization.js";
import { timeZoneSchema } from "./dates.js";
const sourceKindSchema = z.enum(["manual", "file", "simplefin"]);
const formatSchema = z.enum(["csv", "ofx", "qfx"]);
const encodingSchema = z.enum([
  "utf-8",
  "utf-16le",
  "utf-16be",
  "windows-1252",
]);
const yearWindowSchema = z.number().int().min(1).max(9900).nullable();
const dateInterpretationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("iso") }),
  z.strictObject({
    kind: z.literal("numeric"),
    order: z.enum(["DMY", "MDY"]),
    twoDigitYearStart: yearWindowSchema,
  }),
  z.strictObject({
    kind: z.literal("textual"),
    language: languageSchema,
    order: z.enum(["DMY", "MDY", "YMD"]),
    twoDigitYearStart: yearWindowSchema,
  }),
]);
const amountColumnsSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("signed"),
    column: countSchema,
    positive: z.enum(["credit", "debit"]),
  }),
  z.strictObject({
    kind: z.literal("split"),
    debit: countSchema,
    credit: countSchema,
  }),
]);
const columnsSchema = z
  .strictObject({
    postedDate: countSchema,
    description: countSchema,
    amount: amountColumnsSchema,
    balance: countSchema.nullable(),
    reference: countSchema.nullable(),
    sourceId: countSchema.nullable(),
  })
  .refine((value) => {
    const amount =
      value.amount.kind === "signed"
        ? [value.amount.column]
        : [value.amount.debit, value.amount.credit];
    const financial = [value.postedDate, value.description, ...amount];
    return (
      new Set(financial).size === financial.length &&
      (value.balance === null || !financial.includes(value.balance))
    );
  });
const numberInterpretationSchema = z
  .strictObject({
    decimalSeparator: z.enum([".", ","]),
    groupSeparator: z.enum([".", ",", " ", "\u00a0", "\u202f"]).nullable(),
    parenthesesNegative: z.boolean(),
    trailingMinusNegative: z.boolean(),
    currencyNotation: z.boolean(),
  })
  .refine((value) => value.decimalSeparator !== value.groupSeparator);
/** Source locale is retained evidence; explicit date/number choices own interpretation. */
const sourceLocaleSchema = databaseTextSchema.regex(
  /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/,
);
export const savedBankImportOptionsSchema = z.union([
  z.strictObject({}),
  z.strictObject({
    version: z.literal(1),
    format: z.literal("csv"),
    encoding: encodingSchema,
    sourceLocale: sourceLocaleSchema,
    delimiter: z.enum([",", "\t", ";", "|"]),
    skipRows: countSchema,
    header: z.boolean(),
    columns: columnsSchema,
    dates: dateInterpretationSchema,
    numbers: numberInterpretationSchema,
  }),
  z.strictObject({
    version: z.literal(1),
    format: z.enum(["ofx", "qfx"]),
    encoding: encodingSchema,
    timeZone: timeZoneSchema.regex(
      /^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/,
    ),
  }),
]);
export type SavedBankImportOptions = z.infer<
  typeof savedBankImportOptionsSchema
>;
/** Saved choices never select destination accounts, identities, providers or secrets. */
export function requireSavedBankImportOptions(
  kind: unknown,
  format: unknown,
  input: unknown,
): SavedBankImportOptions {
  const context = z
    .strictObject({ kind: sourceKindSchema, format: formatSchema.nullable() })
    .safeParse({ kind, format });
  const options = savedBankImportOptionsSchema.safeParse(input);
  if (!context.success || !options.success)
    throw new DomainError("invalid_input");
  if ((context.data.kind === "file") !== (context.data.format !== null))
    throw new DomainError("invalid_input");
  if (
    "format" in options.data &&
    (context.data.kind !== "file" ||
      options.data.format !== context.data.format)
  )
    throw new DomainError("invalid_input");
  return options.data;
}
