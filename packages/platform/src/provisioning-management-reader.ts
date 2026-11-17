import { DomainError } from "@essential-budget/core/primitives";
import {
  advanceProvisioningProjectDiscovery,
  type ProvisioningProjectDiscovery,
} from "@essential-budget/core/hosted-provisioning-discovery";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";
import {
  provisioningManagementConfiguration,
  provisioningManagementCredential,
  provisioningManagementRead,
  requireProvisioningManagementResponse,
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
  const configuration = provisioningManagementConfiguration(configurationInput),
    fetch = effects.fetch.bind(effects);

  async function send(
    request: ProvisioningManagementRead,
    credential: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    const descriptor = provisioningManagementRead(request, credential);
    let received: Response | undefined;
    try {
      if (signal.aborted) throw new DomainError("cancelled");
      const response = await interruptible(
        fetch(descriptor.url, {
          method: descriptor.method,
          headers: descriptor.headers,
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal,
        }).then((response) => {
          if (signal.aborted) void response.body?.cancel().catch(() => {});
          return response;
        }),
        signal,
      );
      received = response;
      if (
        response.redirected ||
        response.url !== descriptor.url ||
        (response.status >= 300 && response.status < 400)
      )
        throw new DomainError("capability_unavailable");
      requireProvisioningManagementResponse(
        response.status,
        response.headers.get("content-type"),
      );
      const bytes = await boundedBody(response, 2 * 1024 * 1024, signal);
      try {
        return JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        ) as unknown;
      } finally {
        bytes.fill(0);
      }
    } finally {
      if (received?.body && !received.body.locked)
        void received.body.cancel().catch(() => {});
    }
  }

  async function perform<T>(
    credentialInput: unknown,
    caller: AbortSignal,
    work: (
      credential: ReturnType<typeof provisioningManagementCredential>,
      signal: AbortSignal,
    ) => Promise<T>,
  ): Promise<T> {
    const credential = provisioningManagementCredential(credentialInput),
      cleanup = new AbortController(),
      timeout = AbortSignal.timeout(configuration.timeoutMs),
      signal = AbortSignal.any([caller, cleanup.signal, timeout]);
    try {
      const result = await work(credential, signal);
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    } catch (error) {
      if (caller.aborted) throw new DomainError("cancelled");
      if (timeout.aborted) throw new DomainError("retry_later");
      if (
        error instanceof DomainError &&
        [
          "invalid_input",
          "denied",
          "not_found",
          "retry_later",
          "capability_unavailable",
        ].includes(error.code)
      )
        throw new DomainError(error.code);
      throw new DomainError("retry_later");
    } finally {
      cleanup.abort();
    }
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
