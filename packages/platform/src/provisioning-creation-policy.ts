import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import {
  provisioningProjectName,
  matchesProvisioningProject,
  parseProvisioningProject,
} from "@essential-budget/core/hosted-provisioning-project";
import { parseProvisioningProjectRecord } from "@essential-budget/core/hosted-provisioning-recovery";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";
import { provisioningOriginInitializer } from "./provisioning-origin-sql.js";

/** Only a committed claim may reach this boundary; its durable ownership is enforced by the coordinator. */
export function provisioningCreationRequest(
  claimInput: unknown,
  credentialInput: unknown,
  passwordInput: unknown,
) {
  const claim = parseProvisioningProjectRecord(claimInput),
    credential = provisioningManagementCredential(credentialInput),
    password = z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .safeParse(passwordInput);
  if (!claim.dispatched || claim.project !== null || !password.success)
    throw new DomainError("invalid_input");
  return Object.freeze({
    url: "https://api.supabase.com/v1/projects",
    method: "POST" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    }),
    body: JSON.stringify({
      name: provisioningProjectName(claim.intent.runId),
      organization_slug: claim.intent.organizationSlug,
      region_selection: { type: "specific", code: claim.intent.region },
      db_pass: password.data,
      db_sql: provisioningOriginInitializer,
    }),
  });
}

/** The response establishes an observation, not permission to migrate an existing database. */
export function provisioningCreationResult(
  claimInput: unknown,
  input: unknown,
) {
  const claim = parseProvisioningProjectRecord(claimInput);
  try {
    const project = parseProvisioningProject(input);
    if (
      !claim.dispatched ||
      claim.project !== null ||
      !matchesProvisioningProject(claim.intent, project.identity) ||
      project.status === "REMOVED"
    )
      throw new Error("correlation");
    return project;
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
