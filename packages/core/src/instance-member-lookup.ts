import { z } from "zod";
import { DomainError, uuidSchema, versionSchema } from "./primitives.js";

const canonicalEmail = z
  .email()
  .max(254)
  .refine((email) => email === email.trim().toLowerCase());

/** Exact email selection does not grant authority to reset the selected account. */
export const instanceMemberLookupRequestSchema = z
  .strictObject({
    email: z.string().trim().toLowerCase().pipe(canonicalEmail),
  })
  .readonly();
export type InstanceMemberLookupRequest = z.infer<
  typeof instanceMemberLookupRequestSchema
>;

export const instanceMemberLookupTargetSchema = z
  .strictObject({
    userId: uuidSchema,
    userVersion: versionSchema,
    membershipVersion: versionSchema,
    email: canonicalEmail,
    role: z.enum(["member", "administrator"]),
    active: z.boolean(),
  })
  .readonly();
export type InstanceMemberLookupTarget = z.infer<
  typeof instanceMemberLookupTargetSchema
>;

const correlation = {
  actorId: uuidSchema,
  instanceId: uuidSchema,
  email: canonicalEmail,
};

/** Missing and ambiguous results expose no guessed identity or nonmember account. */
export const instanceMemberLookupResultSchema = z
  .discriminatedUnion("status", [
    z.strictObject({ ...correlation, status: z.literal("not-found") }),
    z.strictObject({ ...correlation, status: z.literal("ambiguous") }),
    z.strictObject({
      ...correlation,
      status: z.literal("found"),
      target: instanceMemberLookupTargetSchema,
    }),
  ])
  .refine(
    (value) => value.status !== "found" || value.target.email === value.email,
  )
  .readonly();
export type InstanceMemberLookupResult = z.infer<
  typeof instanceMemberLookupResultSchema
>;

export function parseInstanceMemberLookupRequest(input: unknown) {
  const parsed = instanceMemberLookupRequestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

export function parseInstanceMemberLookupResult(input: unknown) {
  const parsed = instanceMemberLookupResultSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}

/** Bind an authorized read to the current account, instance and requested address. */
export function matchesInstanceMemberLookupResult(
  requestInput: unknown,
  resultInput: unknown,
  actorInput: unknown,
  instanceInput: unknown,
): boolean {
  const request = instanceMemberLookupRequestSchema.safeParse(requestInput),
    result = instanceMemberLookupResultSchema.safeParse(resultInput),
    actor = uuidSchema.safeParse(actorInput),
    instance = uuidSchema.safeParse(instanceInput);
  return (
    request.success &&
    result.success &&
    actor.success &&
    instance.success &&
    result.data.actorId === actor.data &&
    result.data.instanceId === instance.data &&
    result.data.email === request.data.email
  );
}
