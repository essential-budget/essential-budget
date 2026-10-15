import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  assertDisposableCloudTarget,
  cloudTargetSchema,
} from "./src/cloud-target.js";

// This opt-in boundary reads only its supplied observation, never cloud credentials.
try {
  const input: unknown = JSON.parse(readFileSync(0, "utf8"));
  const { observation, expected } = z
    .strictObject({ observation: z.unknown(), expected: cloudTargetSchema })
    .parse(input);
  assertDisposableCloudTarget(observation, expected);
  process.stdout.write("Disposable cloud target verified.\n");
} catch {
  process.stderr.write(
    "Cloud target verification failed; operation refused.\n",
  );
  process.exitCode = 1;
}
