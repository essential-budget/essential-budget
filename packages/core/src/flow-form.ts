import { z } from "zod";
import {
  flowCommandSchema,
  flowEditorInputSchema,
  type FlowCommand,
  type FlowEditorInput,
  type FlowEntity,
} from "./flows.js";
import { freezeFlowEntity } from "./flow-state.js";
import type { AccountEntity } from "./accounts.js";
import type { CategoryEntity } from "./categories.js";
import { DomainError } from "./primitives.js";
import {
  initialScheduleForm,
  scheduleFormDraftSchema,
  scheduleFormInput,
} from "./schedule-form.js";

const flowFormDraftSchema = z
  .strictObject({
    name: z.string(),
    description: z.string().nullable(),
    bankDescription: z.string().nullable(),
    accountId: z.string().nullable(),
    categoryId: z.string().nullable(),
    transferToAccountId: z.string().nullable(),
    autoPay: z.boolean(),
    showProgress: z.boolean(),
    spansPeriod: z.boolean(),
    schedules: z.array(scheduleFormDraftSchema),
  })
  .refine(
    (value) =>
      new Set(value.schedules.map((schedule) => schedule.key)).size ===
      value.schedules.length,
  );
export type FlowFormDraft = z.infer<typeof flowFormDraftSchema>;

/** Pin a complete immutable aggregate once, including child identities and financial summaries. */
export function flowFormBaseline(
  flow: Readonly<FlowEntity>,
  current: readonly Readonly<FlowEntity>[],
): Readonly<FlowEntity> {
  const live = current.find(
    (row) => row.id === flow.id && row.budgetId === flow.budgetId,
  );
  return freezeFlowEntity(live && live.version >= flow.version ? live : flow);
}
export function initialFlowForm(
  flow: Readonly<FlowEntity> | null,
  today: string,
  currency: string,
  locale: string,
  firstKey: string,
): FlowFormDraft {
  return {
    name: flow?.name ?? "",
    description: flow?.description ?? null,
    bankDescription: flow?.bankDescription ?? null,
    accountId: flow?.accountId ?? null,
    categoryId: flow?.categoryId ?? null,
    transferToAccountId: flow?.transferToAccountId ?? null,
    autoPay: flow?.autoPay ?? false,
    showProgress: flow?.showProgress ?? false,
    spansPeriod: flow?.spansPeriod ?? false,
    schedules:
      flow === null
        ? [initialScheduleForm(null, today, currency, locale, firstKey)]
        : flow.schedules.map((schedule) =>
            initialScheduleForm(schedule, today, currency, locale, schedule.id),
          ),
  };
}
export function flowFormCategory(
  draft: FlowFormDraft,
  budgetId: string,
  categoryId: string,
  rows: readonly Readonly<CategoryEntity>[],
): FlowFormDraft {
  const category = rows.find(
    (row) => row.budgetId === budgetId && row.id === categoryId,
  );
  if (!category) throw new DomainError("missing_reference");
  const transfer = category.type === "transfer";
  return {
    ...draft,
    categoryId,
    transferToAccountId: transfer ? draft.transferToAccountId : null,
    showProgress: transfer ? false : draft.showProgress,
    spansPeriod: transfer ? false : draft.spansPeriod,
  };
}
/** Validate current, same-budget references as well as complete draft fields. SQL remains authoritative. */
export function flowFormInput(
  input: FlowFormDraft,
  budgetId: string,
  accounts: readonly Readonly<AccountEntity>[],
  categories: readonly Readonly<CategoryEntity>[],
  currency: string,
  locale: string,
): FlowEditorInput | null {
  const parsed = flowFormDraftSchema.safeParse(input);
  if (!parsed.success) return null;
  const { schedules, ...draft } = parsed.data;
  const category = categories.find(
    (row) => row.budgetId === budgetId && row.id === draft.categoryId,
  );
  if (
    !category ||
    !accounts.some(
      (row) => row.budgetId === budgetId && row.id === draft.accountId,
    )
  )
    return null;
  if (category.type === "transfer") {
    if (
      draft.accountId === draft.transferToAccountId ||
      !accounts.some(
        (row) =>
          row.budgetId === budgetId && row.id === draft.transferToAccountId,
      )
    )
      return null;
  } else if (draft.transferToAccountId !== null) return null;
  const children = schedules.map((schedule) =>
    scheduleFormInput(schedule, currency, locale, draft.spansPeriod),
  );
  if (children.some((child) => child === null)) return null;
  const result = flowEditorInputSchema.safeParse({
    ...draft,
    schedules: children,
  });
  return result.success ? result.data : null;
}
export function flowFormDirty(
  initial: FlowFormDraft,
  current: FlowFormDraft,
): boolean {
  const comparable = (draft: FlowFormDraft) =>
    JSON.stringify({
      ...draft,
      schedules: draft.schedules.map((schedule) => ({
        ...schedule,
        key: undefined,
        weekdays: [...schedule.weekdays].sort((a, b) => a - b),
        monthDays: [...schedule.monthDays].sort((a, b) => a - b),
      })),
    });
  return comparable(initial) !== comparable(current);
}
/** Assemble one complete save, keeping persisted child IDs inside the pinned aggregate. */
export type FlowFormReviews = Pick<
  Extract<FlowCommand, { command: "flow.update" }>,
  "scheduleRemovals" | "scheduleTimings" | "scheduleAmounts"
>;
export function flowFormCommand(
  requestId: string,
  budgetId: string,
  baseline: Readonly<FlowEntity> | null,
  input: FlowEditorInput,
  reviews: FlowFormReviews = {},
): FlowCommand {
  const { scheduleRemovals, scheduleTimings, scheduleAmounts } = reviews;
  const fields = flowEditorInputSchema.parse(input);
  if (baseline && baseline.budgetId !== budgetId)
    throw new DomainError("invalid_input");
  if (
    !baseline &&
    (scheduleRemovals !== undefined ||
      scheduleTimings !== undefined ||
      scheduleAmounts !== undefined)
  )
    throw new DomainError("invalid_input");
  const retained = new Set(baseline?.schedules.map((schedule) => schedule.id));
  if (
    fields.schedules.some(
      (schedule) => schedule.id !== undefined && !retained.has(schedule.id),
    )
  )
    throw new DomainError("invalid_input");
  return flowCommandSchema.parse(
    baseline
      ? {
          command: "flow.update",
          requestId,
          budgetId,
          flowId: baseline.id,
          expectedVersion: baseline.version,
          patch: fields,
          ...(scheduleRemovals === undefined ? {} : { scheduleRemovals }),
          ...(scheduleTimings === undefined ? {} : { scheduleTimings }),
          ...(scheduleAmounts === undefined ? {} : { scheduleAmounts }),
        }
      : { command: "flow.create", requestId, budgetId, input: fields },
  );
}
