import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";

/** Current function metadata only; there is no upload, update or delete descriptor. */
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
