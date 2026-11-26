import {
  requireProvisioningOwnerAccess,
  requireProvisioningOwnerConnection,
  type Bootstrap,
  type HostedConnection,
} from "@essential-budget/core";
import { DomainError } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { CapabilityOptions } from "./capability-contracts.js";
import type { HostedAuth } from "./hosted-auth.js";

/**
 * A session-wide bootstrap generation that the session started for one handoff.
 * The session owns its lifetime: the read reports `cancelled` once the selected
 * connection, Auth session or generation has been replaced, signed out or cleaned up.
 */
export interface OwnedBootstrapGeneration {
  /** This generation's own read; rejects with its failure. */
  ensure(options?: CapabilityOptions): Promise<Readonly<Bootstrap>>;
}

function failure(error: unknown): PlatformError {
  if (error instanceof DomainError) return platformError(error.code);
  const parsed = platformErrorSchema.safeParse(error);
  return parsed.success ? parsed.data : platformError("retry_later");
}

/**
 * Ordinary owner sign-in for a public provisioning handoff on one selected project.
 * Completion is reported only from a bootstrap generation started after that sign-in
 * returned. The handoff, a cached snapshot and a repeated Auth event prove nothing.
 */
export function createBrowserProvisioningOwnerAccess(input: {
  connection: Readonly<HostedConnection>;
  auth: Pick<HostedAuth, "signIn">;
  /** Retires the current generation and starts a new one from the current Auth session. */
  renew(): OwnedBootstrapGeneration;
}) {
  const connection = input.connection,
    signIn = input.auth.signIn.bind(input.auth),
    renew = input.renew.bind(input);
  let busy = false;
  return Object.freeze({
    /**
     * Signs the expected owner in to the handoff's own project, then verifies current
     * instance, user and administrator access. A refusal changes neither the completed
     * owner nor the handoff, so the same call can be repeated.
     */
    async signIn(
      handoffInput: unknown,
      password: unknown,
      options: CapabilityOptions = {},
    ) {
      const cancelled = () => options.signal?.aborted === true;
      if (cancelled()) throw platformError("cancelled");
      // One owner operation at a time: a second one would retire the first one's generation.
      if (busy) throw platformError("retry_later");
      busy = true;
      try {
        // Refuse a different selected project before the password is used.
        const { handoff } = requireProvisioningOwnerConnection(
          handoffInput,
          connection,
        );
        await signIn({ email: handoff.email, password });
        if (cancelled()) throw platformError("cancelled");
        // Sign-in has returned, so every read this generation makes is newer than it.
        const bootstrap = await renew().ensure(options);
        if (cancelled()) throw platformError("cancelled");
        const access = requireProvisioningOwnerAccess(
          handoff,
          connection,
          bootstrap,
        );
        return Object.freeze({ ...access, requestId: handoff.requestId });
      } catch (error) {
        throw cancelled() ? platformError("cancelled") : failure(error);
      } finally {
        busy = false;
      }
    },
  });
}
export type BrowserProvisioningOwnerAccess = ReturnType<
  typeof createBrowserProvisioningOwnerAccess
>;
