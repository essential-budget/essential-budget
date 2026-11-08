import { z } from "zod";
import { DomainError } from "./primitives.js";

export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_MAX_DIMENSION = 16384;
export const IMAGE_MAX_PIXELS = 4096 * 4096;
export const imageMimeSchema = z.enum([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
export const imageDimensionsSchema = z
  .strictObject({
    width: z.number().int().positive().max(IMAGE_MAX_DIMENSION),
    height: z.number().int().positive().max(IMAGE_MAX_DIMENSION),
  })
  .refine((value) => value.width * value.height <= IMAGE_MAX_PIXELS);
export const imageMetadataSchema = z
  .strictObject({
    mimeType: imageMimeSchema,
    byteSize: z.number().int().positive().max(IMAGE_MAX_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    width: z.number().int().positive().max(IMAGE_MAX_DIMENSION),
    height: z.number().int().positive().max(IMAGE_MAX_DIMENSION),
  })
  .refine((value) => value.width * value.height <= IMAGE_MAX_PIXELS);
export type ImageMetadata = z.infer<typeof imageMetadataSchema>;

export function imageDigestHex(digest: Uint8Array): string {
  if (digest.length !== 32) throw new DomainError("invalid_image");
  return [...digest]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function matches(bytes: Uint8Array, offset: number, signature: number[]) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function staticPngChunks(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    if (length > bytes.length - offset - 12) return false;
    // A static PNG decoder may ignore APNG frames. Inspect chunk identities,
    // never matching arbitrary compressed pixel data as an animation marker.
    if (
      matches(bytes, offset + 4, [97, 99, 84, 76]) ||
      matches(bytes, offset + 4, [102, 99, 84, 76]) ||
      matches(bytes, offset + 4, [102, 100, 65, 84])
    )
      return false;
    offset += length + 12;
  }
  return offset === bytes.length;
}

// Container checks precede a bounded, trusted pixel decode. Header acceptance
// alone must never authorize confirmation or imply that an image is decodable.
export function imageContainerFormat(bytes: Uint8Array, declaredMime: string) {
  if (bytes.byteLength === 0 || bytes.byteLength > IMAGE_MAX_BYTES)
    throw new DomainError("image_size");
  if (
    declaredMime === "image/png" &&
    bytes.length >= 45 &&
    matches(bytes, 0, [137, 80, 78, 71, 13, 10, 26, 10]) &&
    matches(
      bytes,
      bytes.length - 12,
      [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130],
    ) &&
    staticPngChunks(bytes)
  )
    return "PNG";
  if (
    declaredMime === "image/jpeg" &&
    bytes.length >= 4 &&
    matches(bytes, 0, [255, 216, 255]) &&
    matches(bytes, bytes.length - 2, [255, 217])
  )
    return "JPEG";
  if (
    declaredMime === "image/webp" &&
    bytes.length >= 20 &&
    matches(bytes, 0, [82, 73, 70, 70]) &&
    matches(bytes, 8, [87, 69, 66, 80]) &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      4,
      true,
    ) ===
      bytes.length - 8
  )
    return "WEBP";
  throw new DomainError("invalid_image");
}
