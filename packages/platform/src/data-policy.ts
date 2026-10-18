import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";

const timeoutSchema = z.number().int().min(1).max(30000);
const correlationSchema = z.object({ requestId: uuidSchema });

export function dataTimeout(input: unknown): number {
  const parsed = timeoutSchema.safeParse(input === undefined ? 10000 : input);
  if (!parsed.success) throw platformError("invalid_input");
  return parsed.data;
}

export function matchesDataReceipt(
  result: unknown,
  requestId: string,
): boolean {
  const parsed = correlationSchema.safeParse(result);
  return parsed.success && parsed.data.requestId === requestId;
}
