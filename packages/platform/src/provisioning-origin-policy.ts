import { DomainError } from "@essential-budget/core/primitives";
import {
  provisioningOriginTarget,
  provisioningOriginClaimInput,
  requireProvisioningOriginClaim,
} from "@essential-budget/core/hosted-provisioning-origin";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";
import {
  provisioningOriginRead,
  provisioningOriginClaim,
} from "./provisioning-origin-sql.js";

function request(
  reference: string,
  credentialInput: unknown,
  query: string,
  parameters: readonly string[],
  readOnly: boolean,
) {
  const credential = provisioningManagementCredential(credentialInput);
  return Object.freeze({
    url:
      "https://api.supabase.com/v1/projects/" + reference + "/database/query",
    method: "POST" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    }),
    body: JSON.stringify({
      query,
      parameters,
      read_only: readOnly,
      disable_statement_timeout: false,
    }),
  });
}
export function provisioningOriginReadRequest(
  recordInput: unknown,
  credential: unknown,
) {
  const record = provisioningOriginTarget(recordInput);
  return request(
    record.project.reference,
    credential,
    provisioningOriginRead,
    [],
    true,
  );
}
export function provisioningOriginClaimRequest(
  originInput: unknown,
  recordInput: unknown,
  credential: unknown,
) {
  const { origin, record } = provisioningOriginClaimInput(
    originInput,
    recordInput,
  );
  return request(
    record.project.reference,
    credential,
    provisioningOriginClaim,
    [
      origin.originId,
      JSON.stringify(record.intent),
      JSON.stringify(record.project),
    ],
    false,
  );
}
export function provisioningOriginClaimResult(
  originInput: unknown,
  recordInput: unknown,
  input: unknown,
) {
  if (Array.isArray(input) && input.length === 0)
    throw new DomainError("duplicate_request_mismatch");
  return requireProvisioningOriginClaim(originInput, recordInput, input);
}
