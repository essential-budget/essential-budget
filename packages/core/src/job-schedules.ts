import { z } from "zod";
import { instantSchema, uuidSchema, versionSchema } from "./primitives.js";
import { timeZoneSchema } from "./dates.js";
import { resourceScopeSchema } from "./changes.js";
import { jobKindSchema } from "./jobs.js";

export const jobCadenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("interval"),
    intervalSeconds: versionSchema,
  }),
  z.strictObject({
    kind: z.literal("daily"),
    hour: z.number().int().min(0).max(23),
  }),
  z.strictObject({
    kind: z.literal("weekly"),
    hour: z.number().int().min(0).max(23),
    weekday: z.number().int().min(1).max(7),
  }),
]);
const missedPolicySchema = z.enum(["run-once", "skip"]);

export const jobScheduleSchema = z.strictObject({
  id: uuidSchema,
  scope: resourceScopeSchema,
  jobKind: jobKindSchema,
  cadence: jobCadenceSchema,
  timezone: timeZoneSchema,
  missedPolicy: missedPolicySchema,
  enabled: z.boolean(),
  nextRunAt: instantSchema,
  lastRunAt: instantSchema.nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  version: versionSchema,
});
export type JobSchedule = z.infer<typeof jobScheduleSchema>;
export const jobScheduleReadSchema = z.strictObject({ scheduleId: uuidSchema });
export type JobScheduleRead = z.infer<typeof jobScheduleReadSchema>;

// Feature commands own schedule creation and job parameters; this updates an
// existing authorized schedule without accepting an executable job selector.
export const jobScheduleUpdateSchema = jobScheduleReadSchema.extend({
  requestId: uuidSchema,
  expectedVersion: versionSchema,
  patch: z
    .strictObject({
      cadence: jobCadenceSchema.optional(),
      timezone: timeZoneSchema.optional(),
      missedPolicy: missedPolicySchema.optional(),
      enabled: z.boolean().optional(),
    })
    .refine((value) =>
      Object.values(value).some((field) => field !== undefined),
    ),
});
export type JobScheduleUpdate = z.infer<typeof jobScheduleUpdateSchema>;
export const jobScheduleResultSchema = z.strictObject({
  requestId: uuidSchema,
  schedule: jobScheduleSchema,
});
export type JobScheduleResult = z.infer<typeof jobScheduleResultSchema>;
