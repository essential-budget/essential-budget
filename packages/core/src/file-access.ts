import { z } from "zod";
import {
  confirmedImageSchema,
  imageDownloadPinSchema,
  imageObjectRequestSchema,
} from "./files.js";
import { DomainError, instantSchema } from "./primitives.js";

export const IMAGE_SIGNED_URL_SECONDS = 60;
const projectReferenceSchema = z.string().regex(/^[a-z]{20}$/);
const signingResponseSchema = z.object({
  signedURL: z.string().min(1).max(4096),
});
const signedPayloadSchema = z.object({
  url: z.string(),
  exp: z
    .number()
    .int()
    .positive()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
});
export const signedImageReadSchema = z.strictObject({
  image: confirmedImageSchema,
  url: z.url({ protocol: /^https$/ }),
  expiresAt: instantSchema,
});
export type SignedImageRead = z.infer<typeof signedImageReadSchema>;

export function imageObjectInput(input: unknown) {
  const parsed = imageObjectRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function hostedFileOrigin(reference: unknown): string {
  const parsed = projectReferenceSchema.safeParse(reference);
  if (!parsed.success) throw new DomainError("invalid_input");
  return `https://${parsed.data}.supabase.co`;
}
export function confirmedImageFor(objectId: string, value: unknown) {
  const parsed = confirmedImageSchema.safeParse(value);
  if (!parsed.success || parsed.data.objectId !== objectId)
    throw new DomainError("file_unavailable");
  return parsed.data;
}
export function imagePinFor(objectId: string, value: unknown) {
  const parsed = imageDownloadPinSchema.safeParse(value);
  if (!parsed.success || parsed.data.image.objectId !== objectId)
    throw new DomainError("file_unavailable");
  return parsed.data;
}

/** Inspect only a response obtained from the fixed trusted Storage origin.
 * This bounds a server-issued capability; it never authenticates a user JWT. */
export function signedImageReadFor(
  reference: unknown,
  pinValue: unknown,
  response: unknown,
  now: number,
): SignedImageRead {
  const origin = hostedFileOrigin(reference);
  try {
    const pin = imageDownloadPinSchema.parse(pinValue);
    const signed = signingResponseSchema.parse(response);
    const prefix = `/object/sign/eb-images/${pin.image.objectId}?token=`;
    if (!signed.signedURL.startsWith(prefix)) throw new Error("destination");
    const token = signed.signedURL.slice(prefix.length);
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
      throw new Error("token");
    const [, encoded] = z
      .tuple([z.string(), z.string(), z.string()])
      .parse(token.split("."));
    const claims = signedPayloadSchema.parse(
      JSON.parse(atob(encoded.replaceAll("-", "+").replaceAll("_", "/"))),
    );
    const expires = claims.exp * 1000;
    if (
      !Number.isSafeInteger(now) ||
      now < 0 ||
      claims.url !== `eb-images/${pin.image.objectId}` ||
      expires <= now ||
      expires > now + IMAGE_SIGNED_URL_SECONDS * 1000 ||
      expires > Date.parse(pin.pinExpiresAt)
    )
      throw new Error("expiry");
    return signedImageReadSchema.parse({
      image: pin.image,
      url: origin + "/storage/v1" + signed.signedURL,
      expiresAt: new Date(expires).toISOString(),
    });
  } catch {
    throw new DomainError("file_unavailable");
  }
}
