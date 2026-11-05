import { z } from "zod";
import { countSchema } from "./primitives.js";

/** A provider observation supplied only by the privileged backup worker. */
export const backupCapacityObservationSchema = z
  .strictObject({
    availableBytes: countSchema,
    totalBytes: countSchema.positive(),
    sampledAt: countSchema.positive(),
  })
  .refine((value) => value.availableBytes <= value.totalBytes);
