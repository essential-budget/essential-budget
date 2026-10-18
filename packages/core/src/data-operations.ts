import { z } from "zod";

/** Native and hosted transports implement only these existing data operations. */
export const dataOperationSchema = z.enum([
  "bootstrap",
  "budget.mutate",
  "account.mutate",
  "category.mutate",
  "flow.mutate",
  "transaction.mutate",
  "occurrence.mutate",
  "resolution.mutate",
]);
export type DataOperation = z.infer<typeof dataOperationSchema>;
