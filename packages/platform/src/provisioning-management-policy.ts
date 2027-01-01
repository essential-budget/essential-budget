import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { instanceOwnerRecoveryCredentialSchema } from "@essential-budget/core/instance-owner-recovery";
import { provisioningOrganizationSchema } from "@essential-budget/core/hosted-provisioning-project";
import { provisioningProjectPageRequestSchema } from "@essential-budget/core/hosted-provisioning-discovery";

const organizationFields = { organizationSlug: provisioningOrganizationSchema };
const projectFields = {
  projectReference: hostedConnectionSchema.shape.projectReference,
};
const requestSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("organizations") }),
  z.strictObject({
    operation: z.literal("organization"),
    ...organizationFields,
  }),
  z.strictObject({ operation: z.literal("regions"), ...organizationFields }),
  provisioningProjectPageRequestSchema.extend({
    operation: z.literal("projects"),
  }),
  z.strictObject({ operation: z.literal("project"), ...projectFields }),
  z.strictObject({ operation: z.literal("health"), ...projectFields }),
]);
export type ProvisioningManagementRead = z.infer<typeof requestSchema>;
const credentialSchema = z
  .strictObject({
    managementToken:
      instanceOwnerRecoveryCredentialSchema.shape.managementToken.refine(
        (value) => value.startsWith("sbp_fc"),
      ),
  })
  .readonly();
const configurationSchema = z
  .strictObject({
    timeoutMs: z.number().int().min(1).max(30000).default(30000),
  })
  .readonly();

export function provisioningManagementConfiguration(input: unknown) {
  const parsed = configurationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
export function provisioningManagementCredential(input: unknown) {
  const parsed = credentialSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/**
 * One Management `database/query` request for build-owned SQL. Callers validate the project
 * reference; the statement timeout always stays on.
 */
export function provisioningManagementQuery(
  projectReference: string,
  credentialInput: unknown,
  body: Readonly<Record<string, unknown>>,
) {
  const credential = provisioningManagementCredential(credentialInput);
  return Object.freeze({
    url:
      "https://api.supabase.com/v1/projects/" +
      projectReference +
      "/database/query",
    method: "POST" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    }),
    body: JSON.stringify({ ...body, disable_statement_timeout: false }),
  });
}

export const provisioningHealthServices = Object.freeze([
  "auth",
  "db",
  "rest",
  "storage",
  "realtime",
] as const);

/** Structured reads cannot supply an arbitrary destination, query, method or body. */
export function provisioningManagementRead(
  input: unknown,
  credentialInput: unknown,
) {
  const checked = requestSchema.safeParse(input),
    credential = provisioningManagementCredential(credentialInput);
  if (!checked.success) throw new DomainError("invalid_input");
  const request = checked.data;
  const url = new URL("https://api.supabase.com/v1/organizations");
  switch (request.operation) {
    case "organizations":
      break;
    case "organization":
      url.pathname += "/" + request.organizationSlug;
      break;
    case "regions":
      url.pathname = "/v1/projects/available-regions";
      url.searchParams.set("organization_slug", request.organizationSlug);
      break;
    case "projects":
      url.pathname += "/" + request.organizationSlug + "/projects";
      url.searchParams.set("offset", String(request.offset));
      url.searchParams.set("limit", String(request.limit));
      url.searchParams.set("sort", "created_asc");
      break;
    case "project":
      url.pathname = "/v1/projects/" + request.projectReference;
      break;
    case "health":
      url.pathname = "/v1/projects/" + request.projectReference + "/health";
      url.searchParams.set("services", provisioningHealthServices.join(","));
      break;
  }
  return Object.freeze({
    url: url.href,
    method: "GET" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Cache-Control": "no-store",
    }),
  });
}

/** No response body or upstream message is included in a public failure. */
export function requireProvisioningManagementResponse(
  status: number,
  contentType: string | null,
  expectedStatus: 200 | 201 | 204 = 200,
): void {
  if (status === 401 || status === 403) throw new DomainError("denied");
  if (status === 404) throw new DomainError("not_found");
  if (
    status === 429 ||
    (Number.isInteger(status) && status >= 500 && status <= 599)
  )
    throw new DomainError("retry_later");
  if (
    status !== expectedStatus ||
    (expectedStatus !== 204 &&
      !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType ?? ""))
  )
    throw new DomainError("capability_unavailable");
}
