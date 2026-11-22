import { z } from "zod";
import {
  databaseTextSchema,
  entityDescriptionSchema,
  entityNameSchema,
  sortRankSchema,
  storedEntityNameSchema,
} from "./entity-fields.js";
import {
  countSchema,
  instantSchema,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import {
  monthlyScheduleTimingSchema,
  oneTimeScheduleTimingSchema,
  scheduleSchema,
  scheduleTimingSchema,
  weeklyScheduleTimingSchema,
  type Schedule,
} from "./schedules.js";

const metadata = {
  id: uuidSchema,
  budgetId: uuidSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
  version: versionSchema,
};
const child = {
  ...metadata,
  flowId: uuidSchema,
  amount: nonnegativeMinorUnitsSchema,
  resolvedPositions: z.array(positionSchema),
  deletedPositions: z.array(positionSchema),
  removedHistoryPositions: z.array(positionSchema).min(1).optional(),
};
const emptyDays = z.array(z.never()).length(0);
const scheduleBaseSchema = z.discriminatedUnion("kind", [
  oneTimeScheduleTimingSchema.extend({
    ...child,
    startDate: z.null(),
    intervalEvery: z.null(),
    weekdays: emptyDays,
    monthDays: emptyDays,
  }),
  weeklyScheduleTimingSchema.extend({
    ...child,
    oneTimeDate: z.null(),
    monthDays: emptyDays,
  }),
  monthlyScheduleTimingSchema.extend({
    ...child,
    oneTimeDate: z.null(),
    weekdays: emptyDays,
  }),
]);
function projectSchedule(value: z.infer<typeof scheduleBaseSchema>): Schedule {
  const common = {
    endDate: value.endDate,
    startingPosition: value.startingPosition,
  };
  const timing =
    value.kind === "one-time"
      ? { ...common, kind: value.kind, oneTimeDate: value.oneTimeDate }
      : value.kind === "weekly"
        ? {
            ...common,
            kind: value.kind,
            startDate: value.startDate,
            intervalEvery: value.intervalEvery,
            weekdays: value.weekdays,
          }
        : {
            ...common,
            kind: value.kind,
            startDate: value.startDate,
            intervalEvery: value.intervalEvery,
            monthDays: value.monthDays,
          };
  return {
    id: value.id,
    amount: value.amount,
    timing,
    resolvedPositions: value.resolvedPositions,
    deletedPositions: value.deletedPositions,
  };
}
export const scheduleEntitySchema = scheduleBaseSchema
  .refine((value) => scheduleSchema.safeParse(projectSchedule(value)).success)
  .refine((value) => {
    const removed = value.removedHistoryPositions ?? [];
    const closed = new Set([
      ...value.resolvedPositions,
      ...value.deletedPositions,
    ]);
    return (
      new Set(removed).size === removed.length &&
      removed.every((position) => closed.has(position))
    );
  });
export type ScheduleEntity = z.infer<typeof scheduleEntitySchema>;
export function scheduleEntityToProjection(value: ScheduleEntity): Schedule {
  return projectSchedule(scheduleEntitySchema.parse(value));
}

const scheduleInputSchema = z.strictObject({
  amount: nonnegativeMinorUnitsSchema,
  timing: scheduleTimingSchema,
});
export const scheduleEditorInputSchema = scheduleInputSchema.extend({
  id: uuidSchema.optional(),
});
export type ScheduleEditorInput = z.infer<typeof scheduleEditorInputSchema>;
const updatedSchedulesSchema = z
  .array(scheduleEditorInputSchema)
  .refine((values) => {
    const ids = values.flatMap((value) =>
      value.id === undefined ? [] : [value.id],
    );
    return new Set(ids).size === ids.length;
  });
const writable = {
  name: entityNameSchema,
  description: entityDescriptionSchema,
  accountId: uuidSchema,
  categoryId: uuidSchema,
  transferToAccountId: uuidSchema.nullable(),
  autoPay: z.boolean(),
  showProgress: z.boolean(),
  spansPeriod: z.boolean(),
  sortOrder: sortRankSchema,
  bankDescription: databaseTextSchema.nullable(),
};
export const flowEditorInputSchema = z
  .strictObject({
    ...writable,
    schedules: updatedSchedulesSchema,
  })
  .omit({ sortOrder: true });
export type FlowEditorInput = z.infer<typeof flowEditorInputSchema>;
export const flowEntitySchema = z
  .strictObject({
    ...metadata,
    ...writable,
    name: storedEntityNameSchema,
    schedules: z.array(scheduleEntitySchema),
  })
  .refine((value) => value.accountId !== value.transferToAccountId)
  .refine((value) =>
    value.schedules.every(
      (schedule) =>
        schedule.flowId === value.id && schedule.budgetId === value.budgetId,
    ),
  )
  .refine(
    (value) =>
      new Set(value.schedules.map((schedule) => schedule.id)).size ===
      value.schedules.length,
  );
export const flowOrderSchema = z
  .array(z.strictObject({ flowId: uuidSchema, expectedVersion: versionSchema }))
  .min(1)
  .refine(
    (order) =>
      new Set(order.map((entry) => entry.flowId)).size === order.length,
  );
export type FlowOrder = z.infer<typeof flowOrderSchema>;
export const flowScheduleRemovalReviewSchema = z.strictObject({
  expectedScopeRevision: countSchema,
  schedules: z
    .array(
      z.strictObject({
        scheduleId: uuidSchema,
        expectedVersion: versionSchema,
      }),
    )
    .min(1)
    .refine(
      (entries) =>
        new Set(entries.map((entry) => entry.scheduleId)).size ===
        entries.length,
    ),
});
export type FlowScheduleRemovalReview = z.infer<
  typeof flowScheduleRemovalReviewSchema
>;
export const flowScheduleTimingReviewSchema = z.strictObject({
  expectedScopeRevision: countSchema,
  schedules: z
    .array(
      z.strictObject({
        scheduleId: uuidSchema,
        expectedVersion: versionSchema,
        timing: scheduleTimingSchema,
      }),
    )
    .min(1)
    .refine(
      (entries) =>
        new Set(entries.map((entry) => entry.scheduleId)).size ===
        entries.length,
    ),
});
export type FlowScheduleTimingReview = z.infer<
  typeof flowScheduleTimingReviewSchema
>;
export const flowScheduleAmountReviewSchema = z.strictObject({
  expectedScopeRevision: countSchema,
  schedules: z
    .array(
      z.strictObject({
        scheduleId: uuidSchema,
        expectedVersion: versionSchema,
        amount: nonnegativeMinorUnitsSchema,
      }),
    )
    .min(1)
    .refine(
      (entries) =>
        new Set(entries.map((entry) => entry.scheduleId)).size ===
        entries.length,
    ),
});
export type FlowScheduleAmountReview = z.infer<
  typeof flowScheduleAmountReviewSchema
>;
export const flowCommandSchema = z.discriminatedUnion("command", [
  z
    .strictObject({
      command: z.literal("flow.delete"),
      requestId: uuidSchema,
      budgetId: uuidSchema,
      flowId: uuidSchema,
      expectedVersion: versionSchema,
      expectedScopeRevision: countSchema,
      replacement: z
        .strictObject({
          flowId: uuidSchema,
          expectedVersion: versionSchema,
        })
        .nullable(),
    })
    .refine((value) => value.replacement?.flowId !== value.flowId),
  z.strictObject({
    command: z.literal("flow.reorder"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    order: flowOrderSchema,
  }),
  z.strictObject({
    command: z.literal("flow.create"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    input: z
      .strictObject({
        ...writable,
        description: writable.description.default(null),
        transferToAccountId: writable.transferToAccountId.default(null),
        autoPay: writable.autoPay.default(false),
        showProgress: writable.showProgress.default(false),
        spansPeriod: writable.spansPeriod.default(false),
        bankDescription: writable.bankDescription.default(null),
        sortOrder: sortRankSchema.optional(),
        schedules: z.array(scheduleInputSchema).default([]),
      })
      .refine((value) => value.accountId !== value.transferToAccountId),
  }),
  z
    .strictObject({
      command: z.literal("flow.update"),
      requestId: uuidSchema,
      budgetId: uuidSchema,
      flowId: uuidSchema,
      expectedVersion: versionSchema,
      scheduleRemovals: flowScheduleRemovalReviewSchema.optional(),
      scheduleTimings: flowScheduleTimingReviewSchema.optional(),
      scheduleAmounts: flowScheduleAmountReviewSchema.optional(),
      patch: z
        .strictObject({ ...writable, schedules: updatedSchedulesSchema })
        .partial()
        .refine((value) =>
          Object.values(value).some((field) => field !== undefined),
        )
        .refine(
          (value) =>
            value.accountId === undefined ||
            value.accountId !== value.transferToAccountId,
        ),
    })
    .refine(
      (value) =>
        value.scheduleRemovals === undefined ||
        (value.patch.schedules !== undefined &&
          value.scheduleRemovals.schedules.every(
            (removed) =>
              !value.patch.schedules!.some(
                (retained) => retained.id === removed.scheduleId,
              ),
          )),
    )
    .refine((value) => {
      const review = value.scheduleTimings;
      if (review === undefined) return true;
      if (
        value.patch.schedules === undefined ||
        (value.scheduleRemovals !== undefined &&
          value.scheduleRemovals.expectedScopeRevision !==
            review.expectedScopeRevision)
      )
        return false;
      return review.schedules.every((entry) => {
        const proposed = value.patch.schedules!.find(
          (schedule) => schedule.id === entry.scheduleId,
        );
        return (
          proposed !== undefined &&
          JSON.stringify(proposed.timing) === JSON.stringify(entry.timing)
        );
      });
    })
    .refine((value) => {
      const review = value.scheduleAmounts;
      if (review === undefined) return true;
      if (
        value.patch.schedules === undefined ||
        ![value.scheduleRemovals, value.scheduleTimings].every(
          (other) =>
            other === undefined ||
            other.expectedScopeRevision === review.expectedScopeRevision,
        )
      )
        return false;
      return review.schedules.every((entry) => {
        const proposed = value.patch.schedules!.find(
          (schedule) => schedule.id === entry.scheduleId,
        );
        const timing = value.scheduleTimings?.schedules.find(
          (schedule) => schedule.scheduleId === entry.scheduleId,
        );
        return (
          proposed !== undefined &&
          proposed.amount === entry.amount &&
          (timing === undefined ||
            timing.expectedVersion === entry.expectedVersion)
        );
      });
    }),
]);
export const flowMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    entities: z
      .array(
        z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
      )
      .refine(
        (entries) =>
          new Set(entries.map(({ entity }) => entity.id)).size ===
          entries.length,
      )
      .refine((entries) => {
        const ids = entries.flatMap(({ entity }) =>
          entity.schedules.map((schedule) => schedule.id),
        );
        return new Set(ids).size === ids.length;
      }),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("flow"),
          id: uuidSchema,
          budgetId: uuidSchema,
          version: versionSchema,
        }),
      )
      .max(1),
    scopeRevision: positionSchema,
  })
  .refine((value) =>
    value.deleted.length === 1
      ? value.entities.length === 0
      : value.entities.length > 0,
  );
export type FlowEntity = z.infer<typeof flowEntitySchema>;
export type FlowCommand = z.infer<typeof flowCommandSchema>;
export type FlowMutationResult = z.infer<typeof flowMutationResultSchema>;

/** Schema-validated parent content, preserving all child metadata and original creation time. */
export function flowContentWithoutVersion(flow: FlowEntity): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(flow).filter(
        ([key]) => key !== "version" && key !== "updatedAt",
      ),
    ),
  );
}
