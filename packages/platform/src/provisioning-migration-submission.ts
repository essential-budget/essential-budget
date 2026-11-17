import { z } from "zod";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { DomainError } from "@essential-budget/core/primitives";
import { migrationStatements } from "@essential-budget/core/database-migration-sql";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";
import {
  provisioningMigrationApply,
  provisioningMigrationGuard,
} from "./provisioning-migration-sql.js";

/** Composition supplies a release-owned manifest/source set; feature calls supply no SQL. */
export function createProvisioningMigrationSubmission(
  manifest: unknown,
  sources: Readonly<Record<string, string>>,
  buildIdInput: string,
) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(buildIdInput),
    statements = migrationStatements(manifest, "hosted", sources, (text) =>
      bytesToHex(sha256(new TextEncoder().encode(text))),
    ),
    sql = statements.prepare + provisioningMigrationGuard + statements.apply;
  return Object.freeze({
    request(
      originInput: unknown,
      recordInput: unknown,
      credentialInput: unknown,
    ) {
      const origin = provisioningMigrationOrigin(
          originInput,
          recordInput,
          buildId,
        ),
        record = provisioningOriginTarget(recordInput),
        credential = provisioningManagementCredential(credentialInput);
      return Object.freeze({
        url:
          "https://api.supabase.com/v1/projects/" +
          record.project.reference +
          "/database/query",
        method: "POST" as const,
        headers: Object.freeze({
          Authorization: "Bearer " + credential.managementToken,
          Accept: "application/json",
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        }),
        body: JSON.stringify({
          query: provisioningMigrationApply,
          parameters: [sql, JSON.stringify(origin)],
          read_only: false,
          disable_statement_timeout: false,
        }),
      });
    },
  });
}

const committedSchema = z
  .array(z.strictObject({ committed: z.literal(true) }))
  .length(1);
export function requireProvisioningMigrationCommit(input: unknown): void {
  if (!committedSchema.safeParse(input).success)
    throw new DomainError("capability_unavailable");
}
