import { z } from "zod";
import { DomainError } from "./primitives.js";
import { provisioningMigrationOrigin } from "./hosted-provisioning-origin.js";

const serviceSchema = z.enum(["auth", "realtime"]);
export type ProvisioningService = z.infer<typeof serviceSchema>;
export function provisioningService(input: unknown): ProvisioningService {
  const parsed = serviceSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

const authSchema = z.object({ disable_signup: z.boolean().nullable() });
const realtimeSchema = z.object({ private_only: z.boolean().nullable() });

/** Projects only the required setting; provider configuration can contain unrelated secrets. */
export function provisioningServiceConfiguration(
  serviceInput: unknown,
  responseInput: unknown,
) {
  const service = provisioningService(serviceInput);
  const parsed = (service === "auth" ? authSchema : realtimeSchema).safeParse(
    responseInput,
  );
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const value =
    "disable_signup" in parsed.data
      ? parsed.data.disable_signup
      : parsed.data.private_only;
  return Object.freeze({ service, value, configured: value === true });
}

/** Fixed initial product settings, not a general configuration editor. */
export function provisioningServiceConfigurationPatch(serviceInput: unknown) {
  const service = provisioningService(serviceInput);
  return Object.freeze(
    service === "auth" ? { disable_signup: true } : { private_only: true },
  );
}

export function requireProvisioningServiceOriginal(
  expectedInput: unknown,
  currentInput: unknown,
  recordInput: unknown,
  buildId: string,
) {
  const expected = provisioningMigrationOrigin(
      expectedInput,
      recordInput,
      buildId,
    ),
    current = provisioningMigrationOrigin(currentInput, recordInput, buildId);
  if (
    expected.originId !== current.originId ||
    expected.createdAt !== current.createdAt
  )
    throw new DomainError("duplicate_request_mismatch");
  return current;
}
