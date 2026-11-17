import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import {
  provisioningService,
  provisioningServiceConfigurationPatch,
} from "@essential-budget/core/hosted-provisioning-services";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";

export function provisioningServiceReadRequest(
  referenceInput: string,
  serviceInput: unknown,
  credentialInput: unknown,
) {
  const reference =
      hostedConnectionSchema.shape.projectReference.safeParse(referenceInput),
    service = provisioningService(serviceInput),
    credential = provisioningManagementCredential(credentialInput);
  if (!reference.success) throw new DomainError("invalid_input");
  return Object.freeze({
    url:
      "https://api.supabase.com/v1/projects/" +
      reference.data +
      "/config/" +
      service,
    method: "GET" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Cache-Control": "no-store",
    }),
  });
}

export function provisioningServicePatchRequest(
  referenceInput: string,
  serviceInput: unknown,
  credentialInput: unknown,
) {
  const base = provisioningServiceReadRequest(
    referenceInput,
    serviceInput,
    credentialInput,
  );
  return Object.freeze({
    ...base,
    method: "PATCH" as const,
    headers: Object.freeze({
      ...base.headers,
      "Content-Type": "application/json",
    }),
    body: JSON.stringify(provisioningServiceConfigurationPatch(serviceInput)),
  });
}
