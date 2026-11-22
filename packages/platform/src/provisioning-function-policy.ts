import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { parseProvisioningFunctionStageRecord } from "@essential-budget/core/hosted-provisioning-function-stage";
import { provisioningFunctionPublicationMetadata } from "@essential-budget/core/hosted-provisioning-functions";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";

/** Fixed current function metadata read. */
export function provisioningFunctionReadRequest(
  projectReferenceInput: string,
  credentialInput: unknown,
) {
  const reference = hostedConnectionSchema.shape.projectReference.safeParse(
      projectReferenceInput,
    ),
    credential = provisioningManagementCredential(credentialInput);
  if (!reference.success) throw new DomainError("invalid_input");
  return Object.freeze({
    url:
      "https://api.supabase.com/v1/projects/" + reference.data + "/functions",
    method: "GET" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Cache-Control": "no-store",
    }),
  });
}

/** Used only with this invocation's fresh remote permit; a serialized marker alone is not authority. */
export function provisioningFunctionPublicationRequest(
  recordInput: unknown,
  credentialInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(recordInput);
  if (record.publication === undefined || record.publication.matched)
    throw new DomainError("duplicate_request_mismatch");
  const body = JSON.stringify(provisioningFunctionPublicationMetadata(record)),
    base = provisioningFunctionReadRequest(
      record.intent.project.reference,
      credentialInput,
    );
  return Object.freeze({
    ...base,
    method: "PUT" as const,
    headers: Object.freeze({
      ...base.headers,
      "Content-Type": "application/json",
    }),
    body,
  });
}
