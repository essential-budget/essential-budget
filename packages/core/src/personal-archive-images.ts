import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { imageMetadataSchema, imageMimeSchema } from "./images.js";
import type { imageVerificationSchema } from "./files.js";
import { portablePartMaxBytes } from "./portable-manifest.js";

// A file-object row contains only fixed UUIDs, bounded metadata, enums and UTC
// timestamps. This framing bound does not constrain variable-sized user records.
export const personalImageRowMaxBytes = 4096;
const timestamp = z.iso.datetime({ precision: 6 });
const recordSchema = z.strictObject({
  id: uuidSchema,
  owner_user_id: uuidSchema,
  budget_id: z.null(),
  kind: z.literal("image"),
  state: z.literal("confirmed"),
  mime_type: imageMimeSchema,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byte_size: z.string().regex(/^[1-9][0-9]{0,6}$/),
  width: z.number(),
  height: z.number(),
  confirmed_at: timestamp,
  created_at: timestamp,
});
export type PersonalArchiveImage = z.infer<typeof imageVerificationSchema>;

/** Decode only bounded fixed-shape image metadata rows from authenticated source
 * fragments. Variable-size personal records never pass through this row collector. */
export function readPersonalArchiveImages(
  input: Uint8Array,
  previous: Uint8Array,
  userId: string,
): { images: PersonalArchiveImage[]; remainder: Uint8Array<ArrayBuffer> } {
  const owner = uuidSchema.parse(userId);
  if (
    !(input.buffer instanceof ArrayBuffer) ||
    !(previous.buffer instanceof ArrayBuffer) ||
    input.length === 0 ||
    input.length > portablePartMaxBytes ||
    previous.length >= personalImageRowMaxBytes
  )
    throw new DomainError("invalid_input");
  const bytes = new Uint8Array(previous.length + input.length);
  bytes.set(previous);
  bytes.set(input, previous.length);
  const images: PersonalArchiveImage[] = [];
  try {
    let start = 0;
    for (let at = 0; at < bytes.length; at++) {
      if (at - start >= personalImageRowMaxBytes)
        throw new DomainError("invalid_input");
      if (bytes[at] !== 10) continue;
      if (images.length === 256) throw new DomainError("invalid_input");
      const row = recordSchema.parse(
        JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(
            bytes.subarray(start, at),
          ),
        ),
      );
      if (row.owner_user_id !== owner) throw new DomainError("invalid_input");
      images.push({
        objectId: row.id,
        metadata: imageMetadataSchema.parse({
          mimeType: row.mime_type,
          byteSize: Number(row.byte_size),
          sha256: row.sha256,
          width: row.width,
          height: row.height,
        }),
      });
      start = at + 1;
    }
    if (bytes.length - start >= personalImageRowMaxBytes)
      throw new DomainError("invalid_input");
    return { images, remainder: bytes.slice(start) };
  } finally {
    bytes.fill(0);
  }
}
