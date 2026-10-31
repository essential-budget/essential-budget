import {
  DomainError,
  domainErrorCodeSchema,
} from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";

export function mutationResourceKey(
  entityType: string,
  entityKey: string,
): string {
  if (
    !/^[a-z][a-z0-9-]{0,63}$/.test(entityType) ||
    !entityKey ||
    entityKey.length > 2048 ||
    Array.from(entityKey).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )
    throw platformError("invalid_input");
  return `${entityType}:${entityKey}`;
}
export function nextMutationPending(current: number): number {
  if (!Number.isSafeInteger(current) || current < 0)
    throw platformError("invalid_input");
  if (current >= 128) throw platformError("retry_later");
  return current + 1;
}
export function mutationFailure(
  input: unknown,
  started: boolean,
  cancelled: boolean,
): PlatformError {
  const parsed = platformErrorSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const domain = domainErrorCodeSchema.safeParse(
    input instanceof DomainError ? input.code : undefined,
  );
  if (domain.success) return platformError(domain.data);
  return platformError(
    started
      ? "transport_outcome_unknown"
      : cancelled
        ? "cancelled"
        : "invalid_input",
  );
}
