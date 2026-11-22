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
import { createProvisioningMigrationCoordinator } from "../../packages/platform/src/provisioning-migration-coordinator.js";
import {
  migrationBuild,
  record,
  intent,
  project,
  credential,
  currentProject,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
let database: DisposableDatabase;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const requestSchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const bindingSchema = z.tuple([z.string(), z.string()]);
async function read(query = provisioningOriginRead) {
  return JSON.parse(
    await database.sql(`\\set QUIET on
SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${query}) row;`),
  ) as unknown;
}
async function execute(input: unknown) {
  const body = requestSchema.parse(input);
  if (body.read_only) return read(body.query);
  const parameters = bindingSchema.parse(body.parameters);
  return JSON.parse(
    await database.sql(`\\set QUIET on
PREPARE migration_apply(text,jsonb) AS
SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${body.query}) row;
EXECUTE migration_apply(${quote(parameters[0])},${quote(parameters[1])});`),
  ) as unknown;
}
async function request(build = migrationBuild()) {
  const original = parseProvisioningOrigin(await read());
  return requestSchema.parse(
    JSON.parse(
      createProvisioningMigrationSubmission(
        build.manifest,
        build.sources,
        build.buildId,
      ).request(original, record, credential).body,
    ),
  );
}
async function ledger() {
  return database.sql(
    "SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m",
  );
}
beforeEach(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql("ALTER ROLE service_role BYPASSRLS");
  await database.sql(provisioningOriginInitializer);
  const original = parseProvisioningOrigin(await read());
  await database.sql(`PREPARE claim(uuid,jsonb,jsonb) AS ${provisioningOriginClaim};
EXECUTE claim(${quote(original.originId)},${quote(JSON.stringify(intent))},${quote(JSON.stringify(project))});`);
});
afterEach(async () => {
  if (database) await database.dispose();
});

it("applies and concurrently replays the complete hosted build through one bound invoker call", async () => {
  const full = readMigrations(process.cwd()),
    before = await read();
  const body = await request({ ...full, buildId: intent.buildId });
  expect(await execute(body)).toEqual([{ committed: true }]);
  expect(
    await database.sql("SELECT count(*) FROM eb_private.schema_migrations"),
  ).toBe("202");
  const committed = await ledger();
  await Promise.all([execute(body), execute(body)]);
  expect(await ledger()).toBe(committed);
  expect(await read()).toEqual(before);
});
it.each(["nonce", "time", "intent", "project", "null", "missing"] as const)(
  "refuses a stale or malformed %s binding before application initialization",
  async (change) => {
    const body = await request(),
      parameters = bindingSchema.parse(body.parameters),
      expected = parseProvisioningOrigin(await read());
    const values = {
      nonce: { ...expected, originId: "00000000-0000-4000-8000-000000000099" },
      time: { ...expected, createdAt: "2020-01-01T00:00:00.000Z" },
      intent: { ...expected, intent: { ...intent, buildId: "b".repeat(64) } },
      project: {
        ...expected,
        project: { ...project, reference: "bcdefghijklmnopqrstuv" },
      },
      null: null,
      missing: {},
    };
    body.parameters = [parameters[0], JSON.stringify(values[change])];
    await expect(execute(body)).rejects.toThrow();
    expect(
      await database.sql(
        "SELECT to_regclass('eb_private.schema_migrations') IS NULL AND to_regclass('public.migration_probe') IS NULL",
      ),
    ).toBe("t");
    expect(parseProvisioningOrigin(await read())).toEqual(expected);
  },
);
it("checks the locked current origin again after an earlier successful observation", async () => {
  const body = await request();
  await database.sql("UPDATE eb_setup.origin SET intent=NULL, project=NULL");
  await expect(execute(body)).rejects.toThrow();
  expect(
    await database.sql(
      "SELECT to_regclass('eb_private.schema_migrations') IS NULL",
    ),
  ).toBe("t");
});
it("rolls back the entire initial schema and ledger when a later migration fails", async () => {
  const build = migrationBuild([
    "CREATE TABLE public.migration_probe (id integer);",
    "CREATE TABLE public.rollback_probe (id integer); SELECT 1/0;",
  ]);
  await expect(execute(await request(build))).rejects.toThrow();
  expect(
    await database.sql(
      "SELECT to_regclass('eb_private.schema_migrations') IS NULL AND to_regclass('public.migration_probe') IS NULL AND to_regclass('public.rollback_probe') IS NULL",
    ),
  ).toBe("t");
  expect(await execute(await request())).toEqual([{ committed: true }]);
});
it("keeps existing data and refuses pending migration without a verified backup", async () => {
  const full = migrationBuild(),
    first = migrationBuild([full.sources[full.manifest.migrations[0]!.file]!]);
  await execute(await request(first));
  await database.sql("INSERT INTO public.migration_probe(id) VALUES(7)");
  const before = await ledger();
  await expect(execute(await request(full))).rejects.toThrow();
  expect(await ledger()).toBe(before);
  expect(await database.sql("SELECT id FROM public.migration_probe")).toBe("7");
  expect(await execute(await request(first))).toEqual([{ committed: true }]);
});
it("refuses wrong installation mode and changed or unknown committed history", async () => {
  const build = migrationBuild();
  await database.sql(
    migrationTransaction(build.manifest, "local", build.sources),
  );
  const body = await request(build),
    local = await ledger();
  await expect(execute(body)).rejects.toThrow();
  expect(await ledger()).toBe(local);
  await database.sql("UPDATE eb_private.installation SET mode='hosted'");
  await execute(body);
  for (const mutation of [
    "UPDATE eb_private.schema_migrations SET checksum=repeat('b',64) WHERE ordinal=1",
    "UPDATE eb_private.schema_migrations SET ordinal=99 WHERE ordinal=2",
    "INSERT INTO eb_private.schema_migrations(id,ordinal,scope,checksum) VALUES('9999_unknown',3,'hosted',repeat('c',64))",
  ]) {
    await database.sql(mutation);
    const before = await ledger();
    await expect(execute(body)).rejects.toThrow();
    expect(await ledger()).toBe(before);
    await database.sql(
      `DELETE FROM eb_private.schema_migrations WHERE id='9999_unknown';UPDATE eb_private.schema_migrations SET ordinal=2 WHERE ordinal=99;UPDATE eb_private.schema_migrations SET checksum=${quote(build.manifest.migrations[0]!.sha256)} WHERE ordinal=1;`,
    );
  }
});
it("keeps execution private and grants no additional authority through the invoker bridge", async () => {
  expect(
    await database.sql(
      "SELECT NOT prosecdef FROM pg_proc WHERE oid='eb_setup.apply_migrations(text,jsonb)'::regprocedure",
    ),
  ).toBe("t");
  for (const role of ["anon", "authenticated", "service_role"]) {
    expect(
      await database.sql(
        `SELECT has_function_privilege('${role}', 'eb_setup.apply_migrations(text,jsonb)', 'EXECUTE')`,
      ),
    ).toBe("f");
    await expect(
      database.sql(
        `SET ROLE ${role};SELECT eb_setup.apply_migrations('SELECT 1', '{}'::jsonb)`,
      ),
    ).rejects.toThrow();
  }
  await database.sql(
    "GRANT USAGE ON SCHEMA eb_setup TO service_role;GRANT EXECUTE ON FUNCTION eb_setup.apply_migrations(text,jsonb) TO service_role",
  );
  await expect(
    database.sql(
      "SET ROLE service_role;SELECT eb_setup.apply_migrations('DELETE FROM eb_setup.origin', '{}'::jsonb)",
    ),
  ).rejects.toThrow();
  expect(await database.sql("SELECT count(*) FROM eb_setup.origin")).toBe("1");
});
it("does not install a missing bridge into an existing origin", async () => {
  const body = await request(),
    before = await read();
  await database.sql("DROP FUNCTION eb_setup.apply_migrations(text,jsonb)");
  await expect(execute(body)).rejects.toThrow();
  expect(await read()).toEqual(before);
  expect(
    await database.sql(
      "SELECT to_regclass('eb_private.schema_migrations') IS NULL",
    ),
  ).toBe("t");
});
it("reconciles actual committed SQL after losing the HTTP reply without a second submission", async () => {
  const build = migrationBuild();
  let writes = 0;
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      let data: unknown;
      if (init.method === "GET") data = currentProject;
      else {
        const body = requestSchema.parse(JSON.parse(String(init.body)));
        data = await execute(body);
        if (!body.read_only) {
          writes++;
          throw new Error("Lost committed reply");
        }
      }
      const response = Response.json(data, {
        status: init.method === "GET" ? 200 : 201,
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const coordinator = createProvisioningMigrationCoordinator(
    build,
    {},
    effects,
    new AbortController().signal,
  );
  await expect(
    coordinator.apply(record, credential, new AbortController().signal),
  ).rejects.toThrow("retry_later");
  const before = await ledger();
  const recreated = createProvisioningMigrationCoordinator(
    build,
    {},
    effects,
    new AbortController().signal,
  );
  expect(
    await recreated.apply(record, credential, new AbortController().signal),
  ).toMatchObject({ status: "current", appliedCount: 2 });
  expect(writes).toBe(1);
  expect(await ledger()).toBe(before);
});
