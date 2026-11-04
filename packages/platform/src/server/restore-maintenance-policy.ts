import { z } from "zod";
import { restoreHousekeepingRequestSchema } from "@essential-budget/core/restore-maintenance";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { DomainError } from "@essential-budget/core/primitives";
export function restoreHousekeepingRequest(reference: string, input: unknown) {
  const parsed = restoreHousekeepingRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return {
    url: `${hostedFileOrigin(reference)}/rest/v1/rpc/fn_portable_restore_housekeeping`,
    method: "POST" as const,
    contentType: "application/json" as const,
    body: JSON.stringify({ request: parsed.data }),
    response: {
      kind: "worker" as const,
      status: 200 as const,
      format: "json" as const,
      maximum: 2048,
    },
  };
}
export const restoreHousekeepingSummarySchema = z
  .strictObject({
    state: z.enum(["complete", "skipped", "interrupted"]),
    purgedRows: z.number().int().min(0).max(256),
    closedStages: z.number().int().min(0).max(1),
    objects: z.enum([
      "skipped",
      "interrupted",
      "cleanup-idle",
      "lease-lost",
      "cleanup-blocked",
      "cleanup-recorded",
      "cleanup-retry",
    ]),
  })
  .refine(
    (value) =>
      value.state !== "skipped" ||
      (value.purgedRows === 0 &&
        value.closedStages === 0 &&
        value.objects === "skipped"),
  );
