import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedUserToken } from "../hosted-user.js";
export {
  hostedServiceEnvironment as imageServiceEnvironment,
  requireServiceKey as requireImageServiceKey,
  requireServiceJson as requireImageJson,
} from "./hosted-service-policy.js";

export function imageUserAuthorization(value: string | null): string {
  if (value === null || !value.startsWith("Bearer "))
    throw new DomainError("unauthenticated");
  return hostedUserToken(value.slice(7));
}
export function emptyImageCleanupRequest(value: unknown): void {
  if (!z.strictObject({}).safeParse(value).success)
    throw new DomainError("invalid_input");
}
