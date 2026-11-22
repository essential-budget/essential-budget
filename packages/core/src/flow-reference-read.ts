import { z } from "zod";
import { flowListResultSchema } from "./budget-contents.js";
import { uuidSchema } from "./primitives.js";

export const flowReferenceRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  reference: z.strictObject({
    kind: z.enum(["account", "category"]),
    id: uuidSchema,
  }),
});
export type FlowReferenceRequest = z.infer<typeof flowReferenceRequestSchema>;

/** Validate the complete authorized collection before selecting base references. */
export function flowReferenceListSchema(request: unknown) {
  const { budgetId, reference } = flowReferenceRequestSchema.parse(request);
  return flowListResultSchema
    .refine((value) => value.budgetId === budgetId)
    .transform((value) => ({
      ...value,
      reference: { ...reference },
      items: value.items.filter(
        (flow) =>
          (reference.kind === "account" ? flow.accountId : flow.categoryId) ===
          reference.id,
      ),
    }));
}
export type FlowReferenceList = z.infer<
  ReturnType<typeof flowReferenceListSchema>
>;
