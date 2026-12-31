import { z } from "zod";
import type { ConnectionContext, DataOperation } from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";

const timeoutSchema = z.number().int().min(1).max(30000);
const correlationSchema = z.object({ requestId: uuidSchema });

const DATA_SLOTS = 4;

export function nextDataSlotCount(current: number): number {
  if (!Number.isSafeInteger(current) || current < 0)
    throw platformError("invalid_input");
  if (current >= DATA_SLOTS) throw platformError("retry_later");
  return current + 1;
}

/** Reads that start together are admitted only when there is room for all of them. */
export function hasDataSlots(current: number, wanted: number): boolean {
  return current + wanted <= DATA_SLOTS;
}

export function dataTimeout(input: unknown): number {
  const parsed = timeoutSchema.safeParse(input === undefined ? 10000 : input);
  if (!parsed.success) throw platformError("invalid_input");
  return parsed.data;
}

/** Native recovery owns its lifetime; a caller may stop waiting at any time. */
export function dataRequestTimeout(
  mode: ConnectionContext["mode"],
  operation: DataOperation,
  timeoutMs: number,
): number | undefined {
  return mode === "local" && operation === "bootstrap" ? undefined : timeoutMs;
}

export function matchesDataReceipt(
  result: unknown,
  requestId: string,
): boolean {
  const parsed = correlationSchema.safeParse(result);
  return parsed.success && parsed.data.requestId === requestId;
}

/** A valid response for another job cannot satisfy this caller's request. */
export function matchesJobResponse(
  operation: "job.read" | "job.mutate",
  request: unknown,
  result: unknown,
): boolean {
  const target = z.object({ jobId: uuidSchema }).safeParse(request);
  const received = (
    operation === "job.read"
      ? z.object({ id: uuidSchema }).transform((value) => value.id)
      : z
          .object({ job: z.object({ id: uuidSchema }) })
          .transform((value) => value.job.id)
  ).safeParse(result);
  return (
    target.success && received.success && target.data.jobId === received.data
  );
}
