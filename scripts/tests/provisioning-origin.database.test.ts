import { beforeEach, afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import {
  parseProvisioningOrigin,
  requireProvisioningOriginClaim,
} from "../../packages/core/src/hosted-provisioning-origin.js";
import { createProvisioningOriginCoordinator } from "../../packages/platform/src/provisioning-origin-coordinator.js";
import { z } from "zod";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Family's group; $1 stays data",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: intent.organizationSlug,
  name: "essential-budget-" + intent.runId,
  region: intent.region,
  createdAt: intent.requestedAt,
};
const record = { format: 1, intent, dispatched: true, project };
let database: DisposableDatabase;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
async function read() {
  return JSON.parse(
    await database.sql(
      `SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${provisioningOriginRead}) row`,
    ),
  ) as unknown;
}
async function claim(
  originId: string,
  intentInput: unknown = intent,
  projectInput: unknown = project,
) {
  return JSON.parse(
    await database.sql(`\\set QUIET on
PREPARE origin_claim(uuid,jsonb,jsonb) AS
WITH claimed AS (${provisioningOriginClaim}) SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM claimed row;
EXECUTE origin_claim(${quote(originId)},${quote(JSON.stringify(intentInput))},${quote(JSON.stringify(projectInput))});`),
  ) as unknown;
}
beforeEach(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql("ALTER ROLE service_role BYPASSRLS");
});
afterEach(async () => {
  if (database) await database.dispose();
});

it("initializes a private independent origin within the documented creation SQL limit", async () => {
  expect(
    new TextEncoder().encode(provisioningOriginInitializer).length,
  ).toBeLessThanOrEqual(1024);
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read());
  expect(origin).toMatchObject({
    format: 1,
    intent: null,
    project: null,
    originId: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  const result = await claim(origin.originId);
  expect(requireProvisioningOriginClaim(origin, record, result)).toMatchObject({
    originId: origin.originId,
    intent,
    project,
  });
  expect(await read()).toEqual(result);
  expect(await claim(origin.originId)).toEqual(result);
  expect(
    await database.sql("SELECT intent->>'groupName' FROM eb_setup.origin"),
  ).toBe(intent.groupName);
});
it("refuses another build or nonce without replacing the original claim", async () => {
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read());
  const original = await claim(origin.originId);
  expect(
    await claim(origin.originId, { ...intent, buildId: "b".repeat(64) }),
  ).toEqual([]);
  expect(await claim("00000000-0000-4000-8000-000000000003")).toEqual([]);
  expect(
    await claim(origin.originId, intent, {
      ...project,
      reference: "bcdefghijklmnopqrstu",
    }),
  ).toEqual([]);
  expect(await read()).toEqual(original);
});
it("serializes competing remote runs and lets only one bind the origin", async () => {
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read());
  const results = await Promise.all([
    claim(origin.originId),
    claim(origin.originId, { ...intent, buildId: "b".repeat(64) }),
  ]);
  expect(
    results.filter((result) => Array.isArray(result) && result.length === 1),
  ).toHaveLength(1);
  expect(
    results.filter((result) => Array.isArray(result) && result.length === 0),
  ).toHaveLength(1);
  const saved = parseProvisioningOrigin(await read());
  expect([intent.buildId, "b".repeat(64)]).toContain(saved.intent!.buildId);
  expect(saved.project).toEqual(project);
});
it("permits exact concurrent replay without changing independent origin identity", async () => {
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read());
  const results = await Promise.all([
    claim(origin.originId),
    claim(origin.originId),
  ]);
  expect(results[0]).toEqual(results[1]);
  expect(
    requireProvisioningOriginClaim(origin, record, results[0]),
  ).toMatchObject({ originId: origin.originId, createdAt: origin.createdAt });
});
it("denies anonymous, authenticated and ordinary service-key roles access to setup state", async () => {
  await database.sql(provisioningOriginInitializer);
  for (const role of ["anon", "authenticated", "service_role"]) {
    for (const query of [
      "SELECT * FROM eb_setup.origin",
      "UPDATE eb_setup.origin SET intent = '{}'::jsonb, project = '{}'::jsonb",
      "DELETE FROM eb_setup.origin",
      "INSERT INTO eb_setup.origin(singleton) VALUES(true)",
    ])
      await expect(
        database.sql(`SET ROLE ${role}; ${query}`),
      ).rejects.toThrow();
  }
  expect(parseProvisioningOrigin(await read()).intent).toBeNull();
});
it("rejects partial or non-object claims at the database boundary", async () => {
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read());
  await expect(claim(origin.originId, null)).rejects.toThrow();
  await expect(claim(origin.originId, intent, [])).rejects.toThrow();
  await expect(
    database.sql("UPDATE eb_setup.origin SET intent='{}'::jsonb"),
  ).rejects.toThrow();
  expect(parseProvisioningOrigin(await read()).intent).toBeNull();
});
it("does not reinitialize or overwrite a previously created namespace", async () => {
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read()),
    original = await claim(origin.originId);
  await expect(database.sql(provisioningOriginInitializer)).rejects.toThrow();
  expect(await read()).toEqual(original);
  expect(await database.sql("SELECT count(*) FROM eb_setup.origin")).toBe("1");
});

it("preserves the private origin through the complete hosted application baseline and replay", async () => {
  await database.sql(provisioningOriginInitializer);
  const origin = parseProvisioningOrigin(await read()),
    original = await claim(origin.originId);
  const { manifest, sources } = readMigrations(process.cwd());
  const transaction = migrationTransaction(manifest, "hosted", sources);
  await database.sql(transaction);
  await database.sql(transaction);
  expect(await read()).toEqual(original);
  expect(
    await database.sql("SELECT count(*) FROM eb_private.schema_migrations"),
  ).toBe(String(manifest.migrations.length));
  await expect(
    database.sql("SET ROLE service_role; SELECT * FROM eb_setup.origin"),
  ).rejects.toThrow();
});

it("recovers a committed remote claim after reply loss without sending another write", async () => {
  await database.sql(provisioningOriginInitializer);
  let writes = 0;
  const bodySchema = z.strictObject({
    query: z.string(),
    parameters: z.array(z.string()),
    read_only: z.boolean(),
    disable_statement_timeout: z.literal(false),
  });
  const coordinator = createProvisioningOriginCoordinator(
    {},
    {
      async fetch(url, init) {
        let data: unknown;
        if (init.method === "GET") {
          expect(url).toBe(
            "https://api.supabase.com/v1/projects/" + project.reference,
          );
          data = {
            ref: project.reference,
            organization_slug: project.organizationSlug,
            name: project.name,
            region: project.region,
            created_at: project.createdAt,
            status: "ACTIVE_HEALTHY",
          };
        } else {
          const body = bodySchema.parse(JSON.parse(String(init.body)));
          if (body.read_only) {
            expect(body.query).toBe(provisioningOriginRead);
            data = await read();
          } else {
            expect(body.query).toBe(provisioningOriginClaim);
            expect(body.parameters).toHaveLength(3);
            await claim(
              body.parameters[0]!,
              JSON.parse(body.parameters[1]!),
              JSON.parse(body.parameters[2]!),
            );
            writes++;
            throw new Error("synthetic lost committed reply");
          }
        }
        const response = Response.json(data, {
          status: init.method === "GET" ? 200 : 201,
        });
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    },
    new AbortController().signal,
  );
  const credential = { managementToken: "sbp_fc_synthetic_only" };
  await expect(
    coordinator.claim(record, credential, new AbortController().signal),
  ).rejects.toThrow("retry_later");
  const recovered = await coordinator.claim(
    record,
    credential,
    new AbortController().signal,
  );
  expect(recovered).toMatchObject({ intent, project });
  expect(writes).toBe(1);
  expect(
    await coordinator.read(record, credential, new AbortController().signal),
  ).toEqual(recovered);
  expect(writes).toBe(1);
});
