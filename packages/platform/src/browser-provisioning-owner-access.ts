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
 * Owner access for a public provisioning handoff on one selected project.
 * Completion is reported only from a bootstrap generation started for this call.
 * The handoff, a cached snapshot and a repeated Auth event prove nothing.
 */
export function createBrowserProvisioningOwnerAccess(input: {
  connection: Readonly<HostedConnection>;
  auth: Pick<HostedAuth, "signIn">;
  /**
   * Retires the current generation and starts a new one from the current Auth session.
   * Throws without retiring anything when it cannot: `cancelled` for a replaced selection,
   * `unauthenticated` with no Auth session, `retry_later` while Auth is restoring, and the
   * Auth client's own error when it failed.
   */
  renew(): OwnedBootstrapGeneration;
}) {
  const connection = input.connection,
    signIn = input.auth.signIn.bind(input.auth),
    renew = input.renew.bind(input);
  let busy = false;
  /** One guarded operation: an optional sign-in, then a generation started after it. */
  async function verified(
    handoffInput: unknown,
    options: CapabilityOptions,
    authenticate?: (email: string) => Promise<unknown>,
  ) {
    const cancelled = () => options.signal?.aborted === true;
    if (cancelled()) throw platformError("cancelled");
    // One owner operation at a time: a second one would retire the first one's generation.
    if (busy) throw platformError("retry_later");
    busy = true;
    try {
      // Refuse a different selected project before a password or a read is used.
      const { handoff } = requireProvisioningOwnerConnection(
        handoffInput,
        connection,
      );
      if (authenticate) {
        await authenticate(handoff.email);
        if (cancelled()) throw platformError("cancelled");
      }
      // Started inside this call, so every read this generation makes is newer than it.
      const bootstrap = await renew()
        .ensure(options)
        .catch((error: unknown) => {
          // A read the server refused says nothing about membership. Only a completed
          // read can deny access, so `denied` always means access is absent now.
          throw failure(error).code === "denied"
            ? platformError("capability_unavailable")
            : error;
        });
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
  }
  return Object.freeze({
    /**
     * Signs the expected owner in to the handoff's own project, then verifies current
     * instance, user and administrator access. A refusal changes neither the completed
     * owner nor the handoff, so the same call can be repeated.
     */
    signIn(
      handoffInput: unknown,
      password: unknown,
      options: CapabilityOptions = {},
    ) {
      return verified(handoffInput, options, (email) =>
        signIn({ email, password }),
      );
    },
    /**
     * Repeats the verification from the Auth session already present, for a reload or a
     * return to setup. It uses no password and no stored outcome, and it does not depend
     * on the handoff's email: the server-reported user must be the expected owner.
     */
    verify(handoffInput: unknown, options: CapabilityOptions = {}) {
      return verified(handoffInput, options);
    },
  });
}
export type BrowserProvisioningOwnerAccess = ReturnType<
  typeof createBrowserProvisioningOwnerAccess
>;
