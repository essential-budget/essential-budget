import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { flowEntitySchema } from "./flows.js";
import { countSchema, positionSchema, uuidSchema } from "./primitives.js";

/** Move base primary and transfer references in one reviewed complete-budget revision. */
export const flowAccountReplacementCommandSchema = z
  .strictObject({
    command: z.literal("flow.replaceAccount"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    expectedScopeRevision: countSchema.max(Number.MAX_SAFE_INTEGER - 1),
    oldAccountId: uuidSchema,
    newAccountId: uuidSchema,
  })
  .refine((value) => value.oldAccountId !== value.newAccountId);
export type FlowAccountReplacementCommand = z.infer<
  typeof flowAccountReplacementCommandSchema
>;

export const flowAccountReplacementResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    updatedCount: countSchema,
    entities: z.array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
        z.strictObject({
          kind: z.literal("account"),
          entity: accountEntitySchema,
        }),
      ]),
    ),
    deleted: z.array(z.never()).length(0),
  })
  .refine(({ entities, updatedCount }) => {
    const flows = entities.filter((row) => row.kind === "flow");
    const accounts = entities.length - flows.length;
    return (
      flows.length === updatedCount &&
      (accounts === 0 || (updatedCount > 0 && accounts === 2)) &&
      new Set(entities.map((row) => `${row.kind}:${row.entity.id}`)).size ===
        entities.length &&
      new Set(entities.map((row) => row.entity.budgetId)).size <= 1
    );
  });
export type FlowAccountReplacementResult = z.infer<
  typeof flowAccountReplacementResultSchema
>;

/** Basic command correlation; complete original parent and posting correlation belongs to the owner. */
export function matchesFlowAccountReplacementReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const expected = flowAccountReplacementCommandSchema.safeParse(commandInput);
  const actual = flowAccountReplacementResultSchema.safeParse(resultInput);
  if (!expected.success || !actual.success) return false;
  const command = expected.data;
  const result = actual.data;
  return (
    command.requestId === result.requestId &&
    result.scopeRevision === command.expectedScopeRevision + 1 &&
    result.entities.every(
      ({ kind, entity }) =>
        entity.budgetId === command.budgetId &&
        (kind === "account"
          ? entity.id === command.oldAccountId ||
            entity.id === command.newAccountId
          : entity.accountId !== command.oldAccountId &&
            entity.transferToAccountId !== command.oldAccountId &&
            (entity.accountId === command.newAccountId ||
              entity.transferToAccountId === command.newAccountId)),
    )
  );
}
