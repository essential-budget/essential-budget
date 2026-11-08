import { z } from "zod";
import { hostedFileOrigin } from "./file-access.js";
import {
  countSchema,
  DomainError,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

/** A selected transport before bootstrap establishes application identity. */
export const connectionContextSchema = z.strictObject({
  connectionId: uuidSchema,
  generation: versionSchema,
  mode: z.enum(["local", "hosted"]),
});
export type ConnectionContext = z.infer<typeof connectionContextSchema>;
export const connectionSelectionSchema = connectionContextSchema.omit({
  generation: true,
});

/** Isolation metadata, never authority to select the database's acting user. */
export const sessionContextSchema = connectionContextSchema.extend({
  instanceId: uuidSchema,
  userId: uuidSchema,
});
export type SessionContext = z.infer<typeof sessionContextSchema>;

export function nextConnectionGeneration(current: number): number {
  if (!countSchema.safeParse(current).success)
    throw new DomainError("invalid_input");
  if (current === Number.MAX_SAFE_INTEGER)
    throw new DomainError("capability_unavailable");
  return current + 1;
}

export function sameConnection(
  expected: ConnectionContext,
  current: ConnectionContext,
): boolean {
  return (
    expected.connectionId === current.connectionId &&
    expected.generation === current.generation &&
    expected.mode === current.mode
  );
}

export function sameSession(
  expected: SessionContext,
  current: SessionContext,
): boolean {
  return (
    sameConnection(expected, current) &&
    expected.instanceId === current.instanceId &&
    expected.userId === current.userId
  );
}

/** Cloned database identifiers cannot share browser preference storage across projects. */
export function hostedPreferenceScope(
  reference: string,
  input: SessionContext,
) {
  const context = sessionContextSchema.parse(input);
  if (context.mode !== "hosted")
    throw new DomainError("capability_unavailable");
  return {
    instance: `${hostedFileOrigin(reference)}:${context.instanceId}`,
    user: context.userId,
  };
}
