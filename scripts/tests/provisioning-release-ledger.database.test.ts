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
import { createProvisioningMigrationSubmission } from "../../packages/platform/src/provisioning-migration-submission.js";
import { createProvisioningReleaseRecorder } from "../../packages/platform/src/provisioning-release-recorder.js";
import { createProvisioningReleaseReader } from "../../packages/platform/src/provisioning-release-reader.js";
import { createProvisioningReleasePolicy } from "../../packages/platform/src/provisioning-release-policy.js";
import { hostedReleaseLedgerMigration } from "../../packages/core/src/hosted-release-ledger.js";
import {
  record,
  intent,
  project,
  credential,
  currentProject,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { readMigrations } from "../database-inputs.js";

// Real PostgreSQL 17 with the complete hosted build: the ledger table's own guards, the record
// step through the setup bridge, and the read-only observation as a separate read-only role.
let database: DisposableDatabase;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const requestSchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const bindingSchema = z.tuple([z.string(), z.string()]);
const fingerprint = "f".repeat(64);
const full = readMigrations(process.cwd());
const earlier = {
  manifest: {
    ...full.manifest,
    // The last release before the ledger: every migration ahead of the one that creates it.
    migrations: full.manifest.migrations.slice(
      0,
      full.manifest.migrations.findIndex(
        (entry) => entry.id === hostedReleaseLedgerMigration,
      ),
    ),
  },
  sources: full.sources,
};
let writes = 0;
// The service runs read-only queries as its read-only role; null runs them as the owner.
let readRole: string | null = null;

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
PREPARE bridge(text,jsonb) AS
SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${body.query}) row;
EXECUTE bridge(${quote(parameters[0])},${quote(parameters[1])});`),
  ) as unknown;
}
// A refused statement becomes a refused HTTP reply; 400 stands in for the service's actual reply.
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
const build = (migrations = full.manifest, buildId = intent.buildId) => ({
  buildId,
  migrations,
  fingerprint,
});
const recorder = (value = build()) =>
  createProvisioningReleaseRecorder(value, {}, effects, signal());
const observe = (value = build()) => {
  readRole = "release_reader";
  return createProvisioningReleaseReader(value, {}, effects).read(
    record.project.reference,
    credential,
    signal(),
  );
};
async function original() {
  readRole = null;
  return parseProvisioningOrigin(await read(provisioningOriginRead));
}
async function apply(migrations: {
  manifest: unknown;
  sources: Record<string, string>;
}) {
  const body = createProvisioningMigrationSubmission(
    migrations.manifest,
    migrations.sources,
    intent.buildId,
  ).request(await original(), record, credential).body;
  expect(await execute(JSON.parse(body))).toEqual([{ committed: true }]);
}
const rows = () =>
  database.sql(
    "SELECT COALESCE(jsonb_agg(to_jsonb(r) - 'recorded_at' ORDER BY ordinal), '[]') FROM eb_private.release_ledger r",
  );
// Runs statements in their own block and returns the refusal message, which rolls them back, or
// 'committed', which keeps them.
async function attempt(statement: string) {
  return database.sql(`\\set QUIET on
CREATE FUNCTION pg_temp.attempt() RETURNS text LANGUAGE plpgsql AS $attempt$
BEGIN
  BEGIN ${statement}; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END;
  RETURN 'committed';
END $attempt$;
SELECT pg_temp.attempt();`);
}
// Sends the record SQL with a hand-built request, as only a caller bypassing the policy could.
async function commit(change: (request: Record<string, unknown>) => void) {
  const body = requestSchema.parse(
      JSON.parse(
        createProvisioningReleasePolicy(build()).recordRequest(
          await original(),
          record,
          credential,
        ).body,
      ),
    ),
    [sql, binding] = bindingSchema.parse(body.parameters),
    request = JSON.parse(binding) as Record<string, unknown>;
  change(request);
  return database.sql(`\\set QUIET on
CREATE FUNCTION pg_temp.release_commit(q text,b jsonb) RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $commit$
BEGIN
  BEGIN PERFORM eb_setup.apply_migrations(q,b); EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END;
  RETURN pg_catalog.current_setting('eb_setup.release_recorded');
END $commit$;
PREPARE release_commit(text,jsonb) AS SELECT pg_temp.release_commit($1,$2);
EXECUTE release_commit(${quote(sql)},${quote(JSON.stringify(request))});`);
}

beforeEach(async () => {
  writes = 0;
  readRole = null;
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql(`ALTER ROLE service_role BYPASSRLS;
CREATE ROLE release_reader NOLOGIN NOBYPASSRLS; GRANT pg_read_all_data TO release_reader;`);
  await database.sql(provisioningOriginInitializer);
  const claimed = await original();
  await database.sql(`PREPARE claim(uuid,jsonb,jsonb) AS ${provisioningOriginClaim};
EXECUTE claim(${quote(claimed.originId)},${quote(JSON.stringify(intent))},${quote(JSON.stringify(project))});`);
});
afterEach(async () => {
  if (database) await database.dispose();
});

it("creates a private, append-only and contiguous release ledger that no client role can use", async () => {
  await apply(full);
  expect(
    await database.sql(`SELECT jsonb_agg(jsonb_build_array(r.rolname,
  has_table_privilege(r.rolname,'eb_private.release_ledger','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  has_function_privilege(r.rolname,'eb_private.fn_release_ledger_guard()','EXECUTE')) ORDER BY r.rolname)
FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')`),
  ).toBe(
    '[["anon", false, false], ["authenticated", false, false], ["service_role", false, false]]',
  );
  const valid = (ordinal: number) =>
    `INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint) VALUES(${ordinal},repeat('a',64),203,repeat('b',64))`;
  expect(await attempt(valid(2))).toBe("EB_RELEASE_LEDGER_ORDINAL");
  // The guard runs before the checks, so the ordinal check is reached only without it.
  expect(
    await attempt(
      "ALTER TABLE eb_private.release_ledger DISABLE TRIGGER tr_release_ledger_append; INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint) VALUES(0,repeat('a',64),1,repeat('b',64))",
    ),
  ).toContain("ck_release_ledger_ordinal");
  for (const [values, constraint] of [
    ["1,repeat('A',64),1,repeat('b',64)", "ck_release_ledger_build_id"],
    ["1,repeat('a',64),0,repeat('b',64)", "ck_release_ledger_migration_count"],
    ["1,repeat('a',64),1,'short'", "ck_release_ledger_function_fingerprint"],
  ])
    expect(
      await attempt(
        `INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint) VALUES(${values})`,
      ),
    ).toContain(constraint);
  await database.sql(valid(1));
  expect(await attempt(valid(1))).toBe("EB_RELEASE_LEDGER_ORDINAL");
  expect(await attempt(valid(3))).toBe("EB_RELEASE_LEDGER_ORDINAL");
  expect(await attempt(valid(2))).toBe("committed");
  for (const statement of [
    "UPDATE eb_private.release_ledger SET migration_count=204",
    "DELETE FROM eb_private.release_ledger",
    "TRUNCATE eb_private.release_ledger",
  ])
    expect(await attempt(statement)).toBe("EB_RELEASE_LEDGER_APPEND_ONLY");
  expect(JSON.parse(await rows())).toHaveLength(2);
  expect(
    await database.sql(
      "SELECT count(*) FROM pg_trigger WHERE tgrelid='eb_private.release_ledger'::regclass AND tgenabled='O'",
    ),
  ).toBe("2");
});

it("records the first release through the bridge once, replays it exactly, and reads it back as current", async () => {
  await apply(full);
  // Before setup's last step the table exists without a row: the setup is incomplete.
  expect(await observe()).toEqual({
    status: "unknown",
    reason: "incomplete-setup",
    active: null,
  });
  const entry = {
    ordinal: 1,
    buildId: intent.buildId,
    migrationCount: full.manifest.migrations.length,
    functionFingerprint: fingerprint,
  };
  const before = writes;
  expect(
    await recorder().record(await original(), record, credential, signal()),
  ).toEqual(entry);
  expect(writes - before).toBe(1);
  const committed = await rows();
  expect(JSON.parse(committed)).toEqual([
    {
      ordinal: 1,
      build_id: entry.buildId,
      migration_count: entry.migrationCount,
      function_fingerprint: fingerprint,
    },
  ]);
  await Promise.all([
    recorder().record(await original(), record, credential, signal()),
    recorder().record(await original(), record, credential, signal()),
  ]);
  expect(await rows()).toBe(committed);
  expect(await observe()).toEqual({
    status: "current",
    reason: null,
    active: {
      basis: "recorded",
      buildId: intent.buildId,
      migrationCount: entry.migrationCount,
      functionFingerprint: fingerprint,
    },
  });
  // The migration the classification names is the one that creates the table, so a history
  // holding it without the table reads as changed.
  expect(full.manifest.migrations.map((entry) => entry.id)).toContain(
    hostedReleaseLedgerMigration,
  );
  expect(
    full.sources[`supabase/migrations/${hostedReleaseLedgerMigration}.sql`],
  ).toContain("CREATE TABLE eb_private.release_ledger");
  await database.sql("DROP TABLE eb_private.release_ledger");
  expect(await observe()).toEqual({
    status: "unknown",
    reason: "changed-releases",
    active: null,
  });
});

it("refuses another original, another history, a mismatched entry and a ledger holding another release", async () => {
  await apply(full);
  const claimed = await original(),
    sent = writes;
  // The policy does not compare the origin ID, so this refusal comes from the submitted SQL.
  await expect(
    recorder().record(
      { ...claimed, originId: "00000000-0000-4000-8000-000000000099" },
      record,
      credential,
      signal(),
    ),
  ).rejects.toThrow(/^capability_unavailable$/);
  expect(writes - sent).toBe(1);
  await expect(
    recorder(build(earlier.manifest)).record(
      claimed,
      record,
      credential,
      signal(),
    ),
  ).rejects.toThrow(/^capability_unavailable$/);
  // Only a caller bypassing the policy can send these; the SQL refuses them on its own.
  for (const change of [
    { createdAt: "2026-11-16T12:00:01.000Z" },
    { intent: { ...intent, groupName: "Another group" } },
    { project: { ...project, name: "another-project" } },
  ])
    expect(
      await commit((request) => {
        request.origin = { ...(request.origin as object), ...change };
      }),
    ).toBe("EB_PROVISIONING_ORIGIN_MISMATCH");
  await database.sql("UPDATE eb_private.installation SET mode='local'");
  expect(await commit(() => {})).toBe("EB_PROVISIONING_LEDGER_MISMATCH");
  await database.sql("UPDATE eb_private.installation SET mode='hosted'");
  expect(
    await commit((request) => {
      request.release = {
        ...(request.release as object),
        buildId: "b".repeat(64),
      };
    }),
  ).toBe("EB_PROVISIONING_ORIGIN_MISMATCH");
  expect(
    await commit((request) => {
      request.release = { ...(request.release as object), migrationCount: 1 };
    }),
  ).toBe("EB_PROVISIONING_LEDGER_MISMATCH");
  expect(
    await commit((request) => {
      request.ledger = (request.ledger as unknown[]).slice(0, -1);
    }),
  ).toBe("EB_PROVISIONING_LEDGER_MISMATCH");
  expect(await rows()).toBe("[]");
  const other = `INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint) VALUES(1,repeat('e',64),${full.manifest.migrations.length},repeat('e',64))`;
  await database.sql(other);
  const held = await rows();
  await expect(
    recorder().record(claimed, record, credential, signal()),
  ).rejects.toThrow(/^recovery_required$/);
  expect(await commit(() => {})).toBe("false");
  expect(await rows()).toBe(held);
});

it("observes an uninitialized project, a group on an earlier release without the table, and a project without an origin", async () => {
  expect(await observe()).toEqual({
    status: "uninitialized",
    reason: null,
    active: null,
  });
  await apply(earlier);
  expect(
    await database.sql(
      "SELECT to_regclass('eb_private.release_ledger') IS NULL",
    ),
  ).toBe("t");
  // A later build reads the group as older, from the creation build its origin names.
  expect(await observe(build(full.manifest, "b".repeat(64)))).toEqual({
    status: "older",
    reason: null,
    active: {
      basis: "inferred",
      buildId: intent.buildId,
      migrationCount: earlier.manifest.migrations.length,
      functionFingerprint: null,
    },
  });
  // An unclaimed or missing origin names no creation build.
  await database.sql(
    "UPDATE eb_setup.origin SET intent=NULL, project=NULL WHERE singleton",
  );
  expect(await observe(build(full.manifest, "b".repeat(64)))).toEqual({
    status: "unknown",
    reason: "no-release",
    active: null,
  });
  await database.sql("DELETE FROM eb_setup.origin");
  expect(await observe(build(full.manifest, "b".repeat(64)))).toEqual({
    status: "unknown",
    reason: "no-release",
    active: null,
  });
  await database.sql("DROP SCHEMA eb_setup CASCADE");
  expect(await observe(build(full.manifest, "b".repeat(64)))).toEqual({
    status: "unknown",
    reason: "no-release",
    active: null,
  });
  expect(writes).toBe(1);
});
