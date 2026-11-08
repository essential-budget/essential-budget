import { z } from "zod";
import { decimalStringSchema } from "./primitives.js";

/** PostgreSQL text cannot represent NUL or unpaired UTF-16 surrogates. */
export const databaseTextSchema = z
  .string()
  .refine((value) => !value.includes("\0") && !/\p{Surrogate}/u.test(value));
/** Historical labels retain stored whitespace; only an empty or space-only value is blank. */
export const retainedLabelSchema = databaseTextSchema.refine((value) =>
  /[^ ]/.test(value),
);
export const storedEntityNameSchema = databaseTextSchema
  .min(1)
  .refine((value) => [...value].length <= 200 && value === value.trim());
/** Unicode character counts and trimming agree with the database boundary. */
export const entityNameSchema = z.string().trim().pipe(storedEntityNameSchema);
export const sortRankSchema = decimalStringSchema.refine(
  (value) => (value.split(".")[1]?.length ?? 0) <= 60,
);
export const entityDescriptionSchema = databaseTextSchema
  .refine((value) => [...value].length <= 1000)
  .nullable();
