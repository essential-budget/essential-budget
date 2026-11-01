import { z } from "zod";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import {
  recoveryKeyMaterialSchema,
  decodeRecoveryIdentity,
  recoveryIdentitySha256,
} from "./recovery-keys.js";
import { snapshotCursorSchema, snapshotPartSchema } from "./backup-snapshot.js";
import {
  snapshotUploadDescriptorSchema,
  type SnapshotUploadDescriptor,
} from "./backup-upload.js";

const entity = snapshotPartSchema.shape.entity.exclude(["attribution"]);
const receipt = z.strictObject({
  position: countSchema.positive(),
  descriptor: snapshotUploadDescriptorSchema,
});
const refusal = z.strictObject({
  state: z.enum([
    "lease-lost",
    "cancelled",
    "denied",
    "capture-required",
    "generation-closed",
  ]),
});
const contextShape = z.strictObject({
  state: z.literal("upload-context"),
  generationId: uuidSchema,
  sourceId: uuidSchema,
  sourceRevision: countSchema,
  currencyLocked: z.boolean(),
  capturedAt: instantSchema,
  material: recoveryKeyMaterialSchema,
  rowCount: countSchema.positive(),
  byteCount: countSchema.positive(),
  imageCount: countSchema,
  contents: z.partialRecord(entity, countSchema.positive()),
  offsets: z.partialRecord(entity, countSchema.positive()),
  cursor: snapshotCursorSchema.nullable(),
  partCount: countSchema,
  completedRows: countSchema,
  completedBytes: countSchema,
  pending: receipt.nullable(),
});
export type SnapshotUploadContext = z.infer<typeof contextShape>;

/** Correlate a reservation to the exact durable source position, including split records. */
export function matchesUploadContext(
  context: SnapshotUploadContext,
  descriptor: SnapshotUploadDescriptor,
  position: number,
): boolean {
  const entityRows = context.contents[descriptor.entity];
  if (
    context.cursor === null ||
    descriptor.generationId !== context.generationId ||
    position !== context.partCount + 1 ||
    descriptor.start.row !== context.cursor.row ||
    descriptor.start.byte !== context.cursor.byte ||
    descriptor.offset !== (context.offsets[descriptor.entity] ?? 0) ||
    entityRows === undefined ||
    descriptor.rows > entityRows ||
    descriptor.rows > descriptor.plaintextBytes ||
    descriptor.rows > context.rowCount - context.completedRows ||
    descriptor.plaintextBytes > context.byteCount - context.completedBytes
  )
    return false;
  if (descriptor.next === null)
    return (
      descriptor.rows === context.rowCount - context.completedRows &&
      descriptor.plaintextBytes === context.byteCount - context.completedBytes
    );
  if (
    descriptor.next.row !== descriptor.start.row + descriptor.rows ||
    descriptor.next.row > context.rowCount ||
    descriptor.plaintextBytes === context.byteCount - context.completedBytes
  )
    return false;
  return descriptor.rows === 0
    ? descriptor.next.byte === descriptor.start.byte + descriptor.plaintextBytes
    : descriptor.next.byte < descriptor.plaintextBytes;
}

const contextSchema = contextShape.refine((value) => {
  if (
    value.contents.budget !== 1 ||
    value.contents["budget-guard"] !== 1 ||
    Object.values(value.contents).reduce((sum, n) => sum + n, 0) !==
      value.rowCount ||
    Object.values(value.offsets).reduce((sum, n) => sum + n, 0) !==
      value.completedBytes ||
    Object.keys(value.offsets).some(
      (key) => !Object.hasOwn(value.contents, key),
    ) ||
    value.byteCount < value.rowCount ||
    value.completedRows > value.completedBytes ||
    value.completedRows > value.rowCount ||
    value.completedBytes > value.byteCount ||
    value.partCount > value.completedBytes ||
    (value.partCount === 0) !== (value.completedBytes === 0)
  )
    return false;
  if (value.cursor === null) {
    if (
      value.completedRows !== value.rowCount ||
      value.completedBytes !== value.byteCount
    )
      return false;
  } else if (
    value.cursor.row !== value.completedRows + 1 ||
    value.cursor.row > value.rowCount ||
    value.cursor.byte > value.completedBytes ||
    value.completedBytes === value.byteCount
  )
    return false;
  return (
    value.pending === null ||
    matchesUploadContext(
      value,
      value.pending.descriptor,
      value.pending.position,
    )
  );
});
export const snapshotUploadContextResultSchema = z.union([
  contextSchema,
  refusal,
]);
export async function decodeSnapshotUploadContext(input: unknown) {
  const result = snapshotUploadContextResultSchema.safeParse(input);
  if (!result.success) throw new DomainError("invalid_input");
  const value = result.data;
  if (
    value.state === "upload-context" &&
    (await recoveryIdentitySha256(
      decodeRecoveryIdentity(value.material.encryptedIdentity),
    )) !== value.material.identitySha256
  )
    throw new DomainError("invalid_input");
  return value;
}
export const snapshotUploadTransitionSchema = z.union([
  receipt.extend({
    state: z.enum([
      "upload-reserved",
      "upload-pending",
      "upload-verified",
      "upload-abandoned",
    ]),
  }),
  z.strictObject({ state: z.literal("upload-missing") }),
  refusal,
]);
export type SnapshotUploadTransition = z.infer<
  typeof snapshotUploadTransitionSchema
>;

const inspectionSchema = z.union([
  z.strictObject({ state: z.enum(["absent", "corrupt"]) }),
  z.strictObject({
    state: z.literal("verified"),
    ciphertextBytes: countSchema.min(201).max(4195512),
    ciphertextSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
export function requireSnapshotInspection(
  input: unknown,
  expected: SnapshotUploadDescriptor,
) {
  const checked = inspectionSchema.safeParse(input);
  if (!checked.success) throw new DomainError("invalid_input");
  const result = checked.data;
  if (
    result.state === "verified" &&
    (result.ciphertextBytes !== expected.ciphertextBytes ||
      result.ciphertextSha256 !== expected.ciphertextSha256)
  )
    throw new DomainError("invalid_input");
  return result;
}

/** Parsing normalizes object order before comparing every immutable receipt field. */
export function requireUploadReceipt(
  input: unknown,
  expected: SnapshotUploadDescriptor,
  position: number,
): SnapshotUploadTransition {
  const checked = snapshotUploadTransitionSchema.safeParse(input);
  if (!checked.success) throw new DomainError("invalid_input");
  const result = checked.data;
  if (
    "descriptor" in result &&
    (result.position !== position ||
      JSON.stringify(result.descriptor) !==
        JSON.stringify(snapshotUploadDescriptorSchema.parse(expected)))
  )
    throw new DomainError("invalid_input");
  return result;
}
