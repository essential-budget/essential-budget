import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  provisioningUpgradeLeaseAcquireRequest,
  provisioningUpgradeLeaseAcquired,
  provisioningUpgradeLeaseObserved,
  provisioningUpgradeLeaseReadRequest,
  provisioningUpgradeLeaseReleaseRequest,
  provisioningUpgradeLeaseReleased,
  provisioningUpgradeLeaseRenewRequest,
  provisioningUpgradeLeaseRenewed,
} from "./provisioning-upgrade-lease-policy.js";

/**
 * The group's upgrade lease, one guarded request per operation. Each write runs under the
 * migration lock and the database clock; a lost reply is resolved by sending the same holder or
 * term again. The lease fences only database steps that call its fence; Management API steps never
 * see it.
 */
export function createProvisioningUpgradeLease(
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
) {
  const http = createProvisioningManagementHttp(configuration, effects);
  function exchange<T>(
    request: Parameters<typeof http.send>[0],
    credential: unknown,
    signal: AbortSignal,
    parse: (reply: unknown) => T,
  ) {
    return http.perform(credential, signal, async (_captured, owned) =>
      parse(await http.send(request, owned, 201)),
    );
  }
  return Object.freeze({
    acquire(
      projectReference: unknown,
      holder: unknown,
      credential: unknown,
      signal: AbortSignal,
    ) {
      const request = provisioningUpgradeLeaseAcquireRequest(
        projectReference,
        holder,
        credential,
      );
      return exchange(request, credential, signal, (reply) =>
        provisioningUpgradeLeaseAcquired(reply, holder),
      );
    },
    renew(
      projectReference: unknown,
      lease: unknown,
      credential: unknown,
      signal: AbortSignal,
    ) {
      const request = provisioningUpgradeLeaseRenewRequest(
        projectReference,
        lease,
        credential,
      );
      return exchange(request, credential, signal, (reply) =>
        provisioningUpgradeLeaseRenewed(reply, lease),
      );
    },
    release(
      projectReference: unknown,
      lease: unknown,
      credential: unknown,
      signal: AbortSignal,
    ) {
      const request = provisioningUpgradeLeaseReleaseRequest(
        projectReference,
        lease,
        credential,
      );
      return exchange(request, credential, signal, (reply) =>
        provisioningUpgradeLeaseReleased(reply, lease),
      );
    },
    read(projectReference: unknown, credential: unknown, signal: AbortSignal) {
      const request = provisioningUpgradeLeaseReadRequest(
        projectReference,
        credential,
      );
      return exchange(request, credential, signal, (reply) =>
        provisioningUpgradeLeaseObserved(reply),
      );
    },
  });
}
