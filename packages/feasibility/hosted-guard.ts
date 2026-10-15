import { z } from "zod";
import {
  assertDisposableHostedProject,
  assertFreeOrganization,
  assertHostedProjectAbsent,
  assertHostedServicesHealthy,
  hostedTargetSchema,
  projectRefSchema,
} from "./src/hosted-target.js";

const inputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("free"), observation: z.unknown() }),
  z.strictObject({ kind: z.literal("services"), observation: z.unknown() }),
  z.strictObject({
    kind: z.literal("absent"),
    observation: z.unknown(),
    expectedRef: projectRefSchema,
  }),
  z.strictObject({
    kind: z.literal("project"),
    observation: z.unknown(),
    expected: hostedTargetSchema,
  }),
]);

try {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  const input = inputSchema.parse(JSON.parse(Buffer.concat(chunks).toString()));
  if (input.kind === "free") assertFreeOrganization(input.observation);
  else if (input.kind === "services")
    assertHostedServicesHealthy(input.observation);
  else if (input.kind === "absent")
    assertHostedProjectAbsent(input.observation, input.expectedRef);
  else assertDisposableHostedProject(input.observation, input.expected);
  console.log("Hosted target guard passed");
} catch {
  console.error("Hosted target guard rejected the input");
  process.exitCode = 1;
}
