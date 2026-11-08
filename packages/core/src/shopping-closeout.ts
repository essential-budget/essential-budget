import { z } from "zod";
import { retainedLabelSchema } from "./entity-fields.js";
import { positiveQuantitySchema } from "./quantity.js";
/** Frozen item facts; current item edits must not rewrite the original comparison. */
export const shoppingCloseoutSnapshotSchema = z.strictObject({
  name: retainedLabelSchema,
  quantity: positiveQuantitySchema.nullable(),
});
export type ShoppingCloseoutSnapshot = z.infer<
  typeof shoppingCloseoutSnapshotSchema
>;
