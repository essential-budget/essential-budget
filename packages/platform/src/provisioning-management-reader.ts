import { DomainError } from "@essential-budget/core/primitives";
import {
  advanceProvisioningProjectDiscovery,
  type ProvisioningProjectDiscovery,
} from "@essential-budget/core/hosted-provisioning-discovery";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  provisioningManagementRead,
  type ProvisioningManagementRead,
} from "./provisioning-management-policy.js";
import {
  provisioningOrganizations,
  provisioningOrganizationPlan,
  provisioningRegions,
  provisioningProjectResult,
  provisioningHealth,
} from "./provisioning-management-results.js";

/** Shared read effects. Availability in a runtime still requires an approved Management path. */
export function createProvisioningManagementReader(
  configurationInput: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
) {
  const { perform, send: exchange } = createProvisioningManagementHttp(
    configurationInput,
    effects,
  );
  function send(
    request: ProvisioningManagementRead,
    credential: unknown,
    signal: AbortSignal,
  ) {
    return exchange(provisioningManagementRead(request, credential), signal);
  }

  return {
    organizations(credential: unknown, signal: AbortSignal) {
      return perform(credential, signal, async (captured, owned) =>
        provisioningOrganizations(
          await send({ operation: "organizations" }, captured, owned),
        ),
      );
    },
    organization(
      organizationSlug: string,
      credential: unknown,
      signal: AbortSignal,
    ) {
      return perform(credential, signal, async (captured, owned) =>
        provisioningOrganizationPlan(
          organizationSlug,
          await send(
            { operation: "organization", organizationSlug },
            captured,
            owned,
          ),
        ),
      );
    },
    regions(
      organizationSlug: string,
      credential: unknown,
      signal: AbortSignal,
    ) {
      return perform(credential, signal, async (captured, owned) =>
        provisioningRegions(
          organizationSlug,
          await send(
            { operation: "regions", organizationSlug },
            captured,
            owned,
          ),
        ),
      );
    },
    project(
      projectReference: string,
      credential: unknown,
      signal: AbortSignal,
    ) {
      return perform(credential, signal, async (captured, owned) =>
        provisioningProjectResult(
          projectReference,
          await send(
            { operation: "project", projectReference },
            captured,
            owned,
          ),
        ),
      );
    },
    health(projectReference: string, credential: unknown, signal: AbortSignal) {
      return perform(credential, signal, async (captured, owned) =>
        provisioningHealth(
          await send(
            { operation: "health", projectReference },
            captured,
            owned,
          ),
        ),
      );
    },
    projects(
      organizationSlug: string,
      credential: unknown,
      signal: AbortSignal,
    ) {
      return perform(credential, signal, async (captured, owned) => {
        let discovery: ProvisioningProjectDiscovery | null = null;
        do {
          const request = {
            organizationSlug,
            offset: discovery?.nextOffset ?? 0,
            limit: 100,
          };
          const response = await send(
            { operation: "projects", ...request },
            captured,
            owned,
          );
          try {
            discovery = advanceProvisioningProjectDiscovery(
              discovery,
              request,
              response,
            );
          } catch {
            throw new DomainError("capability_unavailable");
          }
        } while (discovery.nextOffset !== null);
        return discovery;
      });
    },
  };
}
export type ProvisioningManagementReader = ReturnType<
  typeof createProvisioningManagementReader
>;
