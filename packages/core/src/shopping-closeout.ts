import { z } from "zod";
import { databaseTextSchema } from "./entity-fields.js";
import { positiveQuantitySchema } from "./quantity.js";
/** Frozen item facts; current item edits must not rewrite the original comparison. */
export const shoppingCloseoutSnapshotSchema = z.strictObject({
  name: databaseTextSchema.refine((value) => /[^ ]/.test(value)),
  quantity: positiveQuantitySchema.nullable(),
});
export type ShoppingCloseoutSnapshot = z.infer<
  typeof shoppingCloseoutSnapshotSchema
>;
