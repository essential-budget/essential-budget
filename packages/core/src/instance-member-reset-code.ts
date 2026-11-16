import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import { instanceMemberResetTokenSchema } from "./instance-member-reset.js";

const materialSchema = z
  .strictObject({
    projectReference: hostedConnectionSchema.shape.projectReference,
    resetId: uuidSchema,
    token: instanceMemberResetTokenSchema,
  })
  .readonly();

/** Deliberately transferred plaintext capability; never a URL, journal record or login password. */
export function instanceMemberResetCode(input: unknown): string {
  const parsed = materialSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const { projectReference, resetId, token } = parsed.data;
  return `eb-reset-v1:${projectReference}:${resetId}:${token}`;
}

/** Project matching happens before any capability can be sent to the selected service. */
export function parseInstanceMemberResetCode(
  input: unknown,
  expectedProject: unknown,
) {
  const project =
    hostedConnectionSchema.shape.projectReference.safeParse(expectedProject);
  if (!project.success || typeof input !== "string" || input.length > 256)
    throw new DomainError("invalid_input");
  const [prefix, projectReference, resetId, token, ...extra] = input
    .trim()
    .split(":");
  if (
    prefix !== "eb-reset-v1" ||
    extra.length !== 0 ||
    projectReference !== project.data
  )
    throw new DomainError("invalid_input");
  const parsed = materialSchema.safeParse({ projectReference, resetId, token });
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
