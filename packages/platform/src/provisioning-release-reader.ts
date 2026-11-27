import { migrationManifestSchema } from "@essential-budget/core/database-migrations";
import { classifyHostedRelease } from "@essential-budget/core/hosted-release-ledger";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  provisioningMigrationCatalog,
  provisioningMigrationRead,
} from "./provisioning-migration-policy.js";
import {
  createProvisioningReleasePolicy,
  provisioningReleaseObservation,
} from "./provisioning-release-policy.js";

/**
 * Read-only observation of the release a group runs, classified against this build. It authorizes
 * nothing: an upgrade must recheck what it relies on under the migration lock. The catalog read
 * refuses another PostgreSQL major as unavailable before classification, so `database-major` is
 * returned only to callers that classify an observation directly.
 */
export function createProvisioningReleaseReader(
  build: { buildId: string; migrations: unknown; fingerprint: string },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
) {
  const policy = createProvisioningReleasePolicy(build),
    manifest = migrationManifestSchema.parse(build.migrations),
    http = createProvisioningManagementHttp(configuration, effects);
  return Object.freeze({
    read(projectReference: string, credential: unknown, signal: AbortSignal) {
      const request = policy.readRequest(projectReference, credential);
      return http.perform(credential, signal, async (captured, owned) => {
        const catalog = provisioningMigrationCatalog(
          await http.send(
            provisioningMigrationRead(
              { projectReference, operation: "catalog" },
              captured,
            ),
            owned,
            201,
          ),
          manifest.postgresMajor,
        );
        owned.throwIfAborted();
        if (!catalog.initialized)
          return Object.freeze({
            status: "uninitialized" as const,
            reason: null,
            active: null,
          });
        return classifyHostedRelease(
          build,
          provisioningReleaseObservation(await http.send(request, owned, 201)),
        );
      });
    },
  });
}
