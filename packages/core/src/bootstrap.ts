import { z } from "zod";
import { languageSchema } from "./localization.js";
import {
  countSchema,
  currencySchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const mode = z.enum(["local", "hosted"]);
const locale = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      new Intl.NumberFormat(value);
      return true;
    } catch {
      return false;
    }
  });
const timezone = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
const budget = z.strictObject({
  id: uuidSchema,
  name: z.string().min(1),
  currency: currencySchema,
  permission: z.enum(["view", "edit", "owner"]),
  version: versionSchema,
});
const ready = z
  .strictObject({
    state: z.literal("ready"),
    mode,
    instanceId: uuidSchema,
    user: z.strictObject({ id: uuidSchema, email: z.email().nullable() }),
    instanceRole: z.enum(["member", "administrator"]),
    preferences: z.strictObject({
      language: languageSchema,
      formatLocale: locale,
      appearance: z.enum(["device", "light", "dark"]),
    }),
    timezone,
    selectedBudgetId: uuidSchema.nullable(),
    localRecoveryRequired: z.boolean(),
    scopeRevision: countSchema,
    budgets: z.array(budget),
  })
  .refine(
    (value) =>
      new Set(value.budgets.map((item) => item.id)).size ===
      value.budgets.length,
  )
  .refine(
    (value) =>
      value.selectedBudgetId === null ||
      value.budgets.some((item) => item.id === value.selectedBudgetId),
  )
  .refine((value) => value.mode === "local" || !value.localRecoveryRequired);

/** Small session prerequisites; feature details and secret material are separate capabilities. */
export const bootstrapSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("setup-required"),
    mode: z.literal("local"),
    instanceId: uuidSchema,
  }),
  z.strictObject({
    state: z.literal("membership-required"),
    mode: z.literal("hosted"),
    instanceId: uuidSchema,
    userId: uuidSchema,
  }),
  ready,
]);
export type Bootstrap = z.infer<typeof bootstrapSchema>;
