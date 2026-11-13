import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { budgetContentsRequestSchema } from "./budget-contents.js";
import { budgetPermissionSchema } from "./budgets.js";
import { categoryEntitySchema } from "./categories.js";
import { flowEntitySchema, scheduleEntityToProjection } from "./flows.js";
import { historyEntitySchema } from "./history.js";
import { occurrenceChangeEntitySchema } from "./occurrence-changes.js";
import {
  projectFlowOccurrences,
  projectSelectedFlowOccurrences,
  type OccurrenceProjectionInput,
} from "./occurrence-projection.js";
import {
  occurrenceChangeSchema,
  type FlowCalculation,
  type OccurrenceChange,
  type OccurrencePosition,
} from "./occurrences.js";
import { countSchema, uuidSchema } from "./primitives.js";
import { transactionEntitySchema } from "./transactions.js";

export const budgetOccurrencesRequestSchema = budgetContentsRequestSchema;
const key = (value: { scheduleId: string; position: number }) =>
  `${value.scheduleId}:${value.position}`;
const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;
const snapshotSchema = z.strictObject({
  budgetId: uuidSchema,
  permission: budgetPermissionSchema,
  scopeRevision: countSchema,
  accounts: z.array(accountEntitySchema),
  categories: z.array(categoryEntitySchema),
  flows: z.array(flowEntitySchema),
  changes: z.array(occurrenceChangeEntitySchema),
  openTransactions: z.array(
    transactionEntitySchema.extend({ flowId: uuidSchema, historyId: z.null() }),
  ),
  history: z.array(historyEntitySchema),
});

/** One database snapshot, including open payments that have no customization row. */
export const budgetOccurrencesSchema = snapshotSchema
  .refine((value) =>
    [
      value.accounts,
      value.categories,
      value.flows,
      value.changes,
      value.openTransactions,
      value.history,
    ].every(
      (rows) =>
        unique(rows.map((row) => row.id)) &&
        rows.every((row) => row.budgetId === value.budgetId),
    ),
  )
  .refine((value) => {
    const schedules = value.flows.flatMap((flow) => flow.schedules);
    const parents = new Map(
      schedules.map((schedule) => [schedule.id, schedule.flowId]),
    );
    return (
      parents.size === schedules.length &&
      [...value.changes, ...value.openTransactions].every(
        (row) => parents.get(row.scheduleId) === row.flowId,
      )
    );
  })
  .refine(
    (value) => unique(value.changes.map(key)) && unique(value.history.map(key)),
  )
  .refine((value) => unique(value.history.flatMap((row) => row.transactionIds)))
  .refine((value) => {
    const history = new Map(value.history.map((row) => [key(row), row]));
    const schedules = new Map(
      value.flows.flatMap((flow) =>
        flow.schedules.map((schedule) => [schedule.id, schedule] as const),
      ),
    );
    for (const schedule of schedules.values()) {
      const removed = new Set(schedule.removedHistoryPositions ?? []);
      for (const position of schedule.resolvedPositions)
        if (
          removed.has(position)
            ? history.has(key({ scheduleId: schedule.id, position }))
            : history.get(key({ scheduleId: schedule.id, position }))
                ?.status !== "resolved"
        )
          return false;
      for (const position of schedule.deletedPositions)
        if (
          removed.has(position)
            ? history.has(key({ scheduleId: schedule.id, position }))
            : history.get(key({ scheduleId: schedule.id, position }))
                ?.status !== "deleted"
        )
          return false;
    }
    return value.history.every((row) => {
      const live = schedules.get(row.scheduleId);
      return live === undefined || live.flowId === row.scheduleSnapshot.flowId;
    });
  })
  .refine((value) => {
    const closed = new Set(value.history.map(key));
    const archivedPayments = new Set(
      value.history.flatMap((row) => row.transactionIds),
    );
    for (const flow of value.flows)
      for (const schedule of flow.schedules)
        for (const position of [
          ...schedule.resolvedPositions,
          ...schedule.deletedPositions,
        ])
          closed.add(key({ scheduleId: schedule.id, position }));
    return value.openTransactions.every(
      (row) => !closed.has(key(row)) && !archivedPayments.has(row.id),
    );
  });
export type BudgetOccurrences = z.infer<typeof budgetOccurrencesSchema>;

export function matchesBudgetOccurrences(
  request: unknown,
  result: unknown,
): boolean {
  const expected = budgetOccurrencesRequestSchema.safeParse(request);
  const actual = budgetOccurrencesSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId
  );
}

// Select calculation fields only after strict persisted-entity validation.
const calculationChangeSchema = occurrenceChangeSchema
  .omit({ transactions: true, actualAmount: true })
  .strip();

/** Shared calculation inputs preserve payment-only occurrences and archived guards. */
export function budgetOccurrenceProjectionInput(
  input: BudgetOccurrences,
  window: Pick<FlowCalculation, "from" | "until" | "locale">,
): OccurrenceProjectionInput {
  const projection = budgetOccurrenceCalculationInput(input);
  return { ...projection, current: { ...projection.current, ...window } };
}

/** Project exact open ordinals without generating unrelated due-date windows. */
export function projectBudgetOccurrencePositions(
  input: BudgetOccurrences,
  positions: readonly OccurrencePosition[],
  locale: string,
) {
  const projection = budgetOccurrenceCalculationInput(input);
  return projectSelectedFlowOccurrences({
    ...projection,
    current: { ...projection.current, positions: [...positions], locale },
  });
}

function budgetOccurrenceCalculationInput(input: BudgetOccurrences) {
  const data = budgetOccurrencesSchema.parse(input);
  const changes = new Map<string, OccurrenceChange>(
    data.changes.map((row) => [
      key(row),
      {
        ...calculationChangeSchema.parse(row),
        transactions: [],
        actualAmount: null,
      },
    ]),
  );
  for (const payment of data.openTransactions) {
    if (payment.balanceState === "inert") continue;
    const occurrence = changes.get(key(payment)) ?? {
      flowId: payment.flowId,
      scheduleId: payment.scheduleId,
      position: payment.position,
      transactions: [],
      actualAmount: null,
    };
    occurrence.transactions.push({
      id: payment.id,
      amount: payment.amount,
      balanceState: payment.balanceState,
    });
    changes.set(key(payment), occurrence);
  }
  return {
    budgetId: data.budgetId,
    history: data.history,
    current: {
      accounts: data.accounts.map(({ id, name, balance }) => ({
        id,
        name,
        balance,
      })),
      categories: data.categories.map(({ id, type, sortOrder }) => ({
        id,
        type,
        sortOrder,
      })),
      flows: data.flows.map((flow) => ({
        id: flow.id,
        name: flow.name,
        description: flow.description,
        accountId: flow.accountId,
        categoryId: flow.categoryId,
        transferToAccountId: flow.transferToAccountId,
        sortOrder: flow.sortOrder,
        spansPeriod: flow.spansPeriod,
        schedules: flow.schedules.map(scheduleEntityToProjection),
      })),
      changes: [...changes.values()],
    },
  };
}

export function projectBudgetOccurrences(
  input: BudgetOccurrences,
  window: Pick<FlowCalculation, "from" | "until" | "locale">,
) {
  return projectFlowOccurrences(budgetOccurrenceProjectionInput(input, window));
}
