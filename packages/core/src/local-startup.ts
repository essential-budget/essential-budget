import { z } from "zod";

/** Informational native stages. Only bootstrap establishes a session. */
export const localStartupProgressSchema = z.strictObject({
  stage: z.enum([
    "waiting",
    "preparing",
    "credentials",
    "initializing",
    "recovering",
    "schema",
    "recovery-required",
    "failed",
  ]),
});
export type LocalStartupProgress = z.infer<typeof localStartupProgressSchema>;

const messages = {
  waiting: "local_startup_waiting",
  preparing: "local_startup_preparing",
  credentials: "local_startup_credentials",
  initializing: "local_startup_initializing",
  recovering: "local_startup_recovering",
  schema: "local_startup_schema",
  "recovery-required": "local_startup_finishing",
  failed: "local_startup_failed",
} as const;

export function localStartupMessage(stage: LocalStartupProgress["stage"]) {
  return messages[stage];
}
