import { z } from "zod";

const size = z.number().int().min(1).max(1_000_000_000);
const estimateSchema = z.object({
  quota: z.number().finite().nonnegative(),
  usage: z.number().finite().nonnegative(),
});

/** A null estimate means the browser lacks the optional estimation API. */
export function evaluateArchiveCapacity(
  estimate: unknown,
  bytes: number,
): "available" | "unknown" | "insufficient" {
  const required = size.parse(bytes) + 16 * 1024 * 1024;
  if (estimate === null) return "unknown";
  const parsed = estimateSchema.safeParse(estimate);
  if (!parsed.success) return "insufficient";
  return parsed.data.quota - parsed.data.usage >= required
    ? "available"
    : "insufficient";
}
