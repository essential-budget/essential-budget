import { z } from "zod";

export const historyStatusSchema = z.enum(["resolved", "deleted"]);

export const historyStatusesSchema = z
  .array(historyStatusSchema)
  .max(2)
  .refine((values) => new Set(values).size === values.length)
  .transform((values) =>
    (["resolved", "deleted"] as const).filter((value) =>
      values.includes(value),
    ),
  );
