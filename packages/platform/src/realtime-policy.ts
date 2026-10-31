import { z } from "zod";
import {
  sessionContextSchema,
  changeEnvelopeSchema,
  resourceScopeSchema,
  type ResourceScope,
  subscriptionRequestSchema,
  type SessionContext,
  type SubscriptionRequest,
} from "@essential-budget/core";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedDataConfiguration } from "./hosted-data-policy.js";

export function realtimeSubscription(
  context: SessionContext,
  request: SubscriptionRequest,
) {
  const session = sessionContextSchema.parse(context);
  const subscription = subscriptionRequestSchema.parse(request);
  if (session.mode !== "hosted")
    throw new DomainError("capability_unavailable");
  if (
    (subscription.scope.kind === "personal" &&
      subscription.scope.id !== session.userId) ||
    (subscription.scope.kind === "instance" &&
      subscription.scope.id !== session.instanceId)
  )
    throw new DomainError("denied");
  return subscription;
}
export function realtimeEndpoint(input: unknown): string {
  const config = hostedDataConfiguration(input);
  return (
    hostedFileOrigin(config.projectReference).replace("https:", "wss:") +
    "/realtime/v1"
  );
}
export function validateRealtimeSocketUrl(
  input: unknown,
  configuration: unknown,
): string {
  const config = hostedDataConfiguration(configuration);
  if (typeof input !== "string" || input.length > 2048)
    throw new DomainError("invalid_input");
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new DomainError("invalid_input");
  }
  const origin = hostedFileOrigin(config.projectReference).replace(
    "https:",
    "wss:",
  );
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== "/realtime/v1/websocket" ||
    url.searchParams.get("apikey") !== config.publishableKey ||
    url.searchParams.get("vsn") !== "1.0.0" ||
    [...url.searchParams.keys()].sort().join(",") !== "apikey,vsn"
  )
    throw new DomainError("invalid_input");
  return url.href;
}
const wireSchema = z.strictObject({
  topic: z.string().max(512),
  event: z.string().max(64),
  payload: z.record(z.string(), z.unknown()),
  ref: z.string().max(128).nullable(),
  join_ref: z.string().max(128).nullable().optional(),
});
/** The selected JSON protocol is bounded before SDK decoding. */
export function realtimeWireMessage(
  input: unknown,
): z.infer<typeof wireSchema> | null {
  if (typeof input !== "string" || input.length > 262144) return null;
  try {
    const parsed = wireSchema.safeParse(JSON.parse(input));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const reconciliationSchema = z.strictObject({
  protocolVersion: z.literal(1),
  scope: resourceScopeSchema,
  reason: z.literal("queue-overflow"),
});
export function realtimeReconciliation(input: unknown, scope: ResourceScope) {
  const result = reconciliationSchema.safeParse(broadcastBody(input));
  if (!result.success) return "unknown-protocol";
  return result.data.scope.kind === scope.kind &&
    result.data.scope.id === scope.id
    ? result.data.reason
    : null;
}

const broadcastPayloadSchema = z
  .object({ id: uuidSchema.optional() })
  .catchall(z.unknown());
function broadcastBody(input: unknown): unknown {
  const result = broadcastPayloadSchema.safeParse(input);
  if (!result.success) return null;
  const payload = result.data;
  delete payload.id;
  return payload;
}
/** Strip only the managed delivery identifier, then enforce the core protocol. */
export function realtimeChangePayload(input: unknown) {
  const result = changeEnvelopeSchema.safeParse(broadcastBody(input));
  return result.success ? result.data : null;
}
