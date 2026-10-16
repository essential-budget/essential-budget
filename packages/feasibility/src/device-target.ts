import { z } from "zod";
import { runTokenSchema } from "./disposable-target.js";

export const deviceRequestSchema = z.strictObject({
  project: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  projectNumber: z.string().regex(/^[1-9][0-9]{0,19}$/),
  token: runTokenSchema,
  model: z.string().regex(/^[a-z0-9_-]{1,64}$/),
  api: z.string().regex(/^[1-9][0-9]{0,2}$/),
  expireTime: z.iso.datetime({ precision: 0 }),
});
export const deviceTargetSchema = deviceRequestSchema.extend({
  name: z
    .string()
    .regex(/^projects\/[a-z0-9-]+\/deviceSessions\/[a-zA-Z0-9-]+$/),
});
export type DeviceRequest = z.infer<typeof deviceRequestSchema>;
export type DeviceTarget = z.infer<typeof deviceTargetSchema>;

const sessionSchema = z.object({
  name: z.string(),
  expireTime: z.iso.datetime(),
  state: z.enum([
    "REQUESTED",
    "PENDING",
    "ACTIVE",
    "FINISHED",
    "EXPIRED",
    "UNAVAILABLE",
    "ERROR",
  ]),
  androidDevice: z.object({
    androidModelId: z.string(),
    androidVersionId: z.string(),
  }),
});

/** Cleanup uses the authenticated creation receipt; mutable metadata never substitutes for exact identity. */
export function assertDisposableDeviceTarget(
  observation: unknown,
  expected: DeviceTarget,
) {
  const target = deviceTargetSchema.parse(expected);
  const observed = sessionSchema.parse(observation);
  const project = target.name.split("/")[1];
  if (
    (project !== target.project && project !== target.projectNumber) ||
    observed.name !== target.name ||
    observed.androidDevice.androidModelId !== target.model ||
    observed.androidDevice.androidVersionId !== target.api
  ) {
    throw new Error("Disposable device identity mismatch; operation refused");
  }
  return { name: observed.name, state: observed.state };
}

/** Validate the response to this authenticated create, before persisting its cleanup identity. */
export function identifyCreatedDeviceTarget(
  observation: unknown,
  expected: DeviceRequest,
) {
  const request = deviceRequestSchema.parse(expected);
  const created = sessionSchema
    .extend({
      clientInfo: z.object({
        client: z.literal("essential-budget-recovery-fixture"),
        version: z.string(),
      }),
    })
    .parse(observation);
  if (
    created.clientInfo.version !== request.token ||
    created.expireTime !== request.expireTime
  ) {
    throw new Error(
      "Creation receipt does not match this request; operation refused",
    );
  }
  return assertDisposableDeviceTarget(created, {
    ...request,
    name: created.name,
  });
}
