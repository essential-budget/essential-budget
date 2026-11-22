import { z } from "zod";
import { occurrenceSchema } from "./occurrences.js";
import { dateOnlySchema } from "./primitives.js";

export const plannerMoveTargetSchema = z.strictObject({
  eventId: z.string().min(1),
  payOnDate: dateOnlySchema,
  afterId: z.string().min(1).nullable(),
});
export type PlannerMoveTarget = z.infer<typeof plannerMoveTargetSchema>;

const openOccurrenceSchema = occurrenceSchema
  .pick({
    flowId: true,
    scheduleId: true,
    position: true,
    name: true,
    dueDate: true,
    payOnDate: true,
    status: true,
  })
  .extend({ status: z.enum(["scheduled", "pending"]) });
/** Small original display context survives recovery even when only peers need rank repairs. */
export const plannerMoveContextSchema = z
  .strictObject({
    target: plannerMoveTargetSchema,
    moving: openOccurrenceSchema,
    anchor: openOccurrenceSchema.nullable(),
  })
  .refine(
    ({ target, moving, anchor }) =>
      target.eventId === `${moving.scheduleId}:${moving.position}` &&
      target.afterId !== target.eventId &&
      (anchor === null
        ? target.afterId === null
        : target.afterId === `${anchor.scheduleId}:${anchor.position}` &&
          anchor.payOnDate === target.payOnDate),
  );

/** Keep display context independent of unrelated payment counts and financial calculations. */
export function plannerMoveContext(
  target: unknown,
  moving: unknown,
  anchor: unknown,
) {
  const display = openOccurrenceSchema.strip();
  return plannerMoveContextSchema.parse({
    target,
    moving: display.parse(moving),
    anchor: anchor === null ? null : display.parse(anchor),
  });
}
