import { z } from "zod";
import { DomainError, instantSchema, uuidSchema } from "./primitives.js";
import { toISO } from "./dates.js";
import { hostedConnectionSchema } from "./hosted-connection.js";

export const provisioningOrganizationSchema = z.string().regex(/^[\w-]+$/);
/** Region codes come from current discovery, not a permanently embedded region list. */
export const provisioningRegionSchema = z.string().regex(/^[a-z][a-z0-9-]*$/);
export const provisioningIntentSchema = z
  .strictObject({
    runId: uuidSchema,
    organizationSlug: provisioningOrganizationSchema,
    region: provisioningRegionSchema,
    groupName: hostedConnectionSchema.shape.name,
    requestedAt: instantSchema,
    buildId: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .readonly();
export type ProvisioningIntent = z.infer<typeof provisioningIntentSchema>;

export function parseProvisioningIntent(input: unknown): ProvisioningIntent {
  const parsed = provisioningIntentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** A correlation marker, never proof of ownership or permission to mutate a project. */
export function provisioningProjectName(runId: string): string {
  const parsed = uuidSchema.safeParse(runId);
  if (!parsed.success) throw new DomainError("invalid_input");
  return "essential-budget-" + parsed.data;
}

export const provisioningProjectIdentitySchema = z
  .strictObject({
    reference: hostedConnectionSchema.shape.projectReference,
    organizationSlug: provisioningOrganizationSchema,
    name: z.string().min(1).max(256),
    region: provisioningRegionSchema,
    createdAt: instantSchema,
  })
  .readonly();
export type ProvisioningProjectIdentity = z.infer<
  typeof provisioningProjectIdentitySchema
>;
export const provisioningProjectStatusSchema = z.enum([
  "INACTIVE",
  "ACTIVE_HEALTHY",
  "ACTIVE_UNHEALTHY",
  "COMING_UP",
  "UNKNOWN",
  "GOING_DOWN",
  "INIT_FAILED",
  "REMOVED",
  "RESTORING",
  "UPGRADING",
  "PAUSING",
  "RESTORE_FAILED",
  "RESTARTING",
  "PAUSE_FAILED",
  "RESIZING",
  "PROMOTING",
]);

/** Public API projections deliberately discard database hosts and unrelated response fields. */
const wireProjectSchema = z.object({
  ref: hostedConnectionSchema.shape.projectReference,
  organization_slug: provisioningOrganizationSchema,
  name: provisioningProjectIdentitySchema.unwrap().shape.name,
  region: provisioningRegionSchema,
  created_at: z.iso.datetime({ offset: true }),
  status: provisioningProjectStatusSchema,
});
export function parseProvisioningProject(input: unknown) {
  const parsed = wireProjectSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const project = parsed.data;
  try {
    return Object.freeze({
      identity: provisioningProjectIdentitySchema.parse({
        reference: project.ref,
        organizationSlug: project.organization_slug,
        name: project.name,
        region: project.region,
        createdAt: toISO(new Date(project.created_at)),
      }),
      status: project.status,
    });
  } catch {
    throw new DomainError("invalid_input");
  }
}
export type ProvisioningProject = ReturnType<typeof parseProvisioningProject>;

export function matchesProvisioningProject(
  intent: ProvisioningIntent,
  identity: ProvisioningProjectIdentity,
): boolean {
  return (
    identity.organizationSlug === intent.organizationSlug &&
    identity.region === intent.region &&
    identity.name === provisioningProjectName(intent.runId)
  );
}
