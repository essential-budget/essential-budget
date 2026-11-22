import { beforeEach, afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { hostedFunctionCatalog } from "../../packages/core/src/hosted-function-artifacts.js";
import {
  parseProvisioningOrigin,
  type ProvisioningOrigin,
} from "../../packages/core/src/hosted-provisioning-origin.js";
import {
  prepareProvisioningFunctionStage,
  markProvisioningFunctionStageDispatched,
  observeProvisioningFunctionStage,
  markProvisioningFunctionPublicationDispatched,
  type ProvisioningFunctionStageIntent,
} from "../../packages/core/src/hosted-provisioning-function-stage.js";
import { createProvisioningFunctionStagePolicy } from "../../packages/platform/src/provisioning-function-stage-policy.js";
import { createProvisioningFunctionStageCoordinator } from "../../packages/platform/src/provisioning-function-stage-coordinator.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import {
  record,
  credential,
  intent,
  functionManifest,
  stageIntent,
  stageReceipt,
  publishedFunctions,
} from "../../packages/platform/tests/provisioning-function-stage-fixture.js";
import {
  migrationBuild,
  currentProject,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
let database: DisposableDatabase,
  origin: ProvisioningOrigin,
  deployment: ProvisioningFunctionStageIntent,
  policy: ReturnType<typeof createProvisioningFunctionStagePolicy>;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
beforeEach(async () => {
  database = await DisposableDatabase.create();
});
afterEach(async () => {
  if (database) await database.dispose();
});
async function boot(
  build: {
    manifest: unknown;
    sources: Readonly<Record<string, string>>;
  } = migrationBuild(),
) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql("ALTER ROLE service_role BYPASSRLS");
  await database.sql(provisioningOriginInitializer);
  const first = parseProvisioningOrigin(
    JSON.parse(
      await database.sql(
        `SELECT jsonb_agg(row) FROM (${provisioningOriginRead}) row`,
      ),
    ),
  );
  const claimed = await database.sql(`\\set QUIET on
PREPARE stage_origin_claim(uuid,jsonb,jsonb) AS WITH claimed AS (${provisioningOriginClaim}) SELECT jsonb_agg(row) FROM claimed row;
EXECUTE stage_origin_claim(${quote(first.originId)},${quote(JSON.stringify(record.intent))},${quote(JSON.stringify(record.project))});`);
  origin = parseProvisioningOrigin(JSON.parse(claimed));
  await database.sql(
    migrationTransaction(build.manifest, "hosted", build.sources),
  );
  policy = createProvisioningFunctionStagePolicy({
    buildId: intent.buildId,
    migrations: build.manifest,
    functions: functionManifest(),
  });
  deployment = stageIntent(origin);
}
async function read() {
  const body = bodySchema.parse(
    JSON.parse(policy.readRequest(origin, record, credential).body),
  );
  expect(body.read_only).toBe(true);
  const response = JSON.parse(
    await database.sql(`\\set QUIET on
BEGIN READ ONLY;
PREPARE stage_read(uuid,timestamptz,jsonb,jsonb) AS SELECT COALESCE(jsonb_agg(row),'[]'::jsonb) FROM (${body.query}) row;
EXECUTE stage_read(${body.parameters.map(quote).join(",")});
COMMIT;`),
  ) as unknown;
  return policy.readResult(origin, record, response);
}
async function write(request: ReturnType<typeof policy.prepareRequest>) {
  const body = bodySchema.parse(JSON.parse(request.body));
  expect(body.read_only).toBe(false);
  return database.sql(`\\set QUIET on
PREPARE stage_write(text,jsonb) AS ${body.query};
EXECUTE stage_write(${body.parameters.map(quote).join(",")});`);
}
async function refused(
  request: ReturnType<typeof policy.prepareRequest>,
  expected: string,
) {
  const body = bodySchema.parse(JSON.parse(request.body));
  expect(body.query).toBe(
    "SELECT true AS committed FROM eb_setup.apply_migrations($1::text, $2::jsonb)",
  );
  expect(
    await database.sql(`\\set QUIET on
CREATE FUNCTION pg_temp.fn_stage_refusal(q text,b jsonb,expected text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $test_refusal$
BEGIN
  BEGIN
    PERFORM eb_setup.apply_migrations(q,b);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM=expected THEN RETURN true; END IF;
    RAISE EXCEPTION 'Unexpected staging refusal';
  END;
  RAISE EXCEPTION 'Expected staging refusal';
END $test_refusal$;
PREPARE stage_refusal(text,jsonb,text) AS SELECT pg_temp.fn_stage_refusal($1,$2,$3);
EXECUTE stage_refusal(${[...body.parameters, expected].map(quote).join(",")});`),
  ).toBe("t");
}

async function prepared() {
  expect(await write(policy.prepareRequest(deployment, credential))).toBe("t");
  return prepareProvisioningFunctionStage(deployment);
}
it("initializes optional protected progress within the creation limit and distinguishes null from absence", async () => {
  await boot();
  expect(new TextEncoder().encode(provisioningOriginInitializer).length).toBe(
    1014,
  );
  expect(await read()).toBeNull();
  expect(await database.sql("SELECT stage IS NULL FROM eb_setup.origin")).toBe(
    "t",
  );
  expect(await write(policy.prepareRequest(deployment, credential))).toBe("t");
  expect(await read()).toEqual(prepareProvisioningFunctionStage(deployment));
  expect(
    parseProvisioningOrigin(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(row) FROM (${provisioningOriginRead}) row`,
        ),
      ),
    ),
  ).toEqual(origin);
});
it("commits original dispatch and receipts while exact replay preserves their identity", async () => {
  await boot();
  const before = await prepared();
  expect(await write(policy.claimRequest(before, "images", credential))).toBe(
    "t",
  );
  const claimed = markProvisioningFunctionStageDispatched(before, "images");
  expect(await read()).toEqual(claimed);
  expect(
    await write(policy.observeRequest(claimed, stageReceipt(), credential)),
  ).toBe("t");
  const observed = observeProvisioningFunctionStage(claimed, stageReceipt());
  expect(await read()).toEqual(observed);
  expect(
    await write(policy.observeRequest(observed, stageReceipt(), credential)),
  ).toBe("t");
  expect(await read()).toEqual(observed);
  expect(() => policy.claimRequest(observed, "images", credential)).toThrow(
    "duplicate_request_mismatch",
  );
});
it("only one competing deployment can prepare the original", async () => {
  await boot();
  const other = {
    ...deployment,
    deploymentId: "00000000-0000-4000-8000-000000000004",
  };
  const results = await Promise.allSettled([
    write(policy.prepareRequest(deployment, credential)),
    write(policy.prepareRequest(other, credential)),
  ]);
  expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(
    1,
  );
  expect(results.filter((value) => value.status === "rejected")).toHaveLength(
    1,
  );
  const saved = await read();
  expect([deployment.deploymentId, other.deploymentId]).toContain(
    saved!.intent.deploymentId,
  );
  await refused(
    policy.prepareRequest(deployment, credential),
    "EB_PROVISIONING_STAGE_CONFLICT",
  );
  expect(await read()).toEqual(saved);
});
it("two current owners cannot both obtain one committed upload claim", async () => {
  await boot();
  const before = await prepared(),
    request = policy.claimRequest(before, "images", credential);
  const results = await Promise.allSettled([write(request), write(request)]);
  expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(
    1,
  );
  expect(results.filter((value) => value.status === "rejected")).toHaveLength(
    1,
  );
  expect(await read()).toEqual(
    markProvisioningFunctionStageDispatched(before, "images"),
  );
});
it("stale whole-record writes cannot erase another service's committed progress", async () => {
  await boot();
  const before = await prepared();
  await write(policy.claimRequest(before, "images", credential));
  const current = markProvisioningFunctionStageDispatched(before, "images");
  await refused(
    policy.claimRequest(before, "image-cleanup", credential),
    "EB_PROVISIONING_STAGE_CONFLICT",
  );
  expect(await read()).toEqual(current);
  expect(
    await write(policy.claimRequest(current, "image-cleanup", credential)),
  ).toBe("t");
  expect((await read())!.stages.images.dispatched).toBe(true);
  expect((await read())!.stages["image-cleanup"].dispatched).toBe(true);
});
it("a lost acknowledgment recovers durable dispatch without returning another claim", async () => {
  await boot();
  const before = await prepared();
  await write(policy.claimRequest(before, "images", credential));
  const recovered = await read();
  expect(recovered!.stages.images).toEqual({ dispatched: true, receipt: null });
  expect(() => policy.claimRequest(recovered, "images", credential)).toThrow(
    "duplicate_request_mismatch",
  );
  await refused(
    policy.claimRequest(before, "images", credential),
    "EB_PROVISIONING_STAGE_CONFLICT",
  );
  expect(await read()).toEqual(recovered);
});
it.each([
  "origin_id='00000000-0000-4000-8000-000000000004'::uuid",
  "created_at=created_at+interval '1 millisecond'",
  "intent=jsonb_set(intent,'{buildId}',to_jsonb(repeat('c',64)))",
  "project=jsonb_set(project,'{reference}','\"bcdefghijklmnopqrstu\"'::jsonb)",
  "intent=NULL,project=NULL",
])(
  "rechecks a changed or removed original claim before writing %#",
  async (change) => {
    await boot();
    const request = policy.prepareRequest(deployment, credential);
    await database.sql("UPDATE eb_setup.origin SET " + change);
    await refused(request, "EB_PROVISIONING_ORIGIN_MISMATCH");
    expect(
      await database.sql("SELECT stage IS NULL FROM eb_setup.origin"),
    ).toBe("t");
  },
);
it.each([
  "UPDATE eb_private.installation SET mode='local'",
  "UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1",
  "DELETE FROM eb_private.schema_migrations WHERE ordinal=2",
  "INSERT INTO eb_private.schema_migrations(id,ordinal,scope,checksum) VALUES('0003_unknown',3,'hosted',repeat('c',64))",
])(
  "requires the exact complete current application ledger %#",
  async (change) => {
    await boot();
    const request = policy.prepareRequest(deployment, credential);
    await database.sql(change);
    await refused(request, "EB_PROVISIONING_LEDGER_MISMATCH");
    expect(
      await database.sql("SELECT stage IS NULL FROM eb_setup.origin"),
    ).toBe("t");
  },
);
it("reads committed history after waiting for the shared migration lock", async () => {
  await boot();
  const request = policy.prepareRequest(deployment, credential);
  const blocker =
    database.sql(`BEGIN;SELECT pg_catalog.pg_advisory_xact_lock(736298104171::bigint);
UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1;
SELECT pg_sleep(2);COMMIT;`);
  try {
    let locked = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      locked =
        (await database.sql(
          "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND classid=(736298104171::bigint >> 32)::oid AND objid=(736298104171::bigint & 4294967295)::oid)",
        )) === "t";
      if (locked) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(locked).toBe(true);
    await refused(request, "EB_PROVISIONING_LEDGER_MISMATCH");
  } finally {
    await blocker;
  }
  expect(await database.sql("SELECT stage IS NULL FROM eb_setup.origin")).toBe(
    "t",
  );
});
it("refuses corrupted progress and an older origin without silently repairing either", async () => {
  await boot();
  const request = policy.prepareRequest(deployment, credential);
  await database.sql("UPDATE eb_setup.origin SET stage='{}'::jsonb");
  await expect(read()).rejects.toThrow("capability_unavailable");
  await refused(request, "EB_PROVISIONING_STAGE_CONFLICT");
  expect(await database.sql("SELECT stage::text FROM eb_setup.origin")).toBe(
    "{}",
  );
  await database.sql("ALTER TABLE eb_setup.origin DROP COLUMN stage");
  await expect(read()).rejects.toThrow();
  await expect(write(request)).rejects.toThrow();
  expect(
    await database.sql(
      "SELECT count(*) FROM information_schema.columns WHERE table_schema='eb_setup' AND table_name='origin' AND column_name='stage'",
    ),
  ).toBe("0");
});
it("ordinary application and service roles cannot read or mutate remote staging state", async () => {
  await boot();
  for (const role of ["anon", "authenticated", "service_role"]) {
    for (const query of [
      "SELECT stage FROM eb_setup.origin",
      "UPDATE eb_setup.origin SET stage='{}'::jsonb",
      "SELECT eb_setup.apply_migrations('SELECT 1','{}'::jsonb)",
    ])
      await expect(database.sql(`SET ROLE ${role};${query}`)).rejects.toThrow();
  }
  expect(await read()).toBeNull();
});
it("preserves the remote original and complete hosted ledger through staging", async () => {
  const build = readMigrations(process.cwd());
  await boot(build);
  const before = await prepared();
  await write(policy.claimRequest(before, "images", credential));
  expect(await read()).toEqual(
    markProvisioningFunctionStageDispatched(before, "images"),
  );
  expect(
    await database.sql("SELECT count(*) FROM eb_private.schema_migrations"),
  ).toBe(String(build.manifest.migrations.length));
  expect(
    parseProvisioningOrigin(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(row) FROM (${provisioningOriginRead}) row`,
        ),
      ),
    ),
  ).toEqual(origin);
});

it("refuses a stored JSON null as corrupted progress without clearing it", async () => {
  await boot();
  const request = policy.prepareRequest(deployment, credential);
  await database.sql("UPDATE eb_setup.origin SET stage='null'::jsonb");
  expect(await database.sql("SELECT stage IS NULL FROM eb_setup.origin")).toBe(
    "f",
  );
  await expect(read()).rejects.toThrow("capability_unavailable");
  await refused(request, "EB_PROVISIONING_STAGE_CONFLICT");
  expect(await database.sql("SELECT stage::text FROM eb_setup.origin")).toBe(
    "null",
  );
});

function coordinated() {
  const state = {
    writes: 0,
    afterWrite: async () => {},
    functions: [] as unknown,
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      let result: unknown = url.endsWith("/functions")
        ? state.functions
        : currentProject;
      if (init.method !== "GET") {
        const body = bodySchema.parse(JSON.parse(String(init.body)));
        if (body.query === provisioningOriginRead) {
          result = JSON.parse(
            await database.sql(
              `SELECT jsonb_agg(row) FROM (${body.query}) row`,
            ),
          );
        } else if (body.read_only) {
          result = JSON.parse(
            await database.sql(`\\set QUIET on
BEGIN READ ONLY;
PREPARE coordinated_stage_read(uuid,timestamptz,jsonb,jsonb) AS SELECT COALESCE(jsonb_agg(row),'[]'::jsonb) FROM (${body.query}) row;
EXECUTE coordinated_stage_read(${body.parameters.map(quote).join(",")});
COMMIT;`),
          );
        } else {
          state.writes++;
          const committed = await database.sql(`\\set QUIET on
PREPARE coordinated_stage_write(text,jsonb) AS ${body.query};
EXECUTE coordinated_stage_write(${body.parameters.map(quote).join(",")});`);
          expect(committed).toBe("t");
          await state.afterWrite();
          result = [{ committed: true }];
        }
      }
      const response = Response.json(result, {
        status: init.method === "GET" ? 200 : 201,
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const create = () =>
    createProvisioningFunctionStageCoordinator(
      {
        buildId: intent.buildId,
        migrations: migrationBuild().manifest,
        functions: functionManifest(),
      },
      {},
      effects,
      new AbortController().signal,
    );
  return { state, create };
}
it("the coordinator recovers a genuinely committed SQL claim after a lost HTTP reply without repeating it", async () => {
  await boot();
  const f = coordinated(),
    coordinator = f.create(),
    signal = new AbortController().signal;
  expect((await coordinator.read(record, credential, signal)).stage).toBeNull();
  await coordinator.prepare(deployment, credential, signal);
  f.state.afterWrite = async () => {
    throw new Error("lost committed response");
  };
  await expect(
    coordinator.claim(deployment, "images", credential, signal),
  ).rejects.toThrow("retry_later");
  const renewed = f.create();
  expect(
    await renewed.claim(deployment, "images", credential, signal),
  ).toBeNull();
  expect(f.state.writes).toBe(2);
  f.state.afterWrite = async () => {};
  const saved = await renewed.observe(
    deployment,
    stageReceipt(),
    credential,
    signal,
  );
  expect(await read()).toEqual(saved);
  expect((await renewed.read(record, credential, signal)).stage).toEqual(saved);
  expect(f.state.writes).toBe(3);
});
it("independent coordinators receive at most one claim from competing actual SQL transactions", async () => {
  await boot();
  const f = coordinated(),
    one = f.create(),
    two = f.create(),
    signal = new AbortController().signal;
  await one.prepare(deployment, credential, signal);
  const results = await Promise.allSettled([
    one.claim(deployment, "images", credential, signal),
    two.claim(deployment, "images", credential, signal),
  ]);
  expect(
    results.filter(
      (result) => result.status === "fulfilled" && result.value !== null,
    ),
  ).toHaveLength(1);
  expect((await read())!.stages.images).toEqual({
    dispatched: true,
    receipt: null,
  });
  const writes = f.state.writes;
  expect(
    await f.create().claim(deployment, "images", credential, signal),
  ).toBeNull();
  expect(f.state.writes).toBe(writes);
});

async function fullyPrepared() {
  let stage = await prepared();
  for (const { service } of hostedFunctionCatalog) {
    await write(policy.claimRequest(stage, service, credential));
    stage = markProvisioningFunctionStageDispatched(stage, service);
    const receipt = stageReceipt(service);
    await write(policy.observeRequest(stage, receipt, credential));
    stage = observeProvisioningFunctionStage(stage, receipt);
  }
  return stage;
}
it("persists publication progress with guarded SQL and refuses stale pre-publication writes", async () => {
  await boot();
  const before = await fullyPrepared(),
    request = policy.claimPublicationRequest(before, credential);
  expect(await write(request)).toBe("t");
  const claimed = markProvisioningFunctionPublicationDispatched(before);
  expect(await read()).toEqual(claimed);
  await refused(request, "EB_PROVISIONING_STAGE_CONFLICT");
  const observation = policy.observePublicationRequest(
    claimed,
    publishedFunctions(),
    credential,
  );
  expect(await write(observation)).toBe("t");
  expect((await read())!.publication).toEqual({
    dispatched: true,
    matched: true,
  });
  await refused(observation, "EB_PROVISIONING_STAGE_CONFLICT");
});
it("lost SQL publication replies preserve the original claim and later matched observation", async () => {
  await boot();
  await fullyPrepared();
  const f = coordinated(),
    signal = new AbortController().signal;
  f.state.afterWrite = async () => {
    throw new Error("lost committed response");
  };
  await expect(
    f.create().claimPublication(deployment, credential, signal),
  ).rejects.toThrow("retry_later");
  expect(
    await f.create().claimPublication(deployment, credential, signal),
  ).toBeNull();
  expect(f.state.writes).toBe(1);
  expect((await read())!.publication).toEqual({
    dispatched: true,
    matched: false,
  });
  f.state.functions = publishedFunctions();
  await expect(
    f.create().observePublication(deployment, credential, signal),
  ).rejects.toThrow("retry_later");
  expect(
    (await f.create().observePublication(deployment, credential, signal))
      .publication,
  ).toEqual({ dispatched: true, matched: true });
  expect(f.state.writes).toBe(2);
});
it("competing actual SQL publication claims grant one owner and preserve the other owner's uncertainty", async () => {
  await boot();
  await fullyPrepared();
  const f = coordinated(),
    signal = new AbortController().signal;
  const results = await Promise.allSettled([
    f.create().claimPublication(deployment, credential, signal),
    f.create().claimPublication(deployment, credential, signal),
  ]);
  expect(
    results.filter(
      (value) => value.status === "fulfilled" && value.value !== null,
    ),
  ).toHaveLength(1);
  expect((await read())!.publication).toEqual({
    dispatched: true,
    matched: false,
  });
  const writes = f.state.writes;
  expect(
    await f.create().claimPublication(deployment, credential, signal),
  ).toBeNull();
  expect(f.state.writes).toBe(writes);
});
