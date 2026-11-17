import {
  migrationManifestSchema,
  selectMigrations,
} from "@essential-budget/core/database-migrations";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  provisioningMigrationRead,
  provisioningMigrationCatalog,
  provisioningMigrationResult,
} from "./provisioning-migration-policy.js";

/** Read-only application-ledger observation; neither absence nor a prefix authorizes migration. */
export function createProvisioningMigrationReader(
  manifestInput: unknown,
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
) {
  const manifest = migrationManifestSchema.parse(manifestInput),
    http = createProvisioningManagementHttp(configuration, effects);
  selectMigrations(manifest, "hosted");
  return Object.freeze({
    read(projectReference: string, credential: unknown, signal: AbortSignal) {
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
          return Object.freeze({ status: "uninitialized" as const });
        return provisioningMigrationResult(
          manifest,
          await http.send(
            provisioningMigrationRead(
              { projectReference, operation: "ledger" },
              captured,
            ),
            owned,
            201,
          ),
        );
      });
    },
  });
}
export type ProvisioningMigrationReader = ReturnType<
  typeof createProvisioningMigrationReader
>;
