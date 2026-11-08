import { z } from "zod";

/** Validated client target; it does not grant data or native permissions. */
export const runtimeSchema = z.enum(["web", "desktop"]);
export type Runtime = z.infer<typeof runtimeSchema>;
