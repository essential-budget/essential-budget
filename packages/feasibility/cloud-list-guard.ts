import { readFileSync } from "node:fs";
import { z } from "zod";
import { matchingCloudResources } from "./src/cloud-target.js";

// This boundary validates supplied command receipts without contacting a service.
try {
  const { observation, token } = z
    .strictObject({ observation: z.unknown(), token: z.unknown() })
    .parse(JSON.parse(readFileSync(0, "utf8")));
  process.stdout.write(
    JSON.stringify(matchingCloudResources(observation, token)) + "\n",
  );
} catch {
  process.stderr.write(
    "Cloud listing verification failed; observation refused.\n",
  );
  process.exitCode = 1;
}
