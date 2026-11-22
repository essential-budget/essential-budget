import { z } from "zod";
import { countSchema, DomainError } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  parseProvisioningIntent,
  provisioningOrganizationSchema,
  provisioningProjectName,
  provisioningProjectStatusSchema,
  provisioningRegionSchema,
} from "./hosted-provisioning-project.js";

export const provisioningProjectPageRequestSchema = z.strictObject({
  organizationSlug: provisioningOrganizationSchema,
  offset: countSchema,
  limit: z.number().int().min(1).max(100),
});
const itemSchema = z
  .object({
    ref: hostedConnectionSchema.shape.projectReference,
    name: z.string().min(1).max(256),
    region: provisioningRegionSchema,
    is_branch: z.boolean(),
    status: provisioningProjectStatusSchema,
  })
  .readonly();
const pageSchema = z.object({
  projects: z.array(itemSchema).max(100).readonly(),
  pagination: z.object({
    count: countSchema,
    limit: provisioningProjectPageRequestSchema.shape.limit,
    offset: countSchema,
  }),
});
const discoverySchema = z
  .strictObject({
    organizationSlug: provisioningOrganizationSchema,
    totalCount: countSchema,
    nextOffset: countSchema.nullable(),
    projects: z.array(itemSchema).readonly(),
  })
  .refine((value) =>
    value.nextOffset === null
      ? value.projects.length === value.totalCount
      : value.projects.length > 0 &&
        value.nextOffset === value.projects.length &&
        value.projects.length < value.totalCount,
  )
  .readonly();
export type ProvisioningProjectDiscovery = z.infer<typeof discoverySchema>;

/** Offset/count correlation and unique refs detect incomplete or changing traversals. */
export function advanceProvisioningProjectDiscovery(
  previousInput: ProvisioningProjectDiscovery | null,
  requestInput: unknown,
  pageInput: unknown,
): ProvisioningProjectDiscovery {
  const request = provisioningProjectPageRequestSchema.safeParse(requestInput),
    page = pageSchema.safeParse(pageInput),
    previous = discoverySchema.nullable().safeParse(previousInput);
  if (!request.success || !page.success || !previous.success)
    throw new DomainError("invalid_input");
  const { organizationSlug, offset, limit } = request.data,
    { projects, pagination } = page.data,
    prior = previous.data;
  if (
    pagination.offset !== offset ||
    pagination.limit !== limit ||
    projects.length > limit
  )
    throw new DomainError("invalid_input");
  if (
    prior === null
      ? offset !== 0
      : prior.organizationSlug !== organizationSlug ||
        prior.nextOffset !== offset ||
        prior.totalCount !== pagination.count
  )
    throw new DomainError("invalid_input");
  const combined = [...(prior?.projects ?? []), ...projects],
    received = combined.length;
  if (
    received > pagination.count ||
    (received < pagination.count && projects.length !== limit) ||
    new Set(combined.map((project) => project.ref)).size !== received
  )
    throw new DomainError("invalid_input");
  return discoverySchema.parse({
    organizationSlug,
    totalCount: pagination.count,
    nextOffset: received === pagination.count ? null : received,
    projects: combined,
  });
}

/** A unique list match is only a candidate for an exact GET and ownership verification. */
export function findProvisioningProjectCandidate(
  intentInput: unknown,
  discoveryInput: unknown,
) {
  const intent = parseProvisioningIntent(intentInput),
    parsed = discoverySchema.safeParse(discoveryInput);
  if (!parsed.success) throw new DomainError("invalid_input");
  const discovery = parsed.data;
  if (
    discovery.organizationSlug !== intent.organizationSlug ||
    discovery.nextOffset !== null ||
    new Set(discovery.projects.map((project) => project.ref)).size !==
      discovery.totalCount
  )
    throw new DomainError("invalid_input");
  const name = provisioningProjectName(intent.runId),
    matches = discovery.projects.filter((project) => project.name === name);
  if (matches.length === 0)
    return Object.freeze({ status: "not-observed" as const });
  if (matches.length !== 1)
    return Object.freeze({ status: "ambiguous" as const });
  const project = matches[0]!;
  if (
    project.region !== intent.region ||
    project.is_branch ||
    project.status === "REMOVED"
  )
    return Object.freeze({ status: "mismatch" as const });
  return Object.freeze({
    status: "candidate" as const,
    reference: project.ref,
  });
}
