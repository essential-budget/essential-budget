import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import { hostedDataConfiguration } from "./hosted-data-policy.js";
import { hostedUserCredential } from "./hosted-user.js";

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_WIRE_BYTES = 12 * 1024 * 1024;
const encoder = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 8192)
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(binary);
}

const requestSchema = z.strictObject({
  callId: uuidSchema,
  configuration: z.unknown(),
  accessToken: z.unknown(),
  url: z.string().max(256),
  body: z.string(),
});

/** Internal fetch bridge only; the native boundary independently checks routing. */
export function encodeNativeHostedRequest(input: unknown): string {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  const value = parsed.data;
  const configuration = hostedDataConfiguration(value.configuration);
  const accessToken = hostedUserCredential(
    { userId: configuration.userId, accessToken: value.accessToken },
    configuration.userId,
    configuration.projectReference,
  );
  const body = encoder.encode(value.body);
  if (body.byteLength > MAX_BODY_BYTES) throw platformError("invalid_input");
  return JSON.stringify({
    protocolVersion: 1,
    callId: value.callId,
    configuration,
    accessToken,
    url: value.url,
    bodyBase64: base64(body),
  });
}

const replySchema = z.strictObject({
  protocolVersion: z.literal(1),
  callId: uuidSchema,
  status: z.number().int().min(200).max(599),
  contentType: z.string().max(512).nullable(),
  bodyBase64: z.string(),
});

/** Malformed IPC replies are uncertain transport failures, never retry-safe writes. */
export function decodeNativeHostedReply(input: unknown, callId: string) {
  try {
    if (
      typeof input !== "string" ||
      encoder.encode(input).byteLength > MAX_WIRE_BYTES
    )
      throw new Error();
    const reply = replySchema.parse(JSON.parse(input));
    if (reply.callId !== callId) throw new Error();
    const binary = atob(reply.bodyBase64);
    if (binary.length > MAX_BODY_BYTES || btoa(binary) !== reply.bodyBase64)
      throw new Error();
    return {
      status: reply.status,
      contentType: reply.contentType,
      body: Uint8Array.from(binary, (character) => character.charCodeAt(0)),
    };
  } catch {
    throw new Error("Invalid native HTTP response");
  }
}
