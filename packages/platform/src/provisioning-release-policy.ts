import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { selectMigrations } from "@essential-budget/core/database-migrations";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import { hostedReleaseRecordEntry } from "@essential-budget/core/hosted-release-ledger";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";
import {
  provisioningReleaseApply,
  provisioningReleaseCommit,
  provisioningReleaseRead,
} from "./provisioning-release-sql.js";

const recordedSchema = z
  .array(z.strictObject({ recorded: z.boolean() }))
  .length(1);
const observationSchema = z
  .array(z.strictObject({ release: z.unknown() }))
  .length(1);

/** A false result means the ledger already holds something other than this exact first row. */
export function requireProvisioningReleaseRecorded(input: unknown): void {
  const parsed = recordedSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  if (!parsed.data[0]!.recorded) throw new DomainError("recovery_required");
}

/** The classification validates the observation's content; this only unwraps the reply. */
export function provisioningReleaseObservation(input: unknown): unknown {
  const parsed = observationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  return parsed.data[0]!.release;
}

function descriptor(
  projectReference: string,
  credentialInput: unknown,
  body: Readonly<Record<string, unknown>>,
) {
  const credential = provisioningManagementCredential(credentialInput);
  return Object.freeze({
    url:
      "https://api.supabase.com/v1/projects/" +
      projectReference +
      "/database/query",
    method: "POST" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    }),
    body: JSON.stringify({ ...body, disable_statement_timeout: false }),
  });
}

/** Build-owned SQL, this build's exact ledger and release entry; callers supply neither. */
export function createProvisioningReleasePolicy(build: {
  buildId: string;
  migrations: unknown;
  fingerprint: string;
}) {
  const entry = hostedReleaseRecordEntry(build),
    ledger = selectMigrations(build.migrations, "hosted").map((value, index) =>
      Object.freeze({
        id: value.id,
        ordinal: index + 1,
        scope: value.scope,
        checksum: value.sha256,
      }),
    ),
    release = Object.freeze({
      buildId: entry.buildId,
      migrationCount: entry.migrationCount,
      functionFingerprint: entry.functionFingerprint,
    });
  return Object.freeze({
    entry,
    recordRequest(
      originInput: unknown,
      recordInput: unknown,
      credential: unknown,
    ) {
      const record = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(
          originInput,
          record,
          entry.buildId,
        );
      return descriptor(record.project.reference, credential, {
        query: provisioningReleaseApply,
        parameters: [
          provisioningReleaseCommit,
          JSON.stringify({ origin, ledger, release }),
        ],
        read_only: false,
      });
    },
    readRequest(projectReference: unknown, credential: unknown) {
      const reference =
        hostedConnectionSchema.shape.projectReference.safeParse(
          projectReference,
        );
      if (!reference.success) throw new DomainError("invalid_input");
      return descriptor(reference.data, credential, {
        query: provisioningReleaseRead,
        read_only: true,
      });
    },
  });
}
