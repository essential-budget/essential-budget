import { z } from "zod";
import {
  DomainError,
  uuidSchema,
  type DomainErrorCode,
} from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";

const configurationSchema = z.strictObject({
  projectReference: z.string().regex(/^[a-z]{20}$/),
  publishableKey: z
    .string()
    .max(512)
    .regex(/^sb_publishable_[A-Za-z0-9_-]{20,}$/),
  secretKey: z
    .string()
    .max(512)
    .regex(/^sb_secret_[A-Za-z0-9_-]{20,}$/),
  timeoutMs: z.number().int().min(1).max(10000).default(10000),
});
export type HostedFileConfiguration = z.infer<typeof configurationSchema>;
export function hostedFileConfiguration(
  input: unknown,
): HostedFileConfiguration {
  const parsed = configurationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function hostedUserToken(input: unknown): string {
  const parsed = z
    .string()
    .max(16384)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    .safeParse(input);
  if (!parsed.success) throw new DomainError("unauthenticated");
  return parsed.data;
}
const authUserSchema = z.object({
  id: uuidSchema,
  role: z.literal("authenticated"),
});
export function authenticatedFileUser(input: unknown): void {
  if (!authUserSchema.safeParse(input).success)
    throw new DomainError("unauthenticated");
}
export function hostedFileDestination(reference: string, path: string): string {
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const allowed =
    path === "/auth/v1/user" ||
    /^\/rest\/v1\/rpc\/fn_image_(?:upload_allowed|confirm|read|pin|verify|cleanup_reconcile|cleanup_claim|cleanup_finish)$/.test(
      path,
    ) ||
    path === "/storage/v1/object/eb-images" ||
    new RegExp(
      `^/storage/v1/object/(?:authenticated|sign)/eb-images/${uuid}$`,
    ).test(path);
  if (!allowed) throw new DomainError("invalid_input");
  return hostedFileOrigin(reference) + path;
}
export function fileResponseLength(
  value: string | null,
  maximum: number,
): void {
  if (value === null) return;
  if (
    !/^(?:0|[1-9][0-9]*)$/.test(value) ||
    value.length > 10 ||
    Number(value) > maximum
  )
    throw new DomainError("file_unavailable");
}
const rpcFailureSchema = z.object({ code: z.string(), message: z.string() });
const authFailureCodeSchema = z.enum([
  "bad_jwt",
  "no_authorization",
  "session_not_found",
  "session_expired",
  "user_not_found",
]);
const authFailureSchema = z.union([
  z.object({ code: authFailureCodeSchema }),
  z.object({ error_code: authFailureCodeSchema }),
]);
const fileCodes = new Map<string, DomainErrorCode>([
  ["EB_INVALID_INPUT", "invalid_input"],
  ["EB_UPLOAD_EXPIRED", "upload_expired"],
  ["EB_IMAGE_UNVERIFIED", "image_unverified"],
  ["EB_IMAGE_MISMATCH", "image_mismatch"],
  ["EB_FILE_UNAVAILABLE", "file_unavailable"],
  ["EB_FILE_IN_USE", "file_in_use"],
  ["EB_IMMUTABLE_FILE", "immutable_file"],
]);
export function fileHttpFailure(
  status: number,
  body: unknown,
  mutation: boolean,
  authority: "user" | "service" | "auth",
): DomainError {
  const failure = rpcFailureSchema.safeParse(body);
  // Auth uses its own current and legacy wire shapes. These codes have no
  // authority when returned by a resource RPC or a privileged Storage request.
  if (
    authority === "auth" &&
    (status === 400 || status === 403) &&
    authFailureSchema.safeParse(body).success
  )
    return new DomainError("unauthenticated");
  if (status === 401)
    return new DomainError(
      authority === "service" ? "capability_unavailable" : "unauthenticated",
    );
  if (status === 403) {
    if (authority === "service")
      return new DomainError("capability_unavailable");
    if (
      failure.success &&
      failure.data.code === "42501" &&
      failure.data.message === "EB_UNAUTHENTICATED"
    )
      return new DomainError("unauthenticated");
    return new DomainError("denied");
  }
  if (status === 429) return new DomainError("retry_later");
  if (
    status === 400 &&
    failure.success &&
    ["22023", "P0001"].includes(failure.data.code)
  ) {
    const code = fileCodes.get(failure.data.message);
    if (code) return new DomainError(code);
  }
  return new DomainError(
    mutation && status >= 500 ? "transport_outcome_unknown" : "retry_later",
  );
}
const absentObjectSchema = z.object({
  statusCode: z.union([z.literal("404"), z.literal(404)]),
  code: z.literal("NoSuchKey").optional(),
  error: z.literal("not_found"),
});
export function storedImageAbsent(status: number, body: unknown): boolean {
  return (
    (status === 400 || status === 404) &&
    absentObjectSchema.safeParse(body).success
  );
}
const deletionSchema = z
  .array(
    z.object({
      name: uuidSchema,
      bucket_id: z.literal("eb-images").optional(),
    }),
  )
  .max(1);
export function storageDeletionFor(objectId: string, body: unknown): void {
  const parsed = deletionSchema.safeParse(body);
  if (!parsed.success || parsed.data.some((row) => row.name !== objectId))
    throw new DomainError("file_unavailable");
}
