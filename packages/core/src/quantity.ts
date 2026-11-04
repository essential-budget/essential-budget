import { Decimal } from "decimal.js";
import { z } from "zod";
/** Exact stored quantity: positive, at most eight decimal places, no numeric coercion. */
export const positiveQuantitySchema = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,8})?$/)
  .pipe(
    z.string().refine((value) => {
      const Exact = Decimal.clone({ precision: 40 });
      const quantity = new Exact(value);
      return quantity.gt(0) && quantity.lte("9007199254740991");
    }),
  );
