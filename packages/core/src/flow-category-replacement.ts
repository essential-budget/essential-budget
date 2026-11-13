import { z } from "zod";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { categoryEntitySchema } from "./categories.js";
import { flowContentWithoutVersion, flowEntitySchema } from "./flows.js";
import {
  countSchema,
  DomainError,
  positionSchema,
  uuidSchema,
} from "./primitives.js";

/** Replace base flow references in one reviewed budget revision, including an empty batch. */
export const flowCategoryReplacementCommandSchema = z.strictObject({
  command: z.literal("flow.replaceCategory"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  expectedScopeRevision: countSchema.max(Number.MAX_SAFE_INTEGER - 1),
  oldCategoryId: uuidSchema,
  newCategoryId: uuidSchema,
});
export type FlowCategoryReplacementCommand = z.infer<
  typeof flowCategoryReplacementCommandSchema
>;

export const flowCategoryReplacementResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    updatedCount: countSchema,
    entities: z.array(
      z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
    ),
    deleted: z.array(z.never()).length(0),
  })
  .refine(
    ({ entities, updatedCount }) =>
      updatedCount === entities.length &&
      new Set(entities.map(({ entity }) => entity.id)).size === updatedCount &&
      new Set(entities.map(({ entity }) => entity.budgetId)).size <= 1,
  );
export type FlowCategoryReplacementResult = z.infer<
  typeof flowCategoryReplacementResultSchema
>;

/** Stored originals are recovery context; only the command crosses the write boundary. */
export const flowCategoryReplacementIntentSchema =
  flowCategoryReplacementCommandSchema
    .extend({
      baseline: z.strictObject({
        scopeRevision: countSchema,
        source: categoryEntitySchema.nullable(),
        destination: categoryEntitySchema,
        flows: z.array(flowEntitySchema),
      }),
    })
    .refine((intent) => {
      const { baseline, budgetId, oldCategoryId, newCategoryId } = intent;
      const { source, destination, flows } = baseline;
      return (
        baseline.scopeRevision === intent.expectedScopeRevision &&
        destination.budgetId === budgetId &&
        destination.id === newCategoryId &&
        (source === null
          ? flows.length === 0 && oldCategoryId !== newCategoryId
          : source.budgetId === budgetId &&
            source.id === oldCategoryId &&
            source.type === destination.type &&
            (oldCategoryId !== newCategoryId ||
              JSON.stringify(source) === JSON.stringify(destination))) &&
        new Set(flows.map((flow) => flow.id)).size === flows.length &&
        flows.every(
          (flow) =>
            flow.budgetId === budgetId &&
            flow.categoryId === oldCategoryId &&
            flow.version < Number.MAX_SAFE_INTEGER &&
            (flow.transferToAccountId !== null) ===
              (destination.type === "transfer"),
        )
      );
    });
export type FlowCategoryReplacementIntent = z.infer<
  typeof flowCategoryReplacementIntentSchema
>;

/** Explicit occurrence overrides and frozen History are outside this base-reference operation. */
export function flowCategoryReplacementIntent(
  commandInput: unknown,
  snapshotInput: unknown,
): FlowCategoryReplacementIntent {
  const command = flowCategoryReplacementCommandSchema.parse(commandInput);
  const snapshot = budgetOccurrencesSchema.parse(snapshotInput);
  if (snapshot.permission !== "owner" && snapshot.permission !== "edit")
    throw new DomainError("denied");
  if (snapshot.budgetId !== command.budgetId)
    throw new DomainError("invalid_input");
  return flowCategoryReplacementIntentSchema.parse({
    ...command,
    baseline: {
      scopeRevision: snapshot.scopeRevision,
      source:
        snapshot.categories.find((row) => row.id === command.oldCategoryId) ??
        null,
      destination: snapshot.categories.find(
        (row) => row.id === command.newCategoryId,
      ),
      flows: snapshot.flows
        .filter((flow) => flow.categoryId === command.oldCategoryId)
        .sort((a, b) => a.id.localeCompare(b.id, "en")),
    },
  });
}

export function flowCategoryReplacementIntentCommand(
  input: unknown,
): FlowCategoryReplacementCommand {
  const intent = flowCategoryReplacementIntentSchema.parse(input);
  return {
    command: intent.command,
    requestId: intent.requestId,
    budgetId: intent.budgetId,
    expectedScopeRevision: intent.expectedScopeRevision,
    oldCategoryId: intent.oldCategoryId,
    newCategoryId: intent.newCategoryId,
  };
}

/** Every success, including an empty batch, commits one positive durable receipt revision. */
export function matchesFlowCategoryReplacementReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const expected = flowCategoryReplacementCommandSchema.safeParse(commandInput);
  const actual = flowCategoryReplacementResultSchema.safeParse(resultInput);
  if (!expected.success || !actual.success) return false;
  const command = expected.data;
  const result = actual.data;
  return (
    command.requestId === result.requestId &&
    result.scopeRevision === command.expectedScopeRevision + 1 &&
    result.entities.every(
      ({ entity }) =>
        entity.budgetId === command.budgetId &&
        entity.categoryId === command.newCategoryId,
    )
  );
}

/** Reject missing/extra parents, changed schedules or any unrelated saved financial field. */
export function matchesFlowCategoryReplacementIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const expected = flowCategoryReplacementIntentSchema.safeParse(intentInput);
  const actual = flowCategoryReplacementResultSchema.safeParse(resultInput);
  if (!expected.success || !actual.success) return false;
  const intent = expected.data;
  const result = actual.data;
  return (
    matchesFlowCategoryReplacementReceipt(
      flowCategoryReplacementIntentCommand(intent),
      result,
    ) &&
    intent.baseline.flows.length === result.updatedCount &&
    result.entities.every(({ entity }) => {
      const original = intent.baseline.flows.find(
        (row) => row.id === entity.id,
      );
      return (
        original !== undefined &&
        entity.version === original.version + 1 &&
        flowContentWithoutVersion(entity) ===
          flowContentWithoutVersion({
            ...original,
            categoryId: intent.newCategoryId,
          })
      );
    })
  );
}

/** A fresh read may confirm the original review, but must never rebase an uncertain command. */
export function matchesFlowCategoryReplacementOriginal(
  intentInput: unknown,
  snapshotInput: unknown,
): boolean {
  const intent = flowCategoryReplacementIntentSchema.safeParse(intentInput);
  if (!intent.success) return false;
  try {
    const current = flowCategoryReplacementIntent(
      flowCategoryReplacementIntentCommand(intent.data),
      snapshotInput,
    );
    return (
      JSON.stringify(current.baseline) === JSON.stringify(intent.data.baseline)
    );
  } catch {
    return false;
  }
}
