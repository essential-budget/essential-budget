import { z } from "zod";
import {
  confirmedImageSchema,
  imageDownloadPinSchema,
  imageObjectRequestSchema,
  imageVerificationSchema,
} from "./files.js";
import { requireBackupImageMetadata } from "./backup-image-work.js";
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

/** Decode only a capability returned by the fixed trusted service. This bounds
 * its destination and lifetime; it does not authenticate a user JWT. */
function signedImageUrlFor(
  origin: string,
  objectId: string,
  response: unknown,
  now: number,
  maximumExpiry: number,
) {
  const signed = signingResponseSchema.parse(response);
  const prefix = `/object/sign/eb-images/${objectId}?token=`;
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
    claims.url !== `eb-images/${objectId}` ||
    expires <= now ||
    expires > now + IMAGE_SIGNED_URL_SECONDS * 1000 ||
    expires > maximumExpiry
  )
    throw new Error("expiry");
  return {
    url: origin + "/storage/v1" + signed.signedURL,
    expiresAt: new Date(expires).toISOString(),
  };
}

/** Inspect only a response obtained from the fixed trusted Storage origin. */
export function signedImageReadFor(
  reference: unknown,
  pinValue: unknown,
  response: unknown,
  now: number,
): SignedImageRead {
  const origin = hostedFileOrigin(reference);
  try {
    const pin = imageDownloadPinSchema.parse(pinValue);
    return signedImageReadSchema.parse({
      image: pin.image,
      ...signedImageUrlFor(
        origin,
        pin.image.objectId,
        response,
        now,
        Date.parse(pin.pinExpiresAt),
      ),
    });
  } catch {
    throw new DomainError("file_unavailable");
  }
}

/** Browser-side binding to an already captured personal image. The bearer token
 * belongs only at the fixed image service; the returned URL is a short-lived
 * Storage capability and must be fetched without credentials or redirects. */
export function personalImageReadFor(
  reference: unknown,
  expectation: unknown,
  input: unknown,
  now: number,
): SignedImageRead {
  const origin = hostedFileOrigin(reference);
  try {
    const expected = imageVerificationSchema.parse(expectation),
      signed = signedImageReadSchema.parse(input);
    if (
      signed.image.objectId !== expected.objectId ||
      signed.image.scope.kind !== "personal"
    )
      throw new Error("scope");
    requireBackupImageMetadata(signed.image.metadata, expected);
    const prefix = origin + "/storage/v1";
    if (!signed.url.startsWith(prefix)) throw new Error("destination");
    const checked = signedImageUrlFor(
      origin,
      expected.objectId,
      { signedURL: signed.url.slice(prefix.length) },
      now,
      Date.parse(signed.expiresAt),
    );
    if (checked.expiresAt !== signed.expiresAt) throw new Error("expiry");
    return { image: signed.image, ...checked };
  } catch {
    throw new DomainError("file_unavailable");
  }
}
