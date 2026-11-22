import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { reconcileMigrationLedger } from "@essential-budget/core/database-migrations";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";

const requestSchema = z.strictObject({
  projectReference: hostedConnectionSchema.shape.projectReference,
  operation: z.enum(["catalog", "ledger"]),
});
const catalogQuery = `SELECT pg_catalog.current_setting('server_version_num')::integer / 10000 AS postgres_major,
pg_catalog.to_regclass('eb_private.installation') IS NOT NULL AS installation_exists,
pg_catalog.to_regclass('eb_private.schema_migrations') IS NOT NULL AS ledger_exists`;
const ledgerQuery = `SELECT pg_catalog.jsonb_build_object(
'postgresMajor', pg_catalog.current_setting('server_version_num')::integer / 10000,
'installation', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('singleton', i.singleton, 'mode', i.mode)), '[]'::jsonb) FROM eb_private.installation i),
'migrations', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'ordinal', m.ordinal, 'scope', m.scope, 'checksum', m.checksum) ORDER BY m.ordinal), '[]'::jsonb) FROM eb_private.schema_migrations m)
) AS ledger`;

/** Only these fixed read-only statements are exposed, never caller-supplied SQL. */
export function provisioningMigrationRead(
  input: unknown,
  credentialInput: unknown,
) {
  const request = requestSchema.safeParse(input),
    credential = provisioningManagementCredential(credentialInput);
  if (!request.success) throw new DomainError("invalid_input");
  return Object.freeze({
    url:
      "https://api.supabase.com/v1/projects/" +
      request.data.projectReference +
      "/database/query",
    method: "POST" as const,
    headers: Object.freeze({
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    }),
    body: JSON.stringify({
      query: request.data.operation === "catalog" ? catalogQuery : ledgerQuery,
      read_only: true,
      disable_statement_timeout: false,
    }),
  });
}

const catalogSchema = z
  .array(
    z.strictObject({
      postgres_major: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      installation_exists: z.boolean(),
      ledger_exists: z.boolean(),
    }),
  )
  .length(1);

export function provisioningMigrationCatalog(
  input: unknown,
  expectedMajor: number,
) {
  const parsed = catalogSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const row = parsed.data[0]!;
  if (
    row.postgres_major !== expectedMajor ||
    row.installation_exists !== row.ledger_exists
  )
    throw new DomainError("capability_unavailable");
  return Object.freeze({ initialized: row.installation_exists });
}

const responseSchema = z
  .array(
    z.strictObject({
      ledger: z.strictObject({
        postgresMajor: z.number(),
        installation: z
          .array(
            z.strictObject({
              singleton: z.literal(true),
              mode: z.literal("hosted"),
            }),
          )
          .length(1),
        migrations: z.unknown(),
      }),
    }),
  )
  .length(1);

export function provisioningMigrationResult(manifest: unknown, input: unknown) {
  const parsed = responseSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const ledger = parsed.data[0]!.ledger;
  return reconcileMigrationLedger(manifest, "hosted", {
    postgresMajor: ledger.postgresMajor,
    mode: ledger.installation[0]!.mode,
    migrations: ledger.migrations,
  });
}
