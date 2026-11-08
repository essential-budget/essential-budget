import { z } from "zod";
import { fileScopeSchema } from "./files.js";
import { databaseTextSchema } from "./entity-fields.js";
import { countSchema, uuidSchema, versionSchema } from "./primitives.js";

// Internal resource selectors are an exact allowlist, never arbitrary SQL names.
export const searchResourceSchema = z.enum([
  "history",
  "user_themes",
  "icon_sets",
  "receipts",
  "receipt_lines",
  "recipes",
  "recipe_ingredients",
]);
export const searchLanguageSchema = z.enum(["english", "spanish", "simple"]);
export const searchReindexRequestSchema = z
  .strictObject({
    requestId: uuidSchema,
    scope: fileScopeSchema,
    resource: searchResourceSchema,
    language: databaseTextSchema
      .min(1)
      .refine((value) => [...value].length <= 64),
  })
  .refine(
    (value) =>
      ["user_themes", "icon_sets"].includes(value.resource) ===
      (value.scope.kind === "personal"),
  );
export type SearchReindexRequest = z.infer<typeof searchReindexRequestSchema>;

export const searchReindexReceiptSchema = z.strictObject({
  requestId: uuidSchema,
  jobId: uuidSchema,
  generation: versionSchema,
  resource: searchResourceSchema,
  language: searchLanguageSchema,
});
export type SearchReindexReceipt = z.infer<typeof searchReindexReceiptSchema>;

export const searchReindexBatchSchema = z.strictObject({
  jobId: uuidSchema,
  claimToken: uuidSchema,
  claimFence: versionSchema,
  batchSize: z.number().int().min(1).max(200),
});
export type SearchReindexBatch = z.infer<typeof searchReindexBatchSchema>;

// These are private worker dispositions. The shared runtime owns job terminal
// transitions and translated user status; no claim token enters a result.
export const searchReindexResultSchema = z
  .discriminatedUnion("state", [
    z.strictObject({ state: z.literal("lease-lost") }),
    z.strictObject({ state: z.literal("cancelled") }),
    z.strictObject({ state: z.literal("denied") }),
    z.strictObject({ state: z.literal("superseded") }),
    z.strictObject({
      state: z.literal("progress"),
      processed: z.number().int().min(1).max(200),
      done: countSchema,
    }),
    z.strictObject({
      state: z.literal("complete"),
      processed: z.number().int().min(0).max(200),
      done: countSchema,
    }),
  ])
  .refine((value) => !("processed" in value) || value.done >= value.processed);
export type SearchReindexResult = z.infer<typeof searchReindexResultSchema>;
