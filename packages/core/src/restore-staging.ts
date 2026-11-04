import { z } from "zod";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import {
  portableEntityKindSchema,
  portableManifestSchema,
} from "./portable-manifest.js";

export const restoreChunkMaxBytes = 65536;
function chunkBytes(value: string): number {
  return (
    (value.length / 4) * 3 -
    (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0)
  );
}
const chunkSchema = z
  .string()
  .min(4)
  .max(87384)
  .regex(
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/,
  )
  .refine((value) => chunkBytes(value) <= restoreChunkMaxBytes);
const stage = { stageId: uuidSchema };
const selectionSchema = z
  .array(uuidSchema)
  .min(1)
  .refine((ids) => new Set(ids).size === ids.length);
export const restoreStageRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("begin"),
    requestId: uuidSchema,
    manifest: portableManifestSchema,
  }),
  z
    .strictObject({
      ...stage,
      operation: z.literal("append"),
      entity: portableEntityKindSchema,
      offset: countSchema,
      payload: chunkSchema,
    })
    .refine((value) =>
      Number.isSafeInteger(value.offset + chunkBytes(value.payload)),
    ),
  z.strictObject({ ...stage, operation: z.literal("finish") }),
  z
    .strictObject({
      ...stage,
      operation: z.literal("select"),
      selectedStageIds: selectionSchema,
    })
    .refine((value) => value.selectedStageIds.includes(value.stageId)),
  z.strictObject({
    ...stage,
    operation: z.literal("project"),
    offset: countSchema,
  }),
  z.strictObject({ ...stage, operation: z.literal("review") }),
  z.strictObject({ ...stage, operation: z.literal("status") }),
  z.strictObject({ ...stage, operation: z.literal("renew") }),
  z.strictObject({ ...stage, operation: z.literal("discard") }),
]);
export type RestoreStageRequest = z.infer<typeof restoreStageRequestSchema>;

const streamSchema = z
  .strictObject({
    entity: portableEntityKindSchema,
    nextOffset: countSchema,
    rows: countSchema,
    pendingBytes: countSchema,
  })
  .refine(
    (value) =>
      value.rows <= value.nextOffset && value.pendingBytes <= value.nextOffset,
  );
const status = {
  ...stage,
  state: z.enum(["receiving", "rows-ready"]),
  sourceId: uuidSchema,
  generationId: uuidSchema,
  scope: z.enum(["budget", "personal-assets"]),
  expiresAt: instantSchema,
  selectedStageIds: selectionSchema.nullable(),
  projectionOffset: countSchema,
  streams: z
    .array(streamSchema)
    .max(48)
    .refine(
      (values) => new Set(values.map((v) => v.entity)).size === values.length,
    ),
};
const exactVersion = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine((value) => value.length < 19 || value <= "9223372036854775807")
  .nullable();
export const restorePreferencesSchema = z.strictObject({
  ...stage,
  personalStageId: uuidSchema.nullable(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  settingsVersion: exactVersion,
  notificationsVersion: exactVersion,
  notificationKindCount: countSchema,
});
export const restoreStageResultSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...stage,
    operation: z.literal("begin"),
    requestId: uuidSchema,
  }),
  streamSchema.safeExtend({ ...stage, operation: z.literal("append") }),
  z.strictObject({
    ...stage,
    operation: z.literal("finish"),
    state: z.literal("rows-ready"),
  }),
  z.strictObject({
    ...stage,
    operation: z.literal("select"),
    selectedStages: countSchema.positive(),
    rows: countSchema,
    allocated: countSchema,
  }),
  z.strictObject({
    ...stage,
    operation: z.literal("project"),
    offset: countSchema,
    nextOffset: countSchema,
    processed: countSchema.max(64),
    rows: countSchema,
    state: z.enum(["projecting", "projected"]),
  }),
  z.strictObject({
    ...stage,
    operation: z.literal("review"),
    state: z.literal("reviewed"),
    validation: z.strictObject({
      ...stage,
      state: z.literal("native-validated"),
      selectedStages: countSchema.positive(),
      sourceRows: countSchema,
      trialRows: countSchema,
      budgets: countSchema,
    }),
    images: z.strictObject({
      ...stage,
      state: z.literal("images-verified"),
      selectedStages: countSchema.positive(),
      images: countSchema,
    }),
    preferences: restorePreferencesSchema,
  }),
  z.strictObject({ ...status, operation: z.literal("status") }),
  z.strictObject({ ...status, operation: z.literal("renew") }),
  z.strictObject({
    ...stage,
    operation: z.literal("discard"),
    state: z.enum(["absent", "discarding"]),
    removed: countSchema.max(256),
  }),
]);
export type RestoreStageResult = z.infer<typeof restoreStageResultSchema>;

/** Bind progress to the exact bounded request; a successful review never means publication. */
export function requireRestoreStageResult(
  request: unknown,
  reply: unknown,
): RestoreStageResult {
  const input = restoreStageRequestSchema.safeParse(request),
    parsed = restoreStageResultSchema.safeParse(reply);
  if (!input.success || !parsed.success) throw new DomainError("invalid_input");
  const sent = input.data,
    result = parsed.data;
  if (sent.operation !== result.operation)
    throw new DomainError("invalid_input");
  if (sent.operation === "begin" && result.operation === "begin") {
    if (sent.requestId !== result.requestId)
      throw new DomainError("invalid_input");
    return result;
  }
  if (!("stageId" in sent) || sent.stageId !== result.stageId)
    throw new DomainError("invalid_input");
  if (
    sent.operation === "append" &&
    result.operation === "append" &&
    (sent.entity !== result.entity ||
      result.nextOffset !== sent.offset + chunkBytes(sent.payload))
  )
    throw new DomainError("invalid_input");
  if (
    sent.operation === "select" &&
    result.operation === "select" &&
    (sent.selectedStageIds.length !== result.selectedStages ||
      result.allocated > result.rows)
  )
    throw new DomainError("invalid_input");
  if (
    sent.operation === "project" &&
    result.operation === "project" &&
    (result.offset !== sent.offset ||
      result.nextOffset !== result.offset + result.processed ||
      result.nextOffset > result.rows ||
      (result.state === "projected") !== (result.nextOffset === result.rows))
  )
    throw new DomainError("invalid_input");
  if (
    result.operation === "review" &&
    (result.validation.stageId !== result.stageId ||
      result.images.stageId !== result.stageId ||
      result.preferences.stageId !== result.stageId ||
      result.validation.selectedStages !== result.images.selectedStages ||
      result.validation.budgets > result.validation.selectedStages)
  )
    throw new DomainError("invalid_input");
  if (
    (result.operation === "status" || result.operation === "renew") &&
    result.selectedStageIds !== null &&
    !result.selectedStageIds.includes(result.stageId)
  )
    throw new DomainError("invalid_input");
  return result;
}
