import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { jobYieldRequestSchema } from "./job-execution.js";
import {
  budgetPortableKinds,
  portablePartMaxBytes,
} from "./portable-manifest.js";
import { recoveryRecipientSchema } from "./recovery-keys.js";
import {
  snapshotCursorSchema,
  snapshotFragmentSchema,
  decodeSnapshotFragment,
} from "./snapshot-fragment.js";
export { snapshotCursorSchema } from "./snapshot-fragment.js";

const entity = z.enum(budgetPortableKinds);
export type SnapshotCursor = z.infer<typeof snapshotCursorSchema>;
export const snapshotReadRequestSchema = jobYieldRequestSchema.extend({
  cursor: snapshotCursorSchema,
  limitBytes: countSchema.positive().max(portablePartMaxBytes),
});
export type SnapshotReadRequest = z.infer<typeof snapshotReadRequestSchema>;
export const snapshotPartSchema = z.strictObject({
  state: z.literal("snapshot-part"),
  generationId: uuidSchema,
  entity,
  offset: countSchema,
  ...snapshotFragmentSchema.shape,
  recipient: recoveryRecipientSchema,
});
export type SnapshotPart = z.infer<typeof snapshotPartSchema>;
export const snapshotReadResultSchema = z.discriminatedUnion("state", [
  snapshotPartSchema,
  z.strictObject({
    state: z.enum(["lease-lost", "cancelled", "denied", "capture-required"]),
  }),
]);
export type SnapshotReadResult = z.infer<typeof snapshotReadResultSchema>;
export const snapshotReadContextSchema = z
  .strictObject({
    generationId: uuidSchema,
    recipient: recoveryRecipientSchema,
    rowCount: countSchema.positive(),
    cursor: snapshotCursorSchema,
    limitBytes: countSchema.positive().max(portablePartMaxBytes),
    offsets: z.partialRecord(entity, countSchema),
  })
  .refine((value) => value.cursor.row <= value.rowCount);
export type SnapshotReadContext = z.infer<typeof snapshotReadContextSchema>;

/** Validate one immutable fragment without requiring complete rows or UTF-8 characters. */
export async function decodeSnapshotPart(
  input: unknown,
  expectation: unknown,
): Promise<{ part: SnapshotPart; bytes: Uint8Array }> {
  const parsed = snapshotPartSchema.safeParse(input),
    expected = snapshotReadContextSchema.safeParse(expectation);
  if (!parsed.success || !expected.success)
    throw new DomainError("invalid_input");
  const part = parsed.data,
    context = expected.data;
  if (
    part.generationId !== context.generationId ||
    part.recipient !== context.recipient ||
    part.offset !== (context.offsets[part.entity] ?? 0) ||
    !Number.isSafeInteger(part.offset + part.byteCount)
  )
    throw new DomainError("invalid_input");
  return { part, bytes: await decodeSnapshotFragment(part, context) };
}
