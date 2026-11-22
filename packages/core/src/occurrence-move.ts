import { z } from "zod";
import { flowEntitySchema } from "./flows.js";
import { occurrenceChangeEntitySchema } from "./occurrence-changes.js";
import { sortRankSchema } from "./entity-fields.js";
import {
  countSchema,
  dateOnlySchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;
const identity = (row: { scheduleId: string; position: number }) =>
  `${row.scheduleId}:${row.position}`;
const moveSchema = z.strictObject({
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  expectedFlowVersion: versionSchema,
  expectedVersion: versionSchema.nullable(),
  payOnDate: dateOnlySchema,
  sortOrder: sortRankSchema,
});

/** A move and its same-day rank repairs commit against one complete original snapshot. */
export const occurrenceMoveCommandSchema = z
  .strictObject({
    command: z.literal("occurrence.move"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    expectedScopeRevision: countSchema,
    moves: z.array(moveSchema).min(1),
  })
  .refine(({ moves }) => {
    const versions = new Map<string, number>();
    for (const move of moves) {
      const prior = versions.get(move.flowId);
      if (prior !== undefined && prior !== move.expectedFlowVersion)
        return false;
      versions.set(move.flowId, move.expectedFlowVersion);
    }
    return (
      unique(moves.map(identity)) &&
      new Set(moves.map((row) => row.payOnDate)).size === 1
    );
  });

export const occurrenceMoveResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    entities: z.array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
        z.strictObject({
          kind: z.literal("occurrence-change"),
          entity: occurrenceChangeEntitySchema.extend({
            payOnDate: dateOnlySchema,
            sortOrder: sortRankSchema,
          }),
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
      unique(changes.map(({ entity }) => identity(entity))) &&
      new Set(entities.map((row) => row.entity.budgetId)).size === 1 &&
      new Set(changes.map((row) => row.entity.payOnDate)).size === 1 &&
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

export type OccurrenceMoveCommand = z.infer<typeof occurrenceMoveCommandSchema>;
export type OccurrenceMoveResult = z.infer<typeof occurrenceMoveResultSchema>;
