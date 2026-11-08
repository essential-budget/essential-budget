import { z } from "zod";
import {
  snapshotReadContextSchema,
  snapshotCursorSchema,
  snapshotPartSchema,
  type SnapshotPart,
  type SnapshotReadContext,
} from "./backup-snapshot.js";
import { countSchema, DomainError } from "./primitives.js";
import { jobYieldRequestSchema } from "./job-execution.js";
import { portablePartMaxBytes } from "./portable-manifest.js";

export const snapshotPartReadLimit = 8;
export const snapshotPreparationSchema = z.strictObject({
  claim: jobYieldRequestSchema,
  snapshot: snapshotReadContextSchema,
});
export type SnapshotPreparation = z.infer<typeof snapshotPreparationSchema>;
const assemblySchema = z.strictObject({
  context: snapshotReadContextSchema,
  start: snapshotCursorSchema,
  next: snapshotCursorSchema.nullable(),
  entity: snapshotPartSchema.shape.entity.nullable(),
  offset: countSchema,
  rows: countSchema,
  bytes: countSchema.max(portablePartMaxBytes),
  reads: countSchema.max(snapshotPartReadLimit),
  stopped: z.boolean(),
});
export type SnapshotAssembly = z.infer<typeof assemblySchema>;

export function startSnapshotAssembly(input: unknown): SnapshotAssembly {
  const result = snapshotReadContextSchema.safeParse(input);
  if (!result.success) throw new DomainError("invalid_input");
  return assemblySchema.parse({
    context: result.data,
    start: { ...result.data.cursor },
    next: { ...result.data.cursor },
    entity: null,
    offset: 0,
    rows: 0,
    bytes: 0,
    reads: 0,
    stopped: false,
  });
}

export function nextSnapshotRead(
  assembly: SnapshotAssembly,
): SnapshotReadContext | null {
  if (assembly.stopped) return null;
  return {
    ...assembly.context,
    cursor: { ...assembly.context.cursor },
    offsets: { ...assembly.context.offsets },
    limitBytes: assembly.context.limitBytes - assembly.bytes,
  };
}

/** Accept only a fragment already authenticated by decodeSnapshotPart against nextSnapshotRead. */
export function appendSnapshotFragment(
  assembly: SnapshotAssembly,
  part: SnapshotPart,
): { assembly: SnapshotAssembly; accepted: boolean } {
  if (assembly.stopped) throw new DomainError("invalid_input");
  if (assembly.entity !== null && part.entity !== assembly.entity) {
    // Lookahead reads consume nothing: the next operation rereads this cursor.
    return { assembly: { ...assembly, stopped: true }, accepted: false };
  }
  const bytes = assembly.bytes + part.byteCount;
  if (bytes > assembly.context.limitBytes)
    throw new DomainError("invalid_input");
  const reads = assembly.reads + 1;
  return {
    accepted: true,
    assembly: {
      ...assembly,
      context: {
        ...assembly.context,
        cursor: part.next ?? assembly.context.cursor,
        offsets: {
          ...assembly.context.offsets,
          [part.entity]: part.offset + part.byteCount,
        },
      },
      next: part.next,
      entity: part.entity,
      offset: assembly.entity === null ? part.offset : assembly.offset,
      rows: assembly.rows + part.rows,
      bytes,
      reads,
      stopped:
        part.next === null ||
        bytes === assembly.context.limitBytes ||
        reads === snapshotPartReadLimit,
    },
  };
}
