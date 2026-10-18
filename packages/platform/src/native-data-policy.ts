import { z } from "zod";
import {
  connectionContextSchema,
  sessionContextSchema,
  budgetCommandSchema,
  accountCommandSchema,
  categoryCommandSchema,
  flowCommandSchema,
  transactionCommandSchema,
  occurrenceCommandSchema,
  resolutionCommandSchema,
} from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";

const MAX_NATIVE_BYTES = 8 * 1024 * 1024;
const common = { protocolVersion: z.literal(1), callId: uuidSchema };
const session = sessionContextSchema.extend({ mode: z.literal("local") });
const mutation = { ...common, context: session };
const requestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...common,
    operation: z.literal("bootstrap"),
    context: connectionContextSchema.extend({ mode: z.literal("local") }),
    request: z.null(),
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("budget.mutate"),
    request: budgetCommandSchema,
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("account.mutate"),
    request: accountCommandSchema,
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("category.mutate"),
    request: categoryCommandSchema,
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("flow.mutate"),
    request: flowCommandSchema,
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("transaction.mutate"),
    request: transactionCommandSchema,
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("occurrence.mutate"),
    request: occurrenceCommandSchema,
  }),
  z.strictObject({
    ...mutation,
    operation: z.literal("resolution.mutate"),
    request: resolutionCommandSchema,
  }),
]);
const replySchema = z.discriminatedUnion("status", [
  z.strictObject({ ...common, status: z.literal("ok"), value: z.unknown() }),
  z.strictObject({
    ...common,
    callId: uuidSchema.nullable(),
    status: z.literal("error"),
    error: platformErrorSchema,
  }),
]);

export function encodeNativeDataRequest(input: unknown): string {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  const payload = JSON.stringify(parsed.data);
  if (new TextEncoder().encode(payload).byteLength > MAX_NATIVE_BYTES)
    throw platformError("invalid_input");
  return payload;
}

export function decodeNativeDataReply(
  input: unknown,
  callId: string,
): z.infer<typeof replySchema> {
  if (
    typeof input !== "string" ||
    new TextEncoder().encode(input).byteLength > MAX_NATIVE_BYTES
  )
    throw new Error("Invalid native data response");
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error("Invalid native data response");
  }
  const parsed = replySchema.safeParse(value);
  if (!parsed.success || parsed.data.callId !== callId)
    throw new Error("Invalid native data response");
  return parsed.data;
}
