import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { jobYieldRequestSchema } from "./job-execution.js";
import {
  budgetPortableKinds,
  portablePartMaxBytes,
} from "./portable-manifest.js";
import { recoveryRecipientSchema } from "./recovery-keys.js";
import { portableBytesSha256 } from "./portable-cipher.js";

const entity = z.enum(budgetPortableKinds);
export const snapshotCursorSchema = z.strictObject({
  row: countSchema.positive(),
  byte: countSchema,
});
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
  rows: countSchema.max(256),
  byteCount: countSchema.positive().max(portablePartMaxBytes),
  bytes: z
    .string()
    .min(4)
    .max(4 * Math.ceil(portablePartMaxBytes / 3)),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  recipient: recoveryRecipientSchema,
  next: snapshotCursorSchema.nullable(),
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
    part.byteCount > context.limitBytes ||
    part.offset !== (context.offsets[part.entity] ?? 0) ||
    !Number.isSafeInteger(part.offset + part.byteCount)
  )
    throw new DomainError("invalid_input");
  let binary: string;
  try {
    binary = atob(part.bytes);
    if (btoa(binary) !== part.bytes || binary.length !== part.byteCount)
      throw new Error("snapshot-bytes");
  } catch {
    throw new DomainError("invalid_input");
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  let completed = 0;
  for (const byte of bytes) if (byte === 10) completed++;
  const suffix = bytes.byteLength - bytes.lastIndexOf(10) - 1;
  const nextByte =
    completed === 0 ? context.cursor.byte + bytes.byteLength : suffix;
  const terminal =
    completed === context.rowCount - context.cursor.row + 1 && nextByte === 0;
  if (
    completed !== part.rows ||
    (part.next === null
      ? !terminal
      : terminal ||
        part.next.row !== context.cursor.row + completed ||
        part.next.byte !== nextByte ||
        part.next.row > context.rowCount)
  )
    throw new DomainError("invalid_input");
  if ((await portableBytesSha256(bytes)) !== part.sha256)
    throw new DomainError("invalid_input");
  return { part, bytes };
}
