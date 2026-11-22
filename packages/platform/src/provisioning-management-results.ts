import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import {
  parseProvisioningProject,
  provisioningOrganizationSchema,
  provisioningRegionSchema,
} from "@essential-budget/core/hosted-provisioning-project";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { provisioningHealthServices } from "./provisioning-management-policy.js";

const organizationSchema = z
  .object({
    id: z.string().min(1),
    slug: provisioningOrganizationSchema,
    name: z.string().min(1),
  })
  .readonly();
const organizationsSchema = z
  .array(organizationSchema)
  .readonly()
  .refine(
    (values) =>
      new Set(values.map((value) => value.slug)).size === values.length &&
      new Set(values.map((value) => value.id)).size === values.length,
  );
const organizationPlanSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  plan: z.enum(["free", "pro", "team", "enterprise", "platform"]).optional(),
});
const regionSchema = z.object({
  code: provisioningRegionSchema,
  name: z.string().min(1),
  type: z.literal("specific"),
  provider: z.enum(["AWS", "AWS_K8S", "AWS_NIMBUS"]),
  status: z.enum(["capacity", "other"]).optional(),
});
const regionsSchema = z.object({
  all: z.object({ specific: z.array(regionSchema) }),
});
const healthSchema = z
  .array(
    z
      .object({
        name: z.enum(provisioningHealthServices),
        status: z.enum(["COMING_UP", "ACTIVE_HEALTHY", "UNHEALTHY"]),
      })
      .readonly(),
  )
  .length(provisioningHealthServices.length)
  .refine(
    (values) =>
      new Set(values.map((value) => value.name)).size === values.length,
  );

export function provisioningOrganizations(input: unknown) {
  const parsed = organizationsSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  return parsed.data;
}

/** The response has an organization ID; correlation to its slug comes from the exact request URL. */
export function provisioningOrganizationPlan(
  organizationSlug: string,
  input: unknown,
) {
  const slug = provisioningOrganizationSchema.safeParse(organizationSlug),
    parsed = organizationPlanSchema.safeParse(input);
  if (!slug.success || !parsed.success)
    throw new DomainError("capability_unavailable");
  return Object.freeze({
    organizationSlug: slug.data,
    organizationId: parsed.data.id,
    name: parsed.data.name,
    plan: parsed.data.plan ?? null,
  });
}

export function provisioningRegions(organizationSlug: string, input: unknown) {
  const slug = provisioningOrganizationSchema.safeParse(organizationSlug),
    parsed = regionsSchema.safeParse(input);
  if (!slug.success || !parsed.success)
    throw new DomainError("capability_unavailable");
  const regions = parsed.data.all.specific;
  if (new Set(regions.map((region) => region.code)).size !== regions.length)
    throw new DomainError("capability_unavailable");
  return Object.freeze({
    organizationSlug: slug.data,
    regions: Object.freeze(
      regions.map((region) =>
        Object.freeze({
          code: region.code,
          name: region.name,
          provider: region.provider,
          unavailableReason: region.status ?? null,
        }),
      ),
    ),
  });
}

export function provisioningProjectResult(
  projectReference: string,
  input: unknown,
) {
  try {
    const expected =
        hostedConnectionSchema.shape.projectReference.parse(projectReference),
      project = parseProvisioningProject(input);
    if (project.identity.reference !== expected) throw new Error("correlation");
    return project;
  } catch {
    throw new DomainError("capability_unavailable");
  }
}

/** Deprecated booleans and service diagnostic strings never establish readiness. */
export function provisioningHealth(input: unknown) {
  const parsed = healthSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const services = Object.freeze(
    provisioningHealthServices.map((name) =>
      parsed.data.find((value) => value.name === name)!,
    ),
  );
  return Object.freeze({
    services,
    ready: services.every((service) => service.status === "ACTIVE_HEALTHY"),
  });
}
