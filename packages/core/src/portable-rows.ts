import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import {
  portableDataPartSchema,
  portableEntityKindSchema,
  type PortableManifest,
} from "./portable-manifest.js";

const streamSchema = z
  .strictObject({
    bytes: countSchema,
    rows: countSchema,
    rowBytes: countSchema,
    pendingUtf8: z.array(z.number().int().min(0).max(255)).max(3),
  })
  .refine(
    (value) =>
      value.rowBytes <= value.bytes &&
      value.rows <= value.bytes &&
      value.pendingUtf8.length <= value.rowBytes,
  );
const rowsSchema = z.partialRecord(portableEntityKindSchema, streamSchema);
export type PortableRows = z.infer<typeof rowsSchema>;

/** Use the native strict decoder; retain at most one incomplete UTF-8 prefix.
 * Each decoded temporary string is bounded by one processing unit, never a row. */
function utf8Remainder(previous: number[], bytes: Uint8Array): number[] {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  if (decoder.decode(new Uint8Array(previous), { stream: true }) !== "")
    throw new DomainError("recovery_invalid");
  decoder.decode(bytes, { stream: true });
  try {
    decoder.decode();
    return [];
  } catch {
    // Streaming decode already rejected invalid prefixes and continuations.
    // A failed flush means precisely one incomplete suffix of at most three bytes.
    const tail = [
      ...previous,
      ...bytes.subarray(Math.max(0, bytes.length - 3)),
    ].slice(-3);
    return tail.slice(tail.findLastIndex((byte) => (byte & 0xc0) !== 0x80));
  }
}

/** Authenticate each part first. This validates UTF-8, actual newline counts and
 * row boundaries without allocating a complete row or imposing a row-size quota.
 * JSON syntax, exact field codecs and cross-row dependencies remain required. */
export function advancePortableRows(
  input: unknown,
  descriptor: unknown,
  bytes: Uint8Array,
): PortableRows {
  const state = rowsSchema.parse(input),
    part = portableDataPartSchema.parse(descriptor);
  if (
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.byteLength !== part.plaintextBytes
  )
    throw new DomainError("recovery_invalid");
  const data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const prior = state[part.entity] ?? {
    bytes: 0,
    rows: 0,
    rowBytes: 0,
    pendingUtf8: [],
  };
  if (prior.bytes !== part.offset) throw new DomainError("recovery_invalid");
  const pendingUtf8 = utf8Remainder(prior.pendingUtf8, data);
  let rows = 0,
    rowBytes = prior.rowBytes;
  for (let n = 0; n < data.byteLength; n++) {
    const byte = data[n];
    if (byte === 10) {
      if (rowBytes === 0) throw new DomainError("recovery_invalid");
      rows++;
      rowBytes = 0;
    } else {
      rowBytes++;
    }
  }
  if (rows !== part.rows) throw new DomainError("recovery_invalid");
  return {
    ...state,
    [part.entity]: streamSchema.parse({
      bytes: prior.bytes + bytes.byteLength,
      rows: prior.rows + rows,
      rowBytes,
      pendingUtf8,
    }),
  };
}

/** Every declared entity must finish at a complete UTF-8 newline boundary. */
export function requirePortableRowsComplete(
  manifest: PortableManifest,
  input: unknown,
): void {
  const state = rowsSchema.parse(input);
  // The state invariant bounds pending UTF-8 bytes by the current row bytes.
  // A zero row remainder therefore also guarantees a complete code point.
  for (const [entity, stream] of Object.entries(state)) {
    if (!Object.hasOwn(manifest.contents, entity) || stream.rowBytes !== 0)
      throw new DomainError("recovery_invalid");
  }
  for (const [entity, count] of Object.entries(manifest.contents)) {
    const stream = Object.entries(state).find(([key]) => key === entity)?.[1];
    if ((stream?.rows ?? 0) !== count)
      throw new DomainError("recovery_invalid");
  }
}
