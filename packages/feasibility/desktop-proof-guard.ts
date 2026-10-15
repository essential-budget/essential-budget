import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  assertDesktopProof,
  desktopProofIdentitySchema,
} from "./src/desktop-proof.js";

try {
  const input: unknown = JSON.parse(readFileSync(0, "utf8"));
  const { observation, expected } = z
    .strictObject({
      observation: z.unknown(),
      expected: desktopProofIdentitySchema,
    })
    .parse(input);
  assertDesktopProof(observation, expected);
  process.stdout.write("Interactive desktop proof verified.\n");
} catch {
  process.stderr.write("Desktop proof verification failed; result refused.\n");
  process.exitCode = 1;
}
