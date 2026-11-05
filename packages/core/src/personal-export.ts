import { z } from "zod";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import { preferencesSchema } from "./localization.js";
import {
  personalPortableKinds,
  portablePartMaxBytes,
} from "./portable-manifest.js";
import {
  snapshotCursorSchema,
  snapshotFragmentSchema,
  decodeSnapshotFragment,
} from "./snapshot-fragment.js";

const entity = z.enum(personalPortableKinds);
const target = { exportId: uuidSchema };
export const personalExportRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("begin"),
    requestId: uuidSchema,
    devicePreferences: preferencesSchema.nullable(),
  }),
  z.strictObject({ ...target, operation: z.literal("context") }),
  z.strictObject({ ...target, operation: z.literal("renew") }),
  z.strictObject({ ...target, operation: z.literal("discard") }),
  z.strictObject({
    ...target,
    operation: z.literal("read"),
    cursor: snapshotCursorSchema,
    limitBytes: countSchema.positive().max(portablePartMaxBytes),
  }),
]);
export type PersonalExportRequest = z.infer<typeof personalExportRequestSchema>;
export const personalExportContextSchema = z
  .strictObject({
    ...target,
    sourceId: uuidSchema,
    scope: z.literal("personal-assets"),
    capturedAt: instantSchema,
    expiresAt: instantSchema,
    rowCount: countSchema.positive(),
    byteCount: countSchema.positive(),
    imageCount: countSchema,
    contents: z.record(entity, countSchema),
  })
  .refine((value) => {
    const total = Object.values(value.contents).reduce(
      (sum, count) => sum + count,
      0,
    );
    return (
      value.contents["user-settings"] === 1 &&
      value.contents["file-object"] === value.imageCount &&
      Number.isSafeInteger(total) &&
      total === value.rowCount &&
      value.byteCount >= value.rowCount &&
      value.capturedAt < value.expiresAt
    );
  });
export type PersonalExportContext = z.infer<typeof personalExportContextSchema>;

/** Renewal may extend only the lease, never replace captured contents or identity. */
export function requirePersonalExportRenewal(
  previous: unknown,
  reply: unknown,
): PersonalExportContext {
  const before = personalExportContextSchema.parse(previous),
    after = personalExportContextSchema.parse(reply);
  if (
    before.exportId !== after.exportId ||
    before.sourceId !== after.sourceId ||
    before.capturedAt !== after.capturedAt ||
    before.rowCount !== after.rowCount ||
    before.byteCount !== after.byteCount ||
    before.imageCount !== after.imageCount ||
    after.expiresAt < before.expiresAt ||
    !personalPortableKinds.every(
      (kind) => before.contents[kind] === after.contents[kind],
    )
  )
    throw new DomainError("invalid_input");
  return after;
}
export const personalExportPartSchema = snapshotFragmentSchema
  .extend({
    ...target,
    operation: z.literal("read"),
    entity,
    offset: countSchema,
  })
  .strict()
  .refine((value) => Number.isSafeInteger(value.offset + value.byteCount));
export type PersonalExportPart = z.infer<typeof personalExportPartSchema>;
export const personalExportResultSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...target,
    operation: z.literal("begin"),
    requestId: uuidSchema,
  }),
  personalExportContextSchema.safeExtend({ operation: z.literal("context") }),
  personalExportContextSchema.safeExtend({ operation: z.literal("renew") }),
  personalExportPartSchema,
  z
    .strictObject({
      ...target,
      operation: z.literal("discard"),
      state: z.enum(["absent", "discarding"]),
      removed: countSchema.max(256),
    })
    .refine((value) => value.state === "absent" || value.removed === 256),
]);
export type PersonalExportResult = z.infer<typeof personalExportResultSchema>;

/** Exact operation correlation; captured content is separately decoded before encryption. */
export function requirePersonalExportResult(
  input: unknown,
  reply: unknown,
  userId: string,
): PersonalExportResult {
  const requested = personalExportRequestSchema.safeParse(input),
    received = personalExportResultSchema.safeParse(reply);
  if (
    !requested.success ||
    !received.success ||
    received.data.operation !== requested.data.operation
  )
    throw new DomainError("invalid_input");
  const request = requested.data,
    result = received.data;
  if (request.operation === "begin") {
    if (result.operation !== "begin" || result.requestId !== request.requestId)
      throw new DomainError("invalid_input");
  } else if (result.exportId !== request.exportId)
    throw new DomainError("invalid_input");
  if (
    (result.operation === "context" || result.operation === "renew") &&
    result.sourceId !== userId
  )
    throw new DomainError("invalid_input");
  if (request.operation === "read" && result.operation === "read") {
    if (
      result.byteCount > request.limitBytes ||
      (result.next !== null &&
        (result.next.row !== request.cursor.row + result.rows ||
          (result.rows === 0 &&
            result.next.byte !== request.cursor.byte + result.byteCount)))
    )
      throw new DomainError("invalid_input");
  }
  return result;
}

const readContextSchema = z.strictObject({
  context: personalExportContextSchema,
  cursor: snapshotCursorSchema,
  limitBytes: countSchema.positive().max(portablePartMaxBytes),
  offsets: z.partialRecord(entity, countSchema),
});
export type PersonalExportReadContext = z.infer<typeof readContextSchema>;
/** Verify immutable personal bytes before passing them to portable encryption. */
export async function decodePersonalExportPart(
  input: unknown,
  expectation: unknown,
): Promise<{ part: PersonalExportPart; bytes: Uint8Array }> {
  const parsed = personalExportPartSchema.safeParse(input),
    expected = readContextSchema.safeParse(expectation);
  if (!parsed.success || !expected.success)
    throw new DomainError("invalid_input");
  const part = parsed.data,
    context = expected.data;
  if (
    part.exportId !== context.context.exportId ||
    part.offset !== (context.offsets[part.entity] ?? 0) ||
    context.context.contents[part.entity] === 0
  )
    throw new DomainError("invalid_input");
  return {
    part,
    bytes: await decodeSnapshotFragment(part, {
      rowCount: context.context.rowCount,
      cursor: context.cursor,
      limitBytes: context.limitBytes,
    }),
  };
}
