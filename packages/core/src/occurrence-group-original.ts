import { z } from "zod";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import {
  flowContentWithoutVersion,
  flowEntitySchema,
  type FlowEntity,
} from "./flows.js";
import {
  occurrenceChangeEntitySchema,
  type OccurrenceChangeEntity,
  type OccurrenceCommand,
} from "./occurrence-changes.js";
import { matchesOccurrenceOverrides } from "./occurrence-receipt.js";
import { countSchema, DomainError } from "./primitives.js";

type Target = Pick<
  OccurrenceCommand,
  | "flowId"
  | "scheduleId"
  | "position"
  | "expectedFlowVersion"
  | "expectedVersion"
>;
type Group = {
  budgetId: string;
  expectedScopeRevision: number;
  targets: readonly Target[];
};
type Edit = Pick<Target, "flowId" | "scheduleId" | "position"> & {
  patch: Extract<OccurrenceCommand, { command: "occurrence.update" }>["patch"];
};
const key = (row: { scheduleId: string; position: number }) =>
  `${row.scheduleId}:${row.position}`;
const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;

export const occurrenceGroupOriginalSchema = z.strictObject({
  scopeRevision: countSchema,
  flows: z.array(flowEntitySchema),
  changes: z.array(occurrenceChangeEntitySchema),
});
type Original = z.infer<typeof occurrenceGroupOriginalSchema>;

/** Called only after command and original schemas validate their trust boundary. */
export function validOccurrenceGroupOriginal(
  group: Group,
  original: Original,
): boolean {
  const { targets, budgetId, expectedScopeRevision } = group;
  if (
    expectedScopeRevision === Number.MAX_SAFE_INTEGER ||
    original.scopeRevision !== expectedScopeRevision ||
    !unique(original.flows.map((row) => row.id)) ||
    original.flows.length !== new Set(targets.map((row) => row.flowId)).size ||
    !unique(original.changes.map((row) => row.id)) ||
    !unique(original.changes.map(key)) ||
    !original.changes.every(
      (row) =>
        row.budgetId === budgetId &&
        !Object.values(row).includes(undefined) &&
        targets.some(
          (target) => target.flowId === row.flowId && key(target) === key(row),
        ),
    )
  )
    return false;
  for (const target of targets) {
    const flow = original.flows.find((row) => row.id === target.flowId);
    if (
      target.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
      target.expectedVersion === Number.MAX_SAFE_INTEGER ||
      flow === undefined ||
      flow.budgetId !== budgetId ||
      flow.version !== target.expectedFlowVersion
    )
      return false;
    const schedule = flow.schedules.find((row) => row.id === target.scheduleId);
    if (
      schedule === undefined ||
      schedule.resolvedPositions.includes(target.position) ||
      schedule.deletedPositions.includes(target.position)
    )
      return false;
    const change = original.changes.find((row) => key(row) === key(target));
    if ((change?.version ?? null) !== target.expectedVersion) return false;
  }
  return true;
}

/** Retain only affected originals from a complete authorized read. */
export function occurrenceGroupOriginal(
  group: Group,
  snapshotInput: unknown,
): Original {
  const snapshot = budgetOccurrencesSchema.parse(snapshotInput);
  if (snapshot.permission !== "edit" && snapshot.permission !== "owner")
    throw new DomainError("denied");
  if (
    snapshot.budgetId !== group.budgetId ||
    snapshot.history.some((row) =>
      group.targets.some((target) => key(target) === key(row)),
    )
  )
    throw new DomainError("invalid_input");
  const original = {
    scopeRevision: snapshot.scopeRevision,
    flows: snapshot.flows.filter((flow) =>
      group.targets.some((target) => target.flowId === flow.id),
    ),
    changes: snapshot.changes.filter((row) =>
      group.targets.some((target) => key(target) === key(row)),
    ),
  };
  if (!validOccurrenceGroupOriginal(group, original))
    throw new DomainError("invalid_input");
  return original;
}

/** Optimistic visibility requires the same complete scope and every affected original. */
export function matchesOccurrenceGroupOriginal(
  group: Group,
  original: Original,
  snapshotInput: unknown,
): boolean {
  try {
    const current = occurrenceGroupOriginal(group, snapshotInput);
    const content = (baseline: Original) =>
      JSON.stringify({
        ...baseline,
        flows: baseline.flows.toSorted((a, b) =>
          a.id.localeCompare(b.id, "en"),
        ),
        changes: baseline.changes.toSorted((a, b) =>
          a.id.localeCompare(b.id, "en"),
        ),
      });
    return content(current) === content(original);
  } catch {
    return false;
  }
}

/** Receipt membership/version correlation must precede this original-row comparison. */
export function preservesOccurrenceGroupOriginal(
  original: Original,
  edits: readonly Edit[],
  flows: readonly FlowEntity[],
  changes: readonly OccurrenceChangeEntity[],
): boolean {
  if (
    new Set(flows.map((row) => row.updatedAt)).size !== 1 ||
    !flows.every(
      (flow) =>
        flowContentWithoutVersion(flow) ===
        flowContentWithoutVersion(
          original.flows.find((row) => row.id === flow.id)!,
        ),
    )
  )
    return false;
  return edits.every((edit) => {
    const flow = flows.find((row) => row.id === edit.flowId)!;
    const change = changes.find((row) => key(row) === key(edit))!;
    const previous =
      original.changes.find((row) => key(row) === key(edit)) ?? null;
    return (
      (previous === null || change.id === previous.id) &&
      matchesOccurrenceOverrides(edit.patch, change, previous) &&
      change.createdAt === (previous?.createdAt ?? change.updatedAt) &&
      change.updatedAt === flow.updatedAt
    );
  });
}
