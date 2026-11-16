import { z } from "zod";
import ipaddr from "ipaddr.js";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";

const address = z
  .email()
  .max(254)
  .refine((value) => value === value.toLowerCase());
const common = {
  sender: address,
  timeoutMs: z.number().int().min(1).max(10000).default(10000),
};
const configurationSchema = z.discriminatedUnion("provider", [
  z.strictObject({
    ...common,
    provider: z.literal("resend"),
    apiKey: z
      .string()
      .min(8)
      .max(256)
      .regex(/^re_[A-Za-z0-9_-]+$/),
  }),
  z.strictObject({
    ...common,
    provider: z.literal("smtp"),
    host: z
      .string()
      .max(253)
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
    port: z
      .number()
      .int()
      .min(1)
      .max(65535)
      .refine((value) => value !== 25 && value !== 587),
    security: z.enum(["tls", "starttls"]),
    username: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[^\p{Cc}]*$/u),
    password: z
      .string()
      .min(1)
      .max(4096)
      .regex(/^[^\p{Cc}]*$/u),
  }),
]);
export type EmailOutcome = "accepted" | "rejected" | "unknown";

/** Protected deployment input only. Never expose schema diagnostics containing credentials. */
export function emailProviderConfiguration(input: unknown) {
  const result = configurationSchema.safeParse(input);
  if (!result.success) throw new DomainError("capability_unavailable");
  return Object.freeze(result.data);
}
const deliverySchema = z.strictObject({
  instanceId: uuidSchema,
  actorId: uuidSchema,
  requestId: uuidSchema,
  to: address,
  subject: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u),
  text: z
    .string()
    .min(1)
    .max(16384)
    .refine((value) => !value.includes("\0")),
});
export function emailDelivery(input: unknown) {
  const result = deliverySchema.safeParse(input);
  if (!result.success) throw new DomainError("invalid_input");
  return Object.freeze(result.data);
}
export function emailDeliveryKey(input: unknown): string {
  const value = emailDelivery(input);
  return `invitation/${value.instanceId}/${value.actorId}/${value.requestId}`;
}

const addressesSchema = z
  .array(
    z.strictObject({
      address: z.string().max(64),
      family: z.union([z.literal(4), z.literal(6)]),
    }),
  )
  .min(1)
  .max(64);
/** Reject mixed public/private DNS answers and pin a single validated address; never resolve twice. */
export function emailSmtpAddress(input: unknown) {
  try {
    const values = addressesSchema.parse(input);
    for (const value of values) {
      if (value.address.includes("%")) throw new Error("zone");
      const parsed = ipaddr.parse(value.address);
      if (
        parsed.kind() !== `ipv${value.family}` ||
        parsed.range() !== "unicast"
      )
        throw new Error("destination");
      // Global IPv6 unicast only; the parser also excludes assigned special ranges inside 2000::/3.
      if (
        parsed.kind() === "ipv6" &&
        !parsed.match(ipaddr.parseCIDR("2000::/3"))
      )
        throw new Error("destination");
      if (parsed.toString() !== value.address) throw new Error("noncanonical");
    }
    return Object.freeze(values[0]!);
  } catch {
    throw new DomainError("capability_unavailable");
  }
}

const acceptedSchema = z.object({ id: uuidSchema });
const errorSchema = z.object({ name: z.string() });
const rejectedNames: Readonly<Record<number, readonly string[]>> = {
  400: ["validation_error", "invalid_idempotency_key"],
  401: ["missing_api_key", "restricted_api_key", "validation_error"],
  403: [
    "invalid_permission",
    "restricted_api_key",
    "suspended_api_key",
    "validation_error",
  ],
  422: [
    "invalid_parameter",
    "missing_required_field",
    "missing_required_parameter",
  ],
  429: [
    "rate_limit_exceeded",
    "daily_quota_exceeded",
    "monthly_quota_exceeded",
  ],
};
/** Conflicts, malformed responses and server failures cannot prove that the original was rejected. */
export function emailResendOutcome(
  status: number,
  body: unknown,
): EmailOutcome {
  if (status === 200 && acceptedSchema.safeParse(body).success)
    return "accepted";
  const error = errorSchema.safeParse(body);
  if (error.success && rejectedNames[status]?.includes(error.data.name))
    return "rejected";
  return "unknown";
}
const smtpAcceptedSchema = z.object({
  accepted: z.array(z.string()).length(1),
  rejected: z.array(z.unknown()).length(0),
  response: z.string().regex(/^2\d\d(?:[ -]|$)/),
});
export function emailSmtpOutcome(to: string, result: unknown): EmailOutcome {
  const parsed = smtpAcceptedSchema.safeParse(result);
  return parsed.success && parsed.data.accepted[0] === to
    ? "accepted"
    : "unknown";
}
const smtpRejectionSchema = z.object({
  responseCode: z.number().int().min(400).max(599),
  command: z.enum([
    "AUTH",
    "AUTH PLAIN",
    "AUTH LOGIN",
    "MAIL FROM",
    "RCPT TO",
    "DATA",
  ]),
});
export function emailSmtpFailure(error: unknown): EmailOutcome {
  return smtpRejectionSchema.safeParse(error).success ? "rejected" : "unknown";
}
