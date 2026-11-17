import { z } from "zod";
import { DomainError } from "./primitives.js";
import {
  parseProvisioningIntent,
  provisioningIntentSchema,
  provisioningOrganizationSchema,
  provisioningRegionSchema,
} from "./hosted-provisioning-project.js";

export const provisioningPlanSchema = z.enum([
  "free",
  "pro",
  "team",
  "enterprise",
  "platform",
]);
export const provisioningOrganizationReviewSchema = z
  .strictObject({
    organizationSlug: provisioningOrganizationSchema,
    organizationId: z.string().min(1),
    name: z.string().min(1),
    plan: provisioningPlanSchema.nullable(),
  })
  .readonly();
const regionSchema = z
  .strictObject({
    code: provisioningRegionSchema,
    name: z.string().min(1),
    provider: z.enum(["AWS", "AWS_K8S", "AWS_NIMBUS"]),
    unavailableReason: z.enum(["capacity", "other"]).nullable(),
  })
  .readonly();
export const provisioningRegionReviewSchema = z
  .strictObject({
    organizationSlug: provisioningOrganizationSchema,
    regions: z.array(regionSchema).readonly(),
  })
  .refine(
    (value) =>
      new Set(value.regions.map((region) => region.code)).size ===
      value.regions.length,
  )
  .readonly();
const reviewSchema = z
  .strictObject({
    intent: provisioningIntentSchema,
    organization: provisioningOrganizationReviewSchema,
    region: regionSchema,
  })
  .refine(
    (value) =>
      value.organization.organizationSlug === value.intent.organizationSlug &&
      value.region.code === value.intent.region &&
      value.region.unavailableReason === null,
  )
  .readonly();
export type ProvisioningCreationReview = z.infer<typeof reviewSchema>;
const approvalSchema = z
  .strictObject({
    review: reviewSchema,
    acceptOrganizationPlan: z.literal(true),
  })
  .readonly();

/** Exact public review contains neither credentials nor an inferred free-plan promise. */
export function provisioningCreationReview(
  intentInput: unknown,
  organizationInput: unknown,
  regionsInput: unknown,
) {
  const intent = parseProvisioningIntent(intentInput),
    organization =
      provisioningOrganizationReviewSchema.safeParse(organizationInput),
    regions = provisioningRegionReviewSchema.safeParse(regionsInput);
  if (
    !organization.success ||
    !regions.success ||
    organization.data.organizationSlug !== intent.organizationSlug ||
    regions.data.organizationSlug !== intent.organizationSlug
  )
    throw new DomainError("capability_unavailable");
  const region = regions.data.regions.find(
    (value) => value.code === intent.region,
  );
  if (!region || region.unavailableReason !== null)
    throw new DomainError("capability_unavailable");
  return reviewSchema.parse({
    intent,
    organization: organization.data,
    region,
  });
}

export function parseProvisioningCreationApproval(input: unknown) {
  const parsed = approvalSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  if (parsed.data.review.organization.plan === null)
    throw new DomainError("capability_unavailable");
  return parsed.data;
}

/** Refresh immediately before the durable claim; changed cost or selection needs another review. */
export function requireProvisioningCreationApproval(
  input: unknown,
  currentInput: unknown,
): ProvisioningCreationReview {
  const approval = parseProvisioningCreationApproval(input),
    current = reviewSchema.safeParse(currentInput);
  if (!current.success) throw new DomainError("capability_unavailable");
  if (JSON.stringify(approval.review) !== JSON.stringify(current.data))
    throw new DomainError("duplicate_request_mismatch");
  return current.data;
}
