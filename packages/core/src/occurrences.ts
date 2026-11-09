import { z } from "zod";
import {
  dateOnlySchema,
  decimalStringSchema,
  DomainError,
  minorUnitsSchema,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  safeInteger,
  uuidSchema,
} from "./primitives.js";
import { dateRangeSchema } from "./dates.js";
import { compareSortRanks } from "./order.js";
import {
  calculateOccurrenceAmounts,
  occurrenceStatusSchema,
  transactionSchema,
} from "./occurrence-amounts.js";
import {
  calculateEventDateRange,
  generateScheduleDueDates,
  scheduleSchema,
  scheduleDueDateAtPosition,
  type Schedule,
} from "./schedules.js";

export const accountSchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  balance: minorUnitsSchema,
});
export const categorySchema = z.strictObject({
  id: uuidSchema,
  type: z.enum(["income", "expense", "transfer"]),
  sortOrder: decimalStringSchema,
});
export const flowSchema = z.strictObject({
  id: uuidSchema,
  name: z.string().min(1),
  description: z.string().nullable(),
  accountId: uuidSchema,
  categoryId: uuidSchema,
  transferToAccountId: uuidSchema.nullable(),
  sortOrder: decimalStringSchema,
  spansPeriod: z.boolean(),
  schedules: z.array(scheduleSchema),
});
export const occurrenceChangeSchema = z.strictObject({
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  accountId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  transferToAccountId: uuidSchema.nullable().optional(),
  amount: nonnegativeMinorUnitsSchema.optional(),
  sortOrder: decimalStringSchema.optional(),
  status: occurrenceStatusSchema.optional(),
  payOnDate: dateOnlySchema.optional(),
  paidDate: dateOnlySchema.nullable().optional(),
  transactions: z.array(transactionSchema),
  actualAmount: minorUnitsSchema.nullable(),
});
export const occurrenceSchema = z.strictObject({
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  name: z.string(),
  description: z.string().nullable(),
  accountId: uuidSchema,
  categoryId: uuidSchema,
  direction: categorySchema.shape.type,
  transferToAccountId: uuidSchema.nullable(),
  dueDate: dateOnlySchema,
  payOnDate: dateOnlySchema,
  paidDate: dateOnlySchema.nullable(),
  status: occurrenceStatusSchema,
  plannedAmount: minorUnitsSchema,
  effectiveAmount: minorUnitsSchema,
  remainingAmount: minorUnitsSchema,
  balanceAmount: minorUnitsSchema,
  transactionTotal: nonnegativeMinorUnitsSchema,
  projectedAmount: minorUnitsSchema,
  transactions: z.array(transactionSchema),
  sortOrder: decimalStringSchema,
  categorySortOrder: decimalStringSchema,
  period: dateRangeSchema.nullable(),
});
export type Account = z.infer<typeof accountSchema>;
export type Category = z.infer<typeof categorySchema>;
export type Flow = z.infer<typeof flowSchema>;
export type OccurrenceChange = z.infer<typeof occurrenceChangeSchema>;
export type Occurrence = z.infer<typeof occurrenceSchema>;
const calculationFields = {
  flows: z.array(flowSchema),
  accounts: z.array(accountSchema),
  categories: z.array(categorySchema),
  changes: z.array(occurrenceChangeSchema),
  locale: z.string().min(1),
};
export const flowCalculationSchema = z
  .strictObject({
    ...calculationFields,
    until: dateOnlySchema,
    from: dateOnlySchema.nullable(),
  })
  .refine((value) => value.from === null || value.from <= value.until);
export type FlowCalculation = z.infer<typeof flowCalculationSchema>;
export const occurrencePositionSchema = z.strictObject({
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
});
export const selectedFlowCalculationSchema = z.strictObject({
  ...calculationFields,
  positions: z.array(occurrencePositionSchema),
});
export type SelectedFlowCalculation = z.infer<
  typeof selectedFlowCalculationSchema
>;
export type OccurrencePosition = z.infer<typeof occurrencePositionSchema>;

function assertUnique(ids: readonly string[]): void {
  if (new Set(ids).size !== ids.length)
    throw new DomainError("duplicate_identity");
}
/** Inputs are authorized snapshots. This projection never authorizes a database write. */
export function calculateFlowEvents(input: FlowCalculation): Occurrence[] {
  const parsed = flowCalculationSchema.parse(input);
  return calculateEvents(parsed, (schedule) =>
    generateScheduleDueDates(schedule.timing, parsed.until)
      .map((dueDate, index) => ({
        dueDate,
        position: safeInteger(
          BigInt(schedule.timing.startingPosition) + BigInt(index),
        ),
      }))
      .filter(({ dueDate }) => parsed.from === null || dueDate >= parsed.from),
  );
}

/** Calculate exact requested ordinals through the same financial projection and ordering. */
export function calculateSelectedFlowEvents(
  input: SelectedFlowCalculation,
): Occurrence[] {
  const parsed = selectedFlowCalculationSchema.parse(input);
  assertUnique(
    parsed.positions.map((row) => `${row.scheduleId}:${row.position}`),
  );
  const members = new Set(
    parsed.flows.flatMap((flow) =>
      flow.schedules.map((schedule) => `${flow.id}:${schedule.id}`),
    ),
  );
  const positionsBySchedule = new Map<string, number[]>();
  for (const row of parsed.positions) {
    if (!members.has(`${row.flowId}:${row.scheduleId}`))
      throw new DomainError("missing_reference");
    const positions = positionsBySchedule.get(row.scheduleId) ?? [];
    positions.push(row.position);
    positionsBySchedule.set(row.scheduleId, positions);
  }
  return calculateEvents(parsed, (schedule) =>
    (positionsBySchedule.get(schedule.id) ?? []).map((position) => {
      const dueDate = scheduleDueDateAtPosition(schedule.timing, position);
      if (dueDate === null) throw new DomainError("invalid_schedule");
      return { position, dueDate };
    }),
  );
}

function calculateEvents(
  {
    flows,
    accounts,
    categories,
    changes,
    locale,
  }: Pick<FlowCalculation, keyof typeof calculationFields>,
  datesFor: (schedule: Schedule) => { position: number; dueDate: string }[],
): Occurrence[] {
  assertUnique(flows.map((flow) => flow.id));
  assertUnique(accounts.map((account) => account.id));
  assertUnique(categories.map((category) => category.id));
  assertUnique(
    flows.flatMap((flow) => flow.schedules.map((schedule) => schedule.id)),
  );
  assertUnique(
    changes.map((change) => `${change.scheduleId}:${change.position}`),
  );
  assertUnique(
    changes.flatMap((change) =>
      change.transactions.map((transaction) => transaction.id),
    ),
  );
  for (const change of changes) {
    if (
      !flows.some(
        (flow) =>
          flow.id === change.flowId &&
          flow.schedules.some((schedule) => schedule.id === change.scheduleId),
      )
    )
      throw new DomainError("missing_reference");
  }
  const events: Occurrence[] = [];
  for (const flow of flows)
    for (const schedule of flow.schedules) {
      for (const { position, dueDate } of datesFor(schedule)) {
        if (schedule.deletedPositions.includes(position)) continue;
        const change = changes.find(
          (value) =>
            value.scheduleId === schedule.id && value.position === position,
        );
        const accountId = change?.accountId ?? flow.accountId;
        const categoryId = change?.categoryId ?? flow.categoryId;
        const category = categories.find((value) => value.id === categoryId);
        if (!category || !accounts.some((account) => account.id === accountId))
          throw new DomainError("missing_reference");
        const transferToAccountId =
          change?.transferToAccountId === undefined
            ? flow.transferToAccountId
            : change.transferToAccountId;
        if (
          category.type === "transfer" &&
          (transferToAccountId === accountId ||
            !accounts.some((account) => account.id === transferToAccountId))
        )
          throw new DomainError("missing_reference");
        if (category.type !== "transfer" && transferToAccountId !== null)
          throw new DomainError("invalid_input");
        const status = schedule.resolvedPositions.includes(position)
          ? "resolved"
          : (change?.status ?? "scheduled");
        const transactions = change?.transactions ?? [];
        const amounts = calculateOccurrenceAmounts({
          amount: change?.amount ?? schedule.amount,
          direction: category.type,
          status,
          transactions,
          actualAmount: change?.actualAmount ?? null,
        });
        events.push(
          occurrenceSchema.parse({
            flowId: flow.id,
            scheduleId: schedule.id,
            position,
            name: change?.name ?? flow.name,
            description:
              change?.description === undefined
                ? flow.description
                : change.description,
            accountId,
            categoryId,
            direction: category.type,
            transferToAccountId,
            dueDate,
            payOnDate: change?.payOnDate ?? dueDate,
            paidDate: change?.paidDate ?? null,
            status,
            ...amounts,
            transactions,
            sortOrder: change?.sortOrder ?? flow.sortOrder,
            categorySortOrder: category.sortOrder,
            period: flow.spansPeriod
              ? calculateEventDateRange(schedule.timing, dueDate)
              : null,
          }),
        );
      }
    }
  const priority = { income: 0, transfer: 1, expense: 2 };
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  return events.sort(
    (a, b) =>
      a.payOnDate.localeCompare(b.payOnDate, "en") ||
      priority[a.direction] - priority[b.direction] ||
      compareSortRanks(a.sortOrder, b.sortOrder) ||
      compareSortRanks(a.categorySortOrder, b.categorySortOrder) ||
      collator.compare(a.name, b.name) ||
      a.flowId.localeCompare(b.flowId, "en") ||
      a.scheduleId.localeCompare(b.scheduleId, "en") ||
      a.position - b.position,
  );
}
