import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import { portablePartMaxBytes } from "./portable-manifest.js";
import { portableBytesSha256 } from "./portable-cipher.js";

export const snapshotCursorSchema = z.strictObject({
  row: countSchema.positive(),
  byte: countSchema,
});
export const snapshotFragmentSchema = z.object({
  rows: countSchema.max(256),
  byteCount: countSchema.positive().max(portablePartMaxBytes),
  bytes: z
    .string()
    .min(4)
    .max(4 * Math.ceil(portablePartMaxBytes / 3)),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  next: snapshotCursorSchema.nullable(),
});
const positionSchema = z
  .object({
    rowCount: countSchema.positive(),
    cursor: snapshotCursorSchema,
    limitBytes: countSchema.positive().max(portablePartMaxBytes),
  })
  .refine((value) => value.cursor.row <= value.rowCount);

/** Shared bounded byte framing; callers separately bind scope, identity and entity offsets. */
export async function decodeSnapshotFragment(
  input: unknown,
  expectation: unknown,
): Promise<Uint8Array> {
  const parsed = snapshotFragmentSchema.safeParse(input),
    expected = positionSchema.safeParse(expectation);
  if (!parsed.success || !expected.success)
    throw new DomainError("invalid_input");
  const part = parsed.data,
    context = expected.data;
  if (part.byteCount > context.limitBytes)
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
  return bytes;
}
