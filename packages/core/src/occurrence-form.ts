import { z } from "zod";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { addTime } from "./dates.js";
import { entityDescriptionSchema, entityNameSchema } from "./entity-fields.js";
import { freezeFlowEntity } from "./flow-state.js";
import { scheduleEntityToProjection } from "./flows.js";
import { currencyToMinorUnits, formatCurrency } from "./money.js";
import {
  occurrenceCommandSchema,
  type OccurrenceCommand,
} from "./occurrence-changes.js";
import { occurrenceSchema, type Occurrence } from "./occurrences.js";
import { compareSortRanks, precedingSortRank } from "./order.js";
import {
  dateOnlySchema,
  DomainError,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  uuidSchema,
} from "./primitives.js";
import { lastPositionOnOrBefore } from "./schedules.js";
import type { AccountEntity } from "./accounts.js";
import type { CategoryEntity } from "./categories.js";

const targetSchema = z.strictObject({
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  dueDate: dateOnlySchema,
});
export type OccurrenceFormTarget = z.infer<typeof targetSchema>;

/** Open once from a complete read. Later refreshes never replace this draft baseline. */
export function occurrenceFormBaseline(
  snapshotInput: unknown,
  targetInput: unknown,
) {
  const data = budgetOccurrencesSchema.parse(snapshotInput);
  const target = targetSchema.parse(targetInput);
  const flow = data.flows.find((row) => row.id === target.flowId);
  const schedule = flow?.schedules.find((row) => row.id === target.scheduleId);
  if (data.budgetId !== target.budgetId || !flow || !schedule)
    throw new DomainError("missing_reference");
  const matches = (row: { scheduleId: string; position: number }) =>
    row.scheduleId === target.scheduleId && row.position === target.position;
  const timing = scheduleEntityToProjection(schedule).timing;
  const before =
    target.dueDate === "0001-01-01"
      ? timing.startingPosition - 1
      : lastPositionOnOrBefore(timing, addTime(target.dueDate, -1, "day"));
  if (
    target.position <= before ||
    target.position > lastPositionOnOrBefore(timing, target.dueDate) ||
    schedule.resolvedPositions.includes(target.position) ||
    schedule.deletedPositions.includes(target.position) ||
    data.history.some(matches)
  )
    throw new DomainError("invalid_input");
  const pinned = freezeFlowEntity(flow);
  const change = data.changes.find(matches);
  return Object.freeze({
    ...target,
    scopeRevision: data.scopeRevision,
    flow: pinned,
    schedule: pinned.schedules.find((row) => row.id === target.scheduleId)!,
    change: change === undefined ? null : Object.freeze(change),
  });
}
export type OccurrenceFormBaseline = ReturnType<typeof occurrenceFormBaseline>;

const draftSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  accountId: z.string().nullable(),
  transferToAccountId: z.string().nullable(),
  amountText: z.string(),
  payOnDate: z.string(),
  status: z.enum(["scheduled", "pending"]),
});
export type OccurrenceFormDraft = z.infer<typeof draftSchema>;
const inputSchema = z.strictObject({
  name: entityNameSchema,
  description: entityDescriptionSchema.unwrap(),
  accountId: uuidSchema,
  transferToAccountId: uuidSchema.nullable(),
  amount: nonnegativeMinorUnitsSchema,
  payOnDate: dateOnlySchema,
  status: draftSchema.shape.status,
});
export type OccurrenceFormInput = z.infer<typeof inputSchema>;

export function initialOccurrenceForm(
  baseline: OccurrenceFormBaseline,
  currency: string,
  locale: string,
): OccurrenceFormDraft {
  const { flow, schedule, change } = baseline;
  return {
    name: change?.name ?? flow.name,
    description:
      (change?.description === undefined
        ? flow.description
        : change.description) ?? "",
    accountId: change?.accountId ?? flow.accountId,
    transferToAccountId:
      change?.transferToAccountId === undefined
        ? flow.transferToAccountId
        : change.transferToAccountId,
    amountText: formatCurrency(
      change?.amount ?? schedule.amount,
      currency,
      locale,
    ),
    payOnDate: change?.payOnDate ?? baseline.dueDate,
    status: change?.status ?? "scheduled",
  };
}
/** Category is read-only; current references still have to belong to this budget. */
export function occurrenceFormInput(
  input: OccurrenceFormDraft,
  baseline: OccurrenceFormBaseline,
  accounts: readonly Readonly<AccountEntity>[],
  categories: readonly Readonly<CategoryEntity>[],
  currency: string,
  locale: string,
): OccurrenceFormInput | null {
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) return null;
  const { amountText, ...draft } = parsed.data;
  let amount: number | null = null;
  try {
    amount = currencyToMinorUnits(amountText, currency, locale);
  } catch {
    /* Invalid money remains a field validation failure. */
  }
  const result = inputSchema.safeParse({
    ...draft,
    description: draft.description.trim(),
    amount,
  });
  if (!result.success) return null;
  const fields = result.data;
  const categoryId = baseline.change?.categoryId ?? baseline.flow.categoryId;
  const category = categories.find(
    (row) => row.id === categoryId && row.budgetId === baseline.budgetId,
  );
  const hasAccount = (id: string | null) =>
    accounts.some((row) => row.id === id && row.budgetId === baseline.budgetId);
  if (!category || !hasAccount(fields.accountId)) return null;
  if (category.type === "transfer") {
    if (
      fields.accountId === fields.transferToAccountId ||
      !hasAccount(fields.transferToAccountId)
    )
      return null;
  } else if (fields.transferToAccountId !== null) return null;
  return fields;
}
export function occurrenceFormDirty(
  initial: OccurrenceFormDraft,
  current: OccurrenceFormDraft,
): boolean {
  return (
    JSON.stringify(draftSchema.parse(initial)) !==
    JSON.stringify(draftSchema.parse(current))
  );
}

function action<T>(
  saved: T | undefined,
  original: T,
  value: T,
): { operation: "inherit" } | { operation: "set"; value: T } | undefined {
  if (value === original)
    return saved === undefined ? undefined : { operation: "inherit" };
  return value === (saved === undefined ? original : saved)
    ? undefined
    : { operation: "set", value };
}

/** Preserve untouched overrides and payments; only the authoritative RPC changes financial state. */
export function occurrenceFormCommand(
  requestId: string,
  baseline: OccurrenceFormBaseline,
  input: OccurrenceFormInput,
  order: { budgetId: string; occurrences: readonly Occurrence[] },
): OccurrenceCommand | null {
  const fields = inputSchema.parse(input);
  const { flow, schedule, change } = baseline;
  const peers = z
    .strictObject({
      budgetId: uuidSchema,
      occurrences: z.array(occurrenceSchema),
    })
    .parse(order);
  if (peers.budgetId !== baseline.budgetId)
    throw new DomainError("invalid_input");
  const patch: Extract<
    OccurrenceCommand,
    { command: "occurrence.update" }
  >["patch"] = {
    name: action(change?.name, flow.name, fields.name),
    amount: action(change?.amount, schedule.amount, fields.amount),
    accountId: action(change?.accountId, flow.accountId, fields.accountId),
    transferToAccountId: action(
      change?.transferToAccountId,
      flow.transferToAccountId,
      fields.transferToAccountId,
    ),
    status: action(change?.status, "scheduled", fields.status),
  };
  const effectiveDescription =
    change?.description === undefined ? flow.description : change.description;
  if (fields.description !== (effectiveDescription ?? "").trim())
    patch.description = { operation: "set", value: fields.description };
  else if (
    fields.description === (flow.description ?? "").trim() &&
    change?.description !== undefined
  )
    patch.description = { operation: "inherit" };
  if (fields.status === "scheduled" && change?.paidDate !== undefined)
    patch.paidDate = { operation: "inherit" };
  if (fields.payOnDate !== (change?.payOnDate ?? baseline.dueDate)) {
    patch.payOnDate = action(
      change?.payOnDate,
      baseline.dueDate,
      fields.payOnDate,
    );
    if (fields.payOnDate === baseline.dueDate) {
      if (
        change?.sortOrder !== undefined &&
        change.sortOrder !== flow.sortOrder
      )
        patch.sortOrder = { operation: "inherit" };
    } else {
      const ranks = peers.occurrences
        .filter(
          (row) =>
            row.status !== "resolved" &&
            row.status !== "deleted" &&
            row.payOnDate === fields.payOnDate &&
            !(
              row.flowId === baseline.flowId &&
              row.scheduleId === baseline.scheduleId &&
              row.position === baseline.position
            ),
        )
        .map((row) => row.sortOrder)
        .sort(compareSortRanks);
      if (ranks.length > 0)
        patch.sortOrder = {
          operation: "set",
          value: precedingSortRank(ranks[0]!),
        };
      else if (change?.sortOrder !== undefined)
        patch.sortOrder = { operation: "inherit" };
    }
  }
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  );
  if (Object.keys(defined).length === 0) return null;
  return occurrenceCommandSchema.parse({
    command: "occurrence.update",
    requestId,
    budgetId: baseline.budgetId,
    flowId: baseline.flowId,
    scheduleId: baseline.scheduleId,
    position: baseline.position,
    expectedFlowVersion: flow.version,
    expectedVersion: change?.version ?? null,
    patch: defined,
  });
}

export function occurrenceFormReset(
  requestId: string,
  baseline: OccurrenceFormBaseline,
): OccurrenceCommand | null {
  if (baseline.change === null) return null;
  return occurrenceCommandSchema.parse({
    command: "occurrence.reset",
    requestId,
    budgetId: baseline.budgetId,
    flowId: baseline.flowId,
    scheduleId: baseline.scheduleId,
    position: baseline.position,
    expectedFlowVersion: baseline.flow.version,
    expectedVersion: baseline.change.version,
  });
}
