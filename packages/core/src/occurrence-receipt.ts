import {
  occurrenceCommandSchema,
  occurrenceChangeEntitySchema,
  occurrenceMutationResultSchema,
  type OccurrenceCommand,
  type OccurrenceChangeEntity,
} from "./occurrence-changes.js";

export const occurrenceOverrideFields = [
  "name",
  "description",
  "accountId",
  "categoryId",
  "transferToAccountId",
  "amount",
  "sortOrder",
  "status",
  "payOnDate",
  "paidDate",
] as const;

/** Correlate the committed customization with its exact pinned target and fields. */
export function matchesOccurrenceReceipt(
  commandInput: unknown,
  resultInput: unknown,
  baselineInput: unknown,
): boolean {
  const command = occurrenceCommandSchema.safeParse(commandInput);
  const result = occurrenceMutationResultSchema.safeParse(resultInput);
  const baseline = occurrenceChangeEntitySchema
    .nullable()
    .safeParse(baselineInput);
  if (!command.success || !result.success || !baseline.success) return false;
  const requested = command.data;
  const previous = baseline.data;
  if (
    requested.requestId !== result.data.requestId ||
    requested.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
    requested.expectedVersion === Number.MAX_SAFE_INTEGER ||
    (previous?.version ?? null) !== requested.expectedVersion ||
    (previous !== null &&
      (previous.budgetId !== requested.budgetId ||
        previous.flowId !== requested.flowId ||
        previous.scheduleId !== requested.scheduleId ||
        previous.position !== requested.position))
  )
    return false;
  const flow = result.data.entities.find(
    (entry) => entry.kind === "flow",
  )!.entity;
  if (
    flow.id !== requested.flowId ||
    flow.budgetId !== requested.budgetId ||
    flow.version !== requested.expectedFlowVersion + 1
  )
    return false;
  if (requested.command === "occurrence.reset") {
    const deleted = result.data.deleted[0];
    return (
      deleted !== undefined &&
      deleted.id === previous!.id &&
      deleted.version === requested.expectedVersion + 1
    );
  }
  const saved = result.data.entities.find(
    (entry) => entry.kind === "occurrence-change",
  )?.entity;
  if (
    saved === undefined ||
    saved.scheduleId !== requested.scheduleId ||
    saved.position !== requested.position ||
    saved.version !== (requested.expectedVersion ?? 0) + 1 ||
    (previous !== null && saved.id !== previous.id)
  )
    return false;
  return matchesOccurrenceOverrides(requested.patch, saved, previous);
}

/** Compare every declared and untouched override after target and version correlation. */
export function matchesOccurrenceOverrides(
  patch: Extract<OccurrenceCommand, { command: "occurrence.update" }>["patch"],
  saved: OccurrenceChangeEntity,
  previous: OccurrenceChangeEntity | null,
): boolean {
  return occurrenceOverrideFields.every((field) => {
    const action = patch[field];
    if (action?.operation === "set") return saved[field] === action.value;
    if (action?.operation === "inherit") return !Object.hasOwn(saved, field);
    return (
      Object.hasOwn(saved, field) === Object.hasOwn(previous ?? {}, field) &&
      saved[field] === previous?.[field]
    );
  });
}
