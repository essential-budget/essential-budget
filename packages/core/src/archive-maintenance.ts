import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { platformErrorSchema } from "./errors.js";

const target = { requestId: uuidSchema, sequence: countSchema.positive() };
export const archiveMaintenanceCommandSchema = z.strictObject(target);
export type ArchiveMaintenanceCommand = z.infer<
  typeof archiveMaintenanceCommandSchema
>;
export const archiveMaintenanceNoticeSchema = z.discriminatedUnion("state", [
  z.strictObject({
    ...target,
    state: z.literal("progress"),
    outcome: z.enum(["complete", "busy", "pending", "foreign", "more"]),
  }),
  z.strictObject({ ...target, state: z.literal("complete") }),
  z.strictObject({
    ...target,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type ArchiveMaintenanceNotice = z.infer<
  typeof archiveMaintenanceNoticeSchema
>;
/** Each acknowledgement permits one bounded discovery step, with no job data. */
export function requireArchiveMaintenanceNotice(
  command: ArchiveMaintenanceCommand,
  value: unknown,
) {
  const expected = archiveMaintenanceCommandSchema.parse(command),
    result = archiveMaintenanceNoticeSchema.parse(value);
  if (
    result.requestId !== expected.requestId ||
    result.sequence !== expected.sequence
  )
    throw new DomainError("recovery_invalid");
  return result;
}
