import { z } from "zod";
import { languageSchema, formatLocaleSchema } from "./localization.js";
import { timeZoneSchema } from "./dates.js";
import {
  countSchema,
  currencySchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const mode = z.enum(["local", "hosted"]);
export const budgetSummarySchema = z.strictObject({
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
      formatLocale: formatLocaleSchema,
      appearance: z.enum(["device", "light", "dark"]),
    }),
    timezone: timeZoneSchema,
    // Older local and hosted payloads remain readable without a guessed version.
    settingsVersion: versionSchema.optional(),
    selectedBudgetId: uuidSchema.nullable(),
    localRecoveryRequired: z.boolean(),
    // Hosted bootstrap owns this prerequisite. The deferred local protocol predates it.
    welcomeComplete: z.boolean().optional(),
    scopeRevision: countSchema,
    budgets: z.array(budgetSummarySchema),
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
  .refine((value) => value.mode === "local" || !value.localRecoveryRequired)
  .refine(
    (value) => value.mode === "local" || value.welcomeComplete !== undefined,
  );

/** Small session prerequisites; feature details and secret material are separate capabilities. */
export const bootstrapSchema = z
  .discriminatedUnion("state", [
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
  ])
  .transform((value) =>
    value.state === "ready"
      ? { ...value, welcomeComplete: value.welcomeComplete ?? false }
      : value,
  );
export type Bootstrap = z.infer<typeof bootstrapSchema>;

export type BudgetSummary = z.infer<typeof budgetSummarySchema>;
