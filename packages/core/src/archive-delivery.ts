import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { platformErrorSchema } from "./errors.js";
import { reportArchiveFilename } from "./report-archive.js";
export const archiveDeliveryChunkBytes = 65536;
export const archiveDeliveryFilename = "essential-budget-backup.zip";
const route = "__eb_archive__/";
export const archiveDeliveryOfferSchema = z.strictObject({
  id: uuidSchema,
  bytes: countSchema.positive(),
  kind: z.enum(["backup", "report"]).optional(),
});
export type ArchiveDeliveryOffer = z.infer<typeof archiveDeliveryOfferSchema>;

/** Legacy offers remain backups; a profile can select only a fixed ZIP name. */
export function archiveDeliveryAttachmentName(value: unknown): string {
  return archiveDeliveryOfferSchema.parse(value).kind === "report"
    ? reportArchiveFilename
    : archiveDeliveryFilename;
}
export const archiveDeliveryRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    id: uuidSchema,
    operation: z.literal("read"),
    offset: countSchema,
  }),
  z.strictObject({ id: uuidSchema, operation: z.enum(["complete", "cancel"]) }),
]);
export type ArchiveDeliveryRequest = z.infer<
  typeof archiveDeliveryRequestSchema
>;
export const archiveDeliveryReplySchema = z.discriminatedUnion("state", [
  z.strictObject({
    id: uuidSchema,
    state: z.literal("chunk"),
    offset: countSchema,
    bytes: z
      .instanceof(Uint8Array)
      .refine(
        (bytes) =>
          bytes.buffer instanceof ArrayBuffer &&
          bytes.length > 0 &&
          bytes.length <= archiveDeliveryChunkBytes,
      ),
  }),
  z.strictObject({
    id: uuidSchema,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type ArchiveDeliveryReply = z.infer<typeof archiveDeliveryReplySchema>;

/** One contiguous range; no caller-selected filename, random access or large read. */
export function nextArchiveDeliveryRange(value: unknown, offset: number) {
  const offer = archiveDeliveryOfferSchema.parse(value);
  countSchema.parse(offset);
  if (offset > offer.bytes) throw new DomainError("invalid_input");
  return offset === offer.bytes
    ? null
    : {
        offset,
        length: Math.min(archiveDeliveryChunkBytes, offer.bytes - offset),
      };
}
export function requireArchiveDeliveryRequest(
  value: unknown,
  offer: unknown,
  offset: number,
): ArchiveDeliveryRequest {
  const bound = archiveDeliveryOfferSchema.parse(offer),
    request = archiveDeliveryRequestSchema.parse(value);
  const range = nextArchiveDeliveryRange(bound, offset);
  if (
    request.id !== bound.id ||
    (request.operation === "read" &&
      (range === null || request.offset !== offset)) ||
    (request.operation === "complete" && range !== null)
  )
    throw new DomainError("invalid_input");
  return request;
}
/** Capture the exact expected reply before any asynchronous consumer work. */
export function captureArchiveDeliveryReply(
  value: unknown,
  offer: unknown,
  offset: number,
) {
  const bound = archiveDeliveryOfferSchema.parse(offer),
    reply = archiveDeliveryReplySchema.parse(value);
  const range = nextArchiveDeliveryRange(bound, offset);
  if (reply.id !== bound.id || range === null)
    throw new DomainError("invalid_input");
  if (reply.state === "failed") return reply;
  if (reply.offset !== offset || reply.bytes.length !== range.length)
    throw new DomainError("invalid_input");
  return { ...reply, bytes: new Uint8Array(reply.bytes) };
}
function scopeUrl(input: string): URL {
  const url = new URL(input);
  if (
    url.href !== input ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith("/") ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw new DomainError("invalid_input");
  return url;
}
/** The opaque one-use capability is scoped to the registered same-origin worker. */
export function archiveDeliveryUrl(scope: string, id: string): string {
  return new URL(route + uuidSchema.parse(id), scopeUrl(scope)).href;
}
export function archiveDeliveryId(scope: string, input: string): string | null {
  const base = scopeUrl(scope);
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  const prefix = base.pathname + route;
  if (
    url.href !== input ||
    url.origin !== base.origin ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith(prefix)
  )
    return null;
  const id = uuidSchema.safeParse(url.pathname.slice(prefix.length));
  return id.success ? id.data : null;
}

export const archiveDeliveryRegistrationSchema =
  archiveDeliveryOfferSchema.extend({
    operation: z.literal("archive-download"),
  });
export const archiveDeliveryRegistrationReplySchema = z.discriminatedUnion(
  "state",
  [
    z.strictObject({
      id: uuidSchema,
      state: z.literal("registered"),
      url: z.string().max(2048),
    }),
    z.strictObject({
      id: uuidSchema,
      state: z.literal("failed"),
      error: platformErrorSchema,
    }),
  ],
);
export function requireArchiveDeliveryRegistration(
  value: unknown,
  offer: unknown,
  scope: string,
) {
  const bound = archiveDeliveryOfferSchema.parse(offer),
    reply = archiveDeliveryRegistrationReplySchema.parse(value);
  if (
    reply.id !== bound.id ||
    (reply.state === "registered" &&
      reply.url !== archiveDeliveryUrl(scope, bound.id))
  )
    throw new DomainError("invalid_input");
  return reply;
}
export function matchesArchiveDeliveryClient(
  scope: string,
  input: string,
): boolean {
  const base = scopeUrl(scope);
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  return (
    url.href === input &&
    url.origin === base.origin &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith(base.pathname)
  );
}

/** Native Client objects have additional browser-owned fields; copy only these. */
export const archiveDeliveryClientSchema = z.object({
  id: z.string().min(1).max(512),
  url: z.string().max(2048),
  type: z.literal("window"),
});
export function archiveDeliveryPathPrefix(scope: string): string {
  return new URL(route, scopeUrl(scope)).pathname;
}

/** Only the activated worker installed by this app may own a download offer. */
export function requireArchiveDeliveryWorker(
  base: string,
  value: unknown,
): void {
  const expected = scopeUrl(base);
  const worker = z
    .strictObject({
      scope: z.string(),
      scriptURL: z.string(),
      state: z.literal("activated"),
    })
    .parse(value);
  if (
    worker.scope !== expected.href ||
    worker.scriptURL !== new URL("sw.js", expected).href
  )
    throw new DomainError("invalid_input");
}
