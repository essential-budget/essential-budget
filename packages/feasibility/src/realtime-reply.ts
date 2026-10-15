import { z } from "zod";

export const realtimeScenarioSchema = z.enum([
  "private-owner",
  "public-owner",
  "private-anonymous",
]);
export type RealtimeScenario = z.infer<typeof realtimeScenarioSchema>;

const replySchema = z.object({
  event: z.literal("phx_reply"),
  ref: z.literal("1"),
  topic: z.literal("realtime:eb-probe"),
  payload: z.object({
    status: z.enum(["ok", "error"]),
    response: z.object({ reason: z.string().optional() }),
  }),
});

const codeSchema = z.enum([
  "InitializingProjectConnection",
  "RealtimeRestarting",
  "MissingPartition",
  "PrivateOnly",
  "Unauthorized",
  "InvalidJWTToken",
  "MalformedJWT",
  "JwtSignatureError",
  "RlsPolicyError",
  "UnableToSetPolicies",
  "UnableToConnectToProject",
  "UnknownErrorOnChannel",
]);

/** An outage must never count as an expected authorization denial. */
export function assessRealtimeJoin(
  observation: unknown,
  expected: RealtimeScenario,
): { outcome: "passed" | "failed" | "retry"; code: string } {
  const scenario = realtimeScenarioSchema.parse(expected);
  const reply = replySchema.parse(observation);
  if (reply.payload.status === "ok") {
    return {
      outcome: scenario === "private-owner" ? "passed" : "failed",
      code: "ok",
    };
  }
  const parsed = codeSchema.safeParse(
    (reply.payload.response.reason ?? "").split(":", 1)[0],
  );
  if (!parsed.success) return { outcome: "failed", code: "unrecognized" };
  const code = parsed.data;
  if (
    [
      "InitializingProjectConnection",
      "RealtimeRestarting",
      "MissingPartition",
    ].includes(code)
  ) {
    return { outcome: "retry", code };
  }
  const denied =
    (scenario === "public-owner" && code === "PrivateOnly") ||
    (scenario === "private-anonymous" &&
      ["Unauthorized", "InvalidJWTToken", "MalformedJWT"].includes(code));
  return { outcome: denied ? "passed" : "failed", code };
}
