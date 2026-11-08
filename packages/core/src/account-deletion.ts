import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { countSchema, uuidSchema } from "./primitives.js";

export const accountDeletionRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  accountId: uuidSchema,
});
export const accountDeletionImpactSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: z.enum(["owner", "edit"]),
    scopeRevision: countSchema,
    account: accountEntitySchema,
    affected: z.strictObject({
      flows: countSchema,
      schedules: countSchema,
      occurrenceChanges: countSchema,
      transactions: countSchema,
      history: countSchema,
    }),
    replacements: z.array(
      z.strictObject({
        account: accountEntitySchema,
        blockedByTransfer: z.boolean(),
      }),
    ),
  })
  .refine(
    (value) =>
      value.account.budgetId === value.budgetId &&
      value.replacements.every(
        ({ account }) =>
          account.budgetId === value.budgetId &&
          account.id !== value.account.id,
      ) &&
      new Set(value.replacements.map(({ account }) => account.id)).size ===
        value.replacements.length,
  );
export type AccountDeletionImpact = z.infer<typeof accountDeletionImpactSchema>;

/** The complete impact is a display snapshot, never authorization for a write. */
export function matchesAccountDeletionImpact(
  request: unknown,
  result: unknown,
): boolean {
  const expected = accountDeletionRequestSchema.safeParse(request);
  const actual = accountDeletionImpactSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.accountId === actual.data.account.id
  );
}
