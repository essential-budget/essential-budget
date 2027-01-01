import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { reconcileMigrationLedger } from "@essential-budget/core/database-migrations";
import { applicationDataTables } from "@essential-budget/core/database-migration-sql";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";

const requestSchema = z.strictObject({
  projectReference: hostedConnectionSchema.shape.projectReference,
  operation: z.enum(["catalog", "ledger", "probe"]),
});
const catalogQuery = `SELECT pg_catalog.current_setting('server_version_num')::integer / 10000 AS postgres_major,
pg_catalog.to_regclass('eb_private.installation') IS NOT NULL AS installation_exists,
pg_catalog.to_regclass('eb_private.schema_migrations') IS NOT NULL AS ledger_exists`;
// The catalog columns, plus the bridge the submission calls and whether any table the migration
// guard checks holds a row. query_to_xml runs each fixed existence check inside this one read-only
// statement; identifiers come from the catalog through format's %I quoting. Read-only queries run
// as the service's read-only role, not the role that submits, so rows_hidden reports whether row
// security could hide a guarded table's rows from this role: enabled, not bypassed by the role,
// and either forced or the table is owned by another role.
const probeQuery = `${catalogQuery},
pg_catalog.to_regprocedure('eb_setup.apply_migrations(text,jsonb)') IS NOT NULL AS bridge_exists,
COALESCE((SELECT pg_catalog.bool_or((pg_catalog.xpath('/row/present/text()', pg_catalog.query_to_xml(pg_catalog.format('SELECT EXISTS (SELECT 1 FROM %I.%I) AS present', t.nspname, t.relname), false, true, '')))[1]::text::boolean) FROM (${applicationDataTables}) t), false) AS application_data,
COALESCE((SELECT pg_catalog.bool_or(k.relrowsecurity AND (k.relforcerowsecurity OR NOT pg_catalog.pg_has_role(k.relowner, 'USAGE'))) FROM (${applicationDataTables}) t JOIN pg_catalog.pg_class k ON k.oid = pg_catalog.to_regclass(pg_catalog.format('%I.%I', t.nspname, t.relname))), false)
AND NOT (SELECT r.rolsuper OR r.rolbypassrls FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER) AS rows_hidden`;
const ledgerQuery = `SELECT pg_catalog.jsonb_build_object(
'postgresMajor', pg_catalog.current_setting('server_version_num')::integer / 10000,
'installation', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('singleton', i.singleton, 'mode', i.mode)), '[]'::jsonb) FROM eb_private.installation i),
'migrations', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'ordinal', m.ordinal, 'scope', m.scope, 'checksum', m.checksum) ORDER BY m.ordinal), '[]'::jsonb) FROM eb_private.schema_migrations m)
) AS ledger`;

const queries = {
  catalog: catalogQuery,
  ledger: ledgerQuery,
  probe: probeQuery,
} as const;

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
      query: queries[request.data.operation],
      read_only: true,
      disable_statement_timeout: false,
    }),
  });
}

const catalogFields = {
  postgres_major: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  installation_exists: z.boolean(),
  ledger_exists: z.boolean(),
};
const catalogSchema = z.array(z.strictObject(catalogFields)).length(1);
const probeSchema = z
  .array(
    z.strictObject({
      ...catalogFields,
      bridge_exists: z.boolean(),
      application_data: z.boolean(),
      rows_hidden: z.boolean(),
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

/** The probe reports what it saw; deciding what that means belongs to the remediation. */
export function provisioningMigrationProbe(input: unknown) {
  const parsed = probeSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const row = parsed.data[0]!;
  return Object.freeze({
    postgresMajor: row.postgres_major,
    installationExists: row.installation_exists,
    ledgerExists: row.ledger_exists,
    bridgeExists: row.bridge_exists,
    applicationData: row.application_data,
    rowsHidden: row.rows_hidden,
  });
}

// Unlike the reconciliation, a diagnosis must be able to observe a local or missing installation row.
const observedLedgerSchema = z
  .array(
    z.strictObject({
      ledger: z.strictObject({
        postgresMajor: z.number(),
        installation: z.array(
          z.strictObject({
            singleton: z.literal(true),
            mode: z.enum(["local", "hosted"]),
          }),
        ),
        migrations: z.unknown(),
      }),
    }),
  )
  .length(1);

export function provisioningMigrationObservedLedger(input: unknown) {
  const parsed = observedLedgerSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const ledger = parsed.data[0]!.ledger;
  return Object.freeze({
    installation: Object.freeze(ledger.installation.map((row) => row.mode)),
    migrations: ledger.migrations,
  });
}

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
