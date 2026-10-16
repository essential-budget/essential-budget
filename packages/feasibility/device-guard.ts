import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  assertDisposableDeviceTarget,
  deviceRequestSchema,
  deviceTargetSchema,
  identifyCreatedDeviceTarget,
} from "./src/device-target.js";

try {
  const raw: unknown = JSON.parse(readFileSync(0, "utf8"));
  const validation = z
    .strictObject({
      operation: z.literal("request"),
      expected: deviceRequestSchema,
    })
    .safeParse(raw);
  if (validation.success) {
    process.stdout.write("null\n");
    process.exit(0);
  }
  const input = z
    .discriminatedUnion("operation", [
      z.strictObject({
        operation: z.literal("observe"),
        observation: z.unknown(),
        expected: deviceTargetSchema,
      }),
      z.strictObject({
        operation: z.literal("created"),
        observation: z.unknown(),
        expected: deviceRequestSchema,
      }),
    ])
    .parse(raw);
  const result =
    input.operation === "observe"
      ? assertDisposableDeviceTarget(input.observation, input.expected)
      : identifyCreatedDeviceTarget(input.observation, input.expected);
  process.stdout.write(JSON.stringify(result) + "\n");
} catch {
  process.stderr.write(
    "Device ownership verification failed; operation refused.\n",
  );
  process.exitCode = 1;
}
