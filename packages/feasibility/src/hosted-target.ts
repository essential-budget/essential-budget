import { z } from "zod";
import { runTokenSchema } from "./disposable-target.js";

export const projectRefSchema = z.string().regex(/^[a-z]{20}$/);
export const organizationSlugSchema = z.string().regex(/^[\w-]{1,100}$/);

export const hostedTargetSchema = z.strictObject({
  runToken: runTokenSchema,
  projectId: z.string().min(1),
  projectRef: projectRefSchema,
  seedProjectRef: projectRefSchema,
  organizationSlug: organizationSlugSchema,
});
export type HostedTarget = z.infer<typeof hostedTargetSchema>;

const projectSchema = z.object({
  id: z.string(),
  ref: projectRefSchema,
  name: z.string(),
  organization_slug: organizationSlugSchema,
});

/** The provided seed project is never a disposable target. */
export function assertDisposableHostedProject(
  observation: unknown,
  expected: HostedTarget,
): void {
  const target = hostedTargetSchema.parse(expected);
  const project = projectSchema.parse(observation);
  if (
    target.projectRef === target.seedProjectRef ||
    project.id !== target.projectId ||
    project.ref !== target.projectRef ||
    project.organization_slug !== target.organizationSlug ||
    project.name !== `eb-probe-${target.runToken}`
  ) {
    throw new Error("Disposable hosted project identity mismatch; refused");
  }
}

const freeOrganizationSchema = z.object({ plan: z.literal("free") });

/** Never infer a free plan from a missing or unfamiliar billing field. */
export function assertFreeOrganization(observation: unknown): void {
  freeOrganizationSchema.parse(observation);
}

const projectListSchema = z.object({
  projects: z.array(z.object({ ref: projectRefSchema })),
  pagination: z.object({
    offset: z.number().int().nonnegative(),
    count: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
  }),
});

/** A forbidden project read is not absence; require a complete authorized list. */
export function assertHostedProjectAbsent(
  observation: unknown,
  expectedRef: string,
): void {
  const ref = projectRefSchema.parse(expectedRef);
  const listing = projectListSchema.parse(observation);
  const refs = listing.projects.map((project) => project.ref);
  if (
    listing.pagination.offset !== 0 ||
    listing.pagination.count !== refs.length ||
    listing.pagination.limit < refs.length ||
    new Set(refs).size !== refs.length ||
    refs.includes(ref)
  ) {
    throw new Error("Hosted project absence is not established");
  }
}

const servicesSchema = z
  .array(
    z.object({
      name: z.enum(["auth", "db", "rest", "realtime"]),
      status: z.literal("ACTIVE_HEALTHY"),
    }),
  )
  .length(4);

export function assertHostedServicesHealthy(observation: unknown): void {
  const services = servicesSchema.parse(observation);
  if (new Set(services.map((service) => service.name)).size !== 4) {
    throw new Error("Each required hosted service must be healthy");
  }
}
