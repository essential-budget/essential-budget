import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { hostedServiceSecretKeySchema } from "@essential-budget/core/hosted-provisioning-keys";
import { selectMigrations } from "@essential-budget/core/database-migrations";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import { provisioningManagementCredential } from "../provisioning-management-policy.js";
import {
  provisioningVaultPreflight,
  provisioningVaultApply,
  provisioningVaultCommit,
} from "./provisioning-vault-sql.js";

const keysSchema = z.strictObject({
  publishableKey: hostedConnectionSchema.shape.publishableKey,
  secretKey: hostedServiceSecretKeySchema,
});
const preflightSchema = z
  .array(z.strictObject({ logging_safe: z.literal(true) }))
  .length(1);
const commitSchema = z
  .array(z.strictObject({ configured: z.boolean() }))
  .length(1);
export function requireProvisioningVaultPreflight(input: unknown): void {
  if (!preflightSchema.safeParse(input).success)
    throw new DomainError("capability_unavailable");
}
export function requireProvisioningVaultCommit(input: unknown): void {
  const parsed = commitSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  if (!parsed.data[0]!.configured) throw new DomainError("recovery_required");
}
/** Build-owned SQL and exact ledger; privileged key material appears only in bound values. */
export function createProvisioningVaultPolicy(build: {
  buildId: string;
  migrations: unknown;
}) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    ledger = selectMigrations(build.migrations, "hosted").map((entry, index) =>
      Object.freeze({
        id: entry.id,
        ordinal: index + 1,
        scope: entry.scope,
        checksum: entry.sha256,
      }),
    );
  function request(
    originInput: unknown,
    recordInput: unknown,
    credentialInput: unknown,
    keysInput?: unknown,
  ) {
    const record = provisioningOriginTarget(recordInput),
      origin = provisioningMigrationOrigin(originInput, record, buildId),
      credential = provisioningManagementCredential(credentialInput);
    const keys =
      keysInput === undefined ? undefined : keysSchema.safeParse(keysInput);
    if (keys !== undefined && !keys.success)
      throw new DomainError("invalid_input");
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
        query:
          keys === undefined
            ? provisioningVaultPreflight
            : provisioningVaultApply,
        parameters:
          keys === undefined
            ? []
            : [
                provisioningVaultCommit,
                JSON.stringify({ origin, ledger, keys: keys.data }),
              ],
        read_only: keys === undefined,
        disable_statement_timeout: false,
      }),
    });
  }
  return Object.freeze({
    preflightRequest(origin: unknown, record: unknown, credential: unknown) {
      return request(origin, record, credential);
    },
    configureRequest(
      origin: unknown,
      record: unknown,
      keys: unknown,
      credential: unknown,
    ) {
      if (keys === undefined) throw new DomainError("invalid_input");
      return request(origin, record, credential, keys);
    },
  });
}
