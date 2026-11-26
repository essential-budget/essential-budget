import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { parseProvisioningOrigin } from "../../packages/core/src/hosted-provisioning-origin.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import { createProvisioningMigrationCoordinator } from "../../packages/platform/src/provisioning-migration-coordinator.js";
import {
  migrationBuild,
  record,
  intent,
  project,
  credential,
  currentProject,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { migrationTransaction } from "../policy/migrations.js";

// Each case plants one state in real PostgreSQL 17, shows the coordinator refuse it, either in its
// real preflight reads (no write) or in its submitted transaction's guards (one write), then shows
// the read-only diagnosis names the matching cause.
let database: DisposableDatabase;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const requestSchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const bindingSchema = z.tuple([z.string(), z.string()]);
let writes = 0;
// The service runs read-only queries as a separate read-only role; null runs them as the owner.
let readRole: string | null = null;

// Read-only requests run inside a READ ONLY transaction, as the service is asked to run them.
async function read(query: string) {
  return JSON.parse(
    await database.sql(`\\set QUIET on
BEGIN TRANSACTION READ ONLY;
${readRole === null ? "" : `SET LOCAL ROLE ${readRole};`}
SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${query}) row;
COMMIT;`),
  ) as unknown;
}
async function execute(input: unknown) {
  const body = requestSchema.parse(input);
  if (body.read_only) return read(body.query);
  writes++;
  const parameters = bindingSchema.parse(body.parameters);
  return JSON.parse(
    await database.sql(`\\set QUIET on
PREPARE migration_apply(text,jsonb) AS
SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${body.query}) row;
EXECUTE migration_apply(${quote(parameters[0])},${quote(parameters[1])});`),
  ) as unknown;
}
// A refused statement becomes a refused HTTP reply whose body the code never reads. The service's
// actual status and body for a refused query are not measured; 400 is the stand-in.
const effects = {
  async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
    let data: unknown,
      status = init.method === "GET" ? 200 : 201;
    if (init.method === "GET") data = currentProject;
    else
      try {
        data = await execute(JSON.parse(String(init.body)));
      } catch {
        data = { message: "synthetic refusal" };
        status = 400;
      }
    const response = Response.json(data, { status });
    Object.defineProperty(response, "url", { value: url });
    return response;
  },
};
const signal = () => new AbortController().signal;
function coordinator(build = migrationBuild()) {
  return createProvisioningMigrationCoordinator(build, {}, effects, signal());
}
async function ledger() {
  return database.sql(
    "SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY ordinal), '[]') FROM eb_private.schema_migrations m",
  );
}
async function refusedThenDiagnosed(
  build: ReturnType<typeof migrationBuild>,
  snapshot: () => Promise<string>,
  refusedBy: "preflight" | "guard",
) {
  const before = await snapshot(),
    earlier = writes;
  await expect(
    coordinator(build).apply(record, credential, signal()),
  ).rejects.toThrow(/^capability_unavailable$/);
  expect(writes - earlier).toBe(refusedBy === "guard" ? 1 : 0);
  expect(await snapshot()).toBe(before);
  const submitted = writes;
  const result = await coordinator(build).diagnose(
    record,
    credential,
    signal(),
  );
  expect(writes).toBe(submitted);
  expect(await snapshot()).toBe(before);
  return result;
}
const tables = () =>
  database.sql(
    "SELECT jsonb_agg(n.nspname || '.' || c.relname ORDER BY 1) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','eb_private','other') AND c.relkind='r'",
  );

beforeEach(async () => {
  writes = 0;
  readRole = null;
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql("ALTER ROLE service_role BYPASSRLS");
  await database.sql(provisioningOriginInitializer);
  const original = parseProvisioningOrigin(await read(provisioningOriginRead));
  await database.sql(`PREPARE claim(uuid,jsonb,jsonb) AS ${provisioningOriginClaim};
EXECUTE claim(${quote(original.originId)},${quote(JSON.stringify(intent))},${quote(JSON.stringify(project))});`);
});
afterEach(async () => {
  if (database) await database.dispose();
});

it("diagnoses a fresh project as pending through read-only requests, then a set-up group as current even with data", async () => {
  const before = await tables();
  expect(await coordinator().diagnose(record, credential, signal())).toEqual({
    reason: "pending",
    step: "retry",
  });
  expect(writes).toBe(0);
  expect(await tables()).toBe(before);
  expect(await coordinator().apply(record, credential, signal())).toMatchObject(
    { status: "current", appliedCount: 2 },
  );
  await database.sql("INSERT INTO public.migration_probe(id) VALUES(7)");
  expect(await coordinator().diagnose(record, credential, signal())).toEqual({
    reason: "current",
    step: "continue",
  });
});

it("pairs the backup guard with existing data in any application table, before or between migrations", async () => {
  await database.sql(
    "CREATE TABLE public.household (id integer); INSERT INTO public.household VALUES (1)",
  );
  expect(await refusedThenDiagnosed(migrationBuild(), tables, "guard")).toEqual(
    {
      reason: "existing-data",
      step: "choose-another-project",
    },
  );
  await database.sql("DROP TABLE public.household");
  const full = migrationBuild(),
    first = migrationBuild([full.sources[full.manifest.migrations[0]!.file]!]);
  await coordinator(first).apply(record, credential, signal());
  await database.sql("INSERT INTO public.migration_probe(id) VALUES(7)");
  expect(await refusedThenDiagnosed(full, ledger, "guard")).toEqual({
    reason: "existing-data",
    step: "choose-another-project",
  });
  expect(await database.sql("SELECT id FROM public.migration_probe")).toBe("7");
});

it("pairs the guard's exclusions: rows in currencies, in another schema or in an empty table block nothing", async () => {
  await database.sql(`CREATE TABLE public.currencies (code text); INSERT INTO public.currencies VALUES ('USD');
CREATE SCHEMA other; CREATE TABLE other.notes (id integer); INSERT INTO other.notes VALUES (1);
CREATE TABLE public.empty_table (id integer);`);
  expect(await coordinator().diagnose(record, credential, signal())).toEqual({
    reason: "pending",
    step: "retry",
  });
  expect(await coordinator().apply(record, credential, signal())).toMatchObject(
    { status: "current" },
  );
});

it("quotes catalog identifiers in the data probe", async () => {
  await database.sql(
    `CREATE TABLE public."Odd ""name""; DROP TABLE x" (id integer); INSERT INTO public."Odd ""name""; DROP TABLE x" VALUES (1)`,
  );
  expect(await refusedThenDiagnosed(migrationBuild(), tables, "guard")).toEqual(
    {
      reason: "existing-data",
      step: "choose-another-project",
    },
  );
});

it("pairs the target guard with a local installation", async () => {
  const build = migrationBuild();
  await database.sql(
    migrationTransaction(build.manifest, "local", build.sources),
  );
  expect(await refusedThenDiagnosed(build, ledger, "preflight")).toEqual({
    reason: "wrong-installation",
    step: "choose-another-project",
  });
});

it("pairs the history guards with changed, reordered and gapped history", async () => {
  const build = migrationBuild();
  await coordinator(build).apply(record, credential, signal());
  const original = await ledger();
  for (const [mutation, restore] of [
    [
      "UPDATE eb_private.schema_migrations SET checksum=repeat('b',64) WHERE ordinal=1",
      `UPDATE eb_private.schema_migrations SET checksum=${quote(build.manifest.migrations[0]!.sha256)} WHERE ordinal=1`,
    ],
    [
      "UPDATE eb_private.schema_migrations SET ordinal=99 WHERE ordinal=2",
      "UPDATE eb_private.schema_migrations SET ordinal=2 WHERE ordinal=99",
    ],
    [
      "DELETE FROM eb_private.schema_migrations WHERE ordinal=1",
      `INSERT INTO eb_private.schema_migrations(id,ordinal,scope,checksum) VALUES('0001_probe',1,'shared',${quote(build.manifest.migrations[0]!.sha256)})`,
    ],
  ] as const) {
    await database.sql(mutation);
    expect(await refusedThenDiagnosed(build, ledger, "preflight")).toEqual({
      reason: "changed-history",
      step: "unavailable",
    });
    await database.sql(restore);
  }
  expect(
    await database.sql(
      "SELECT jsonb_agg(jsonb_build_array(id, ordinal, scope, checksum) ORDER BY ordinal) FROM eb_private.schema_migrations",
    ),
  ).toBe(
    await database.sql(
      `SELECT jsonb_agg(jsonb_build_array(e->>'id', (e->>'ordinal')::integer, e->>'scope', e->>'checksum') ORDER BY (e->>'ordinal')::integer) FROM jsonb_array_elements(${quote(original)}::jsonb) e`,
    ),
  );
});

it("pairs the unknown-history guard with a project a later release already migrated", async () => {
  const later = migrationBuild([
    "CREATE TABLE public.migration_probe (id integer);",
    "ALTER TABLE public.migration_probe ADD COLUMN description text;",
    "ALTER TABLE public.migration_probe ADD COLUMN later text;",
  ]);
  await coordinator(later).apply(record, credential, signal());
  expect(
    await refusedThenDiagnosed(migrationBuild(), ledger, "preflight"),
  ).toEqual({
    reason: "newer-history",
    step: "update-app",
  });
});

it("reports a half-removed installation that preflight refuses", async () => {
  await coordinator().apply(record, credential, signal());
  await database.sql("DROP TABLE eb_private.installation");
  expect(
    await refusedThenDiagnosed(migrationBuild(), tables, "preflight"),
  ).toEqual({
    reason: "incomplete-installation",
    step: "unavailable",
  });
});

it("pairs the missing bridge with its own cause", async () => {
  await database.sql("DROP FUNCTION eb_setup.apply_migrations(text,jsonb)");
  expect(await refusedThenDiagnosed(migrationBuild(), tables, "guard")).toEqual(
    {
      reason: "setup-bridge-missing",
      step: "unavailable",
    },
  );
});

it("cannot see why a failed migration statement rolled back, and offers a bounded retry", async () => {
  const failing = migrationBuild([
    "CREATE TABLE public.migration_probe (id integer);",
    "SELECT 1/0;",
  ]);
  expect(await refusedThenDiagnosed(failing, tables, "guard")).toEqual({
    reason: "pending",
    step: "retry",
  });
});

it("refuses a changed origin in diagnosis exactly as submission does", async () => {
  await database.sql(
    `UPDATE eb_setup.origin SET intent = intent || '{"buildId":"${"b".repeat(64)}"}'::jsonb`,
  );
  await expect(
    coordinator().apply(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  await expect(
    coordinator().diagnose(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(writes).toBe(0);
});

it("does not offer a retry when row security hides rows from the read-only role that the guard sees", async () => {
  await database.sql(`CREATE ROLE diagnosis_reader NOLOGIN NOBYPASSRLS; GRANT pg_read_all_data TO diagnosis_reader;
CREATE TABLE public.household (id integer); ALTER TABLE public.household ENABLE ROW LEVEL SECURITY;
INSERT INTO public.household VALUES (1);`);
  readRole = "diagnosis_reader";
  expect(await refusedThenDiagnosed(migrationBuild(), tables, "guard")).toEqual(
    {
      reason: "hidden-data",
      step: "choose-another-project",
    },
  );
  // The reader sees the row once row security is off, or once it may bypass it.
  await database.sql("ALTER TABLE public.household DISABLE ROW LEVEL SECURITY");
  expect(
    (await coordinator().diagnose(record, credential, signal())).reason,
  ).toBe("existing-data");
  await database.sql(
    "ALTER TABLE public.household ENABLE ROW LEVEL SECURITY; ALTER ROLE diagnosis_reader BYPASSRLS",
  );
  expect(
    (await coordinator().diagnose(record, credential, signal())).reason,
  ).toBe("existing-data");
  await database.sql(
    "ALTER ROLE diagnosis_reader NOBYPASSRLS; DELETE FROM public.household",
  );
  readRole = null;
  // The owner here is a superuser, which no row security applies to, even when forced.
  expect(await coordinator().diagnose(record, credential, signal())).toEqual({
    reason: "pending",
    step: "retry",
  });
  await database.sql("ALTER TABLE public.household FORCE ROW LEVEL SECURITY");
  expect(
    (await coordinator().diagnose(record, credential, signal())).reason,
  ).toBe("pending");
});

it("treats forced row security as hiding rows even from a reading role that owns the table", async () => {
  await database.sql(`CREATE ROLE diagnosis_reader NOLOGIN NOBYPASSRLS; GRANT pg_read_all_data TO diagnosis_reader;
CREATE TABLE public.household (id integer); INSERT INTO public.household VALUES (1);
ALTER TABLE public.household OWNER TO diagnosis_reader; ALTER TABLE public.household ENABLE ROW LEVEL SECURITY;`);
  readRole = "diagnosis_reader";
  // An owner is exempt from row security unless the table forces it.
  expect(await refusedThenDiagnosed(migrationBuild(), tables, "guard")).toEqual(
    { reason: "existing-data", step: "choose-another-project" },
  );
  await database.sql("ALTER TABLE public.household FORCE ROW LEVEL SECURITY");
  expect(await refusedThenDiagnosed(migrationBuild(), tables, "guard")).toEqual(
    { reason: "hidden-data", step: "choose-another-project" },
  );
});
