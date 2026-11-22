import { z } from "zod";
import { historyStatusSchema } from "./history-status.js";
import {
  countSchema,
  dateOnlySchema,
  instantSchema,
  minorUnitsSchema,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { categorySchema } from "./occurrences.js";
import { scheduleTimingSchema } from "./schedules.js";

const labelSnapshot = z.strictObject({
  id: uuidSchema,
  name: z.string().min(1),
  iconName: z.string().nullable(),
});
export const accountSnapshotSchema = labelSnapshot.extend({
  type: z.enum(["checking", "savings"]),
});
export const categorySnapshotSchema = labelSnapshot
  .extend({
    type: categorySchema.shape.type,
    parent: labelSnapshot.nullable(),
    paletteIndex: countSchema.nullable(),
  })
  .refine((value) => value.parent === null || value.parent.id !== value.id);
export const scheduleSnapshotSchema = z.strictObject({
  id: uuidSchema,
  flowId: uuidSchema,
  amount: nonnegativeMinorUnitsSchema,
  timing: scheduleTimingSchema,
});

/** Historical identities and labels survive deletion of their live references. */
export const historyEntitySchema = z
  .strictObject({
    id: uuidSchema,
    budgetId: uuidSchema,
    flowId: uuidSchema.nullable(),
    scheduleId: uuidSchema,
    position: positionSchema,
    status: historyStatusSchema,
    dueDate: dateOnlySchema,
    payOnDate: dateOnlySchema,
    paidDate: dateOnlySchema.nullable(),
    name: z.string().min(1),
    description: z.string().nullable(),
    amount: minorUnitsSchema,
    budgetedAmount: minorUnitsSchema.nullable(),
    accountId: uuidSchema.nullable(),
    categoryId: uuidSchema.nullable(),
    transferToAccountId: uuidSchema.nullable(),
    accountSnapshot: accountSnapshotSchema,
    categorySnapshot: categorySnapshotSchema,
    transferSnapshot: accountSnapshotSchema.nullable(),
    scheduleSnapshot: scheduleSnapshotSchema,
    changeId: uuidSchema.nullable(),
    trackActuals: z.boolean(),
    transactionIds: z.array(uuidSchema),
    createdAt: instantSchema,
    updatedAt: instantSchema,
    version: versionSchema,
  })
  .refine(
    (value) =>
      value.accountId === null || value.accountId === value.accountSnapshot.id,
  )
  .refine(
    (value) =>
      value.categoryId === null ||
      value.categoryId === value.categorySnapshot.id,
  )
  .refine(
    (value) =>
      (value.categorySnapshot.type === "transfer") ===
      (value.transferSnapshot !== null),
  )
  .refine(
    (value) =>
      value.transferToAccountId === null ||
      value.transferToAccountId === value.transferSnapshot?.id,
  )
  .refine(
    (value) =>
      value.transferSnapshot === null ||
      value.transferSnapshot.id !== value.accountSnapshot.id,
  )
  .refine((value) => value.scheduleId === value.scheduleSnapshot.id)
  .refine(
    (value) =>
      value.flowId === null || value.flowId === value.scheduleSnapshot.flowId,
  )
  .refine(
    (value) =>
      new Set(value.transactionIds).size === value.transactionIds.length,
  );

export type AccountSnapshot = z.infer<typeof accountSnapshotSchema>;
export type CategorySnapshot = z.infer<typeof categorySnapshotSchema>;
export type ScheduleSnapshot = z.infer<typeof scheduleSnapshotSchema>;
export type HistoryEntity = z.infer<typeof historyEntitySchema>;
