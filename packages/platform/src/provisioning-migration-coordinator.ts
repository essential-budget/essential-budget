import { DomainError } from "@essential-budget/core/primitives";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import { createProvisioningOriginCoordinator } from "./provisioning-origin-coordinator.js";
import { createProvisioningMigrationReader } from "./provisioning-migration-reader.js";
import {
  createProvisioningMigrationSubmission,
  requireProvisioningMigrationCommit,
} from "./provisioning-migration-submission.js";

/** Reconnect by observing the original origin and application ledger before considering one submission. */
export function createProvisioningMigrationCoordinator(
  build: {
    manifest: unknown;
    sources: Readonly<Record<string, string>>;
    buildId: string;
  },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
) {
  const buildId = build.buildId,
    submission = createProvisioningMigrationSubmission(
      build.manifest,
      build.sources,
      buildId,
    ),
    http = createProvisioningManagementHttp(configuration, effects),
    origins = createProvisioningOriginCoordinator(
      configuration,
      effects,
      lifetime,
    ),
    migrations = createProvisioningMigrationReader(
      build.manifest,
      configuration,
      effects,
    );
  return Object.freeze({
    apply(recordInput: unknown, credential: unknown, caller: AbortSignal) {
      const record = provisioningOriginTarget(recordInput),
        signal = AbortSignal.any([caller, lifetime]);
      return http.perform(credential, signal, async (captured, owned) => {
        const [origin, ledger] = await Promise.all([
          origins.read(record, captured, owned),
          migrations.read(record.project.reference, captured, owned),
        ]);
        owned.throwIfAborted();
        provisioningMigrationOrigin(origin, record, buildId);
        if (ledger.status === "current") return ledger;
        requireProvisioningMigrationCommit(
          await http.send(
            submission.request(origin, record, captured),
            owned,
            201,
          ),
        );
        owned.throwIfAborted();
        const committed = await migrations.read(
          record.project.reference,
          captured,
          owned,
        );
        if (committed.status !== "current")
          throw new DomainError("retry_later");
        return committed;
      });
    },
  });
}
export type ProvisioningMigrationCoordinator = ReturnType<
  typeof createProvisioningMigrationCoordinator
>;
