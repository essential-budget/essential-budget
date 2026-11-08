import { z } from "zod";
import { preferencesSchema } from "./localization.js";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import {
  portableEntityKindSchema,
  portableDataPartSchema,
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
  z.strictObject({ ...stage, operation: z.literal("device-preferences") }),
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
export const restoreStageLeaseSchema = z.strictObject({
  ...status,
  operation: z.literal("renew"),
});
export type RestoreStageLease = z.infer<typeof restoreStageLeaseSchema>;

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
  z
    .strictObject({
      ...stage,
      operation: z.literal("device-preferences"),
      personalStageId: uuidSchema.nullable(),
      preferences: preferencesSchema.nullable(),
    })
    .refine(
      (value) =>
        (value.personalStageId === null) === (value.preferences === null),
    ),
  restoreStageLeaseSchema,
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
      (result.state === "projecting" && result.processed === 0) ||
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

/** Renewal binds the admitted archive and cannot replace an established selection. */
export function requireRestoreStageLease(
  manifest: unknown,
  stageId: string,
  input: unknown,
  previous?: RestoreStageLease,
): RestoreStageLease {
  const source = portableManifestSchema.safeParse(manifest),
    parsed = restoreStageLeaseSchema.safeParse(input);
  if (!source.success || !parsed.success)
    throw new DomainError("invalid_input");
  const lease = parsed.data;
  if (
    lease.stageId !== stageId ||
    lease.sourceId !== source.data.sourceId ||
    lease.generationId !== source.data.generationId ||
    lease.scope !== source.data.scope
  )
    throw new DomainError("invalid_input");
  const selected = lease.selectedStageIds;
  if (
    previous &&
    (previous.stageId !== lease.stageId ||
      Date.parse(lease.expiresAt) < Date.parse(previous.expiresAt) ||
      (previous.state === "rows-ready" && lease.state !== "rows-ready") ||
      (previous.selectedStageIds !== null &&
        (selected === null ||
          previous.selectedStageIds.length !== selected.length ||
          previous.selectedStageIds.some((id) => !selected.includes(id)))))
  )
    throw new DomainError("invalid_input");
  return lease;
}

/** One bounded plaintext part becomes exact, replayable RPC chunks. */
export function* restoreAppendRequests(
  stageId: string,
  input: unknown,
  bytes: unknown,
) {
  const parsed = portableDataPartSchema.safeParse(input);
  if (
    !parsed.success ||
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength !== parsed.data.plaintextBytes
  )
    throw new DomainError("invalid_input");
  const part = parsed.data;
  for (
    let position = 0;
    position < bytes.byteLength;
    position += restoreChunkMaxBytes
  ) {
    let binary = "";
    for (const byte of bytes.subarray(
      position,
      position + restoreChunkMaxBytes,
    ))
      binary += String.fromCharCode(byte);
    const request = restoreStageRequestSchema.safeParse({
      operation: "append",
      stageId,
      entity: part.entity,
      offset: part.offset + position,
      payload: btoa(binary),
    });
    if (!request.success) throw new DomainError("invalid_input");
    yield request.data;
  }
}

/** Resume only the selected stage's committed rows, never a whole-group count. */
export function restoreProjectionPosition(request: unknown, input: unknown) {
  const sent = restoreStageRequestSchema.safeParse(request),
    received = restoreStageResultSchema.safeParse(input);
  if (
    !sent.success ||
    sent.data.operation !== "select" ||
    !received.success ||
    received.data.operation !== "status"
  )
    throw new DomainError("invalid_input");
  const expected = sent.data,
    status = received.data,
    selected = status.selectedStageIds;
  if (
    status.stageId !== expected.stageId ||
    status.state !== "rows-ready" ||
    selected === null ||
    selected.length !== expected.selectedStageIds.length ||
    selected.some((id) => !expected.selectedStageIds.includes(id)) ||
    status.streams.some((stream) => stream.pendingBytes !== 0)
  )
    throw new DomainError("invalid_input");
  const rows = status.streams.reduce((total, stream) => total + stream.rows, 0);
  if (!Number.isSafeInteger(rows) || status.projectionOffset > rows)
    throw new DomainError("invalid_input");
  return { rows, offset: status.projectionOffset };
}
