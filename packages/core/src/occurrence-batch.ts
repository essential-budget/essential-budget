import { z } from "zod";
import { flowEntitySchema } from "./flows.js";
import {
  occurrenceChangeEntitySchema,
  occurrencePatchSchema,
} from "./occurrence-changes.js";
import {
  countSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

export const occurrenceBatchFields = [
  "amount",
  "sortOrder",
  "payOnDate",
  "paidDate",
] as const;
const patch = z
  .strictObject({
    amount: occurrencePatchSchema.shape.amount,
    sortOrder: occurrencePatchSchema.shape.sortOrder,
    payOnDate: occurrencePatchSchema.shape.payOnDate,
    paidDate: occurrencePatchSchema.shape.paidDate,
  })
  .refine((value) =>
    Object.values(value).some((action) => action !== undefined),
  );
const identity = (row: { scheduleId: string; position: number }) =>
  `${row.scheduleId}:${row.position}`;
const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;

/** Explicit planning overrides commit together; omitted fields retain their current values. */
export const occurrenceBatchCommandSchema = z
  .strictObject({
    command: z.literal("occurrence.batchUpdate"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    expectedScopeRevision: countSchema,
    changes: z
      .array(
        z.strictObject({
          flowId: uuidSchema,
          scheduleId: uuidSchema,
          position: positionSchema,
          expectedFlowVersion: versionSchema,
          expectedVersion: versionSchema.nullable(),
          patch,
        }),
      )
      .min(1),
  })
  .refine(({ changes }) => {
    const versions = new Map<string, number>();
    for (const change of changes) {
      const previous = versions.get(change.flowId);
      if (previous !== undefined && previous !== change.expectedFlowVersion)
        return false;
      versions.set(change.flowId, change.expectedFlowVersion);
    }
    return unique(changes.map(identity));
  });

export const occurrenceBatchResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    entities: z.array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
        z.strictObject({
          kind: z.literal("occurrence-change"),
          entity: occurrenceChangeEntitySchema,
        }),
      ]),
    ),
    deleted: z.array(z.never()),
  })
  .refine(({ entities }) => {
    const flows = entities.filter((row) => row.kind === "flow");
    const changes = entities.filter((row) => row.kind === "occurrence-change");
    if (flows.length === 0 || changes.length === 0) return false;
    return (
      unique(entities.map((row) => `${row.kind}:${row.entity.id}`)) &&
      unique(changes.map((row) => identity(row.entity))) &&
      new Set(entities.map((row) => row.entity.budgetId)).size === 1 &&
      changes.every(({ entity }) =>
        flows.some(
          ({ entity: flow }) =>
            flow.id === entity.flowId &&
            flow.schedules.some(
              (schedule) => schedule.id === entity.scheduleId,
            ),
        ),
      ) &&
      flows.every(({ entity }) =>
        changes.some((row) => row.entity.flowId === entity.id),
      )
    );
  });
export type OccurrenceBatchCommand = z.infer<
  typeof occurrenceBatchCommandSchema
>;
export type OccurrenceBatchResult = z.infer<typeof occurrenceBatchResultSchema>;

/** Correlate every requested target and override; original-row preservation is checked by its intent. */
export function matchesOccurrenceBatchReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = occurrenceBatchCommandSchema.safeParse(commandInput);
  const result = occurrenceBatchResultSchema.safeParse(resultInput);
  if (!command.success || !result.success) return false;
  const requested = command.data,
    saved = result.data;
  const flows = saved.entities.filter((row) => row.kind === "flow");
  const changes = saved.entities.filter(
    (row) => row.kind === "occurrence-change",
  );
  if (
    requested.requestId !== saved.requestId ||
    requested.expectedScopeRevision === Number.MAX_SAFE_INTEGER ||
    saved.scopeRevision !== requested.expectedScopeRevision + 1 ||
    flows.length !== new Set(requested.changes.map((row) => row.flowId)).size ||
    changes.length !== requested.changes.length
  )
    return false;
  for (const change of requested.changes) {
    const flow = flows.find((row) => row.entity.id === change.flowId)?.entity;
    if (
      change.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
      change.expectedVersion === Number.MAX_SAFE_INTEGER ||
      flow === undefined ||
      flow.budgetId !== requested.budgetId ||
      flow.version !== change.expectedFlowVersion + 1
    )
      return false;
    const schedule = flow.schedules.find((row) => row.id === change.scheduleId);
    if (
      schedule === undefined ||
      schedule.resolvedPositions.includes(change.position) ||
      schedule.deletedPositions.includes(change.position)
    )
      return false;
    const row = changes.find(
      ({ entity }) =>
        entity.flowId === change.flowId &&
        entity.scheduleId === change.scheduleId &&
        entity.position === change.position,
    )?.entity;
    if (row === undefined || row.version !== (change.expectedVersion ?? 0) + 1)
      return false;
    for (const field of occurrenceBatchFields) {
      const action = change.patch[field];
      if (action === undefined) continue;
      if (action.operation === "inherit") {
        if (Object.hasOwn(row, field)) return false;
      } else if (row[field] !== action.value) return false;
    }
  }
  return true;
}
