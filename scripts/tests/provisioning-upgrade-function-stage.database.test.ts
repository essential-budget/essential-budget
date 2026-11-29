import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { hostedFunctionCatalog } from "../../packages/core/src/hosted-function-artifacts.js";
import {
  parseProvisioningOrigin,
  type ProvisioningOrigin,
} from "../../packages/core/src/hosted-provisioning-origin.js";
import {
  createProvisioningFunctionStageIntent,
  createProvisioningFunctionUpgradeIntent,
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
  markProvisioningFunctionPublicationDispatched as publish,
  type ProvisioningFunctionUpgradeIntent,
} from "../../packages/core/src/hosted-provisioning-function-stage.js";
import {
  createProvisioningFunctionStagePolicy,
  createProvisioningFunctionUpgradeStagePolicy,
} from "../../packages/platform/src/provisioning-function-stage-policy.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import { createProvisioningMigrationSubmission } from "../../packages/platform/src/provisioning-migration-submission.js";
import { provisioningMigrationApply } from "../../packages/platform/src/provisioning-migration-sql.js";
import { createProvisioningUpgradeLease } from "../../packages/platform/src/provisioning-upgrade-lease.js";
import {
  record,
  intent,
  project,
  credential,
  currentProject,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { functionManifest } from "../../packages/platform/tests/provisioning-function-stage-fixture.js";
import { readMigrations } from "../database-inputs.js";

// Real PostgreSQL 17 with the complete hosted build: the stage table's own guards, every upgrade
// stage write through the setup bridge behind the lease fence, refusals of each binding, a write
// that holds a takeover until it commits, and the read as a separate read-only role.
let database: DisposableDatabase, claimed: ProvisioningOrigin;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const full = readMigrations(process.cwd());
// This manifest holds only shared and hosted migrations, so every entry is in the hosted release.
const hostedCount = full.manifest.migrations.length;
// A variant no fixture identifier uses, so a holder found in a record cannot be a coincidence.
const holder = (suffix: number) =>
  "00000000-0000-4000-a000-" + suffix.toString(16).padStart(12, "0");
const first = holder(1),
  second = holder(2);
const upgradeBuild = () => ({
  buildId: "d".repeat(64),
  migrations: full.manifest,
  functions: functionManifest(),
});
const from = (change: object = {}) => ({
  ordinal: 1,
  buildId: intent.buildId,
  migrationCount: hostedCount,
  functionFingerprint: "e".repeat(64),
  ...change,
});
// Text that XML would escape, so the read's hex encoding must carry it unchanged.
const functionId = (service: string) => "synthetic-" + service + " & <x>";
const policy = (value = first) =>
  createProvisioningFunctionUpgradeStagePolicy(upgradeBuild(), value);
function upgradeIntent(
  epoch = 1,
  release: unknown = from(),
): ProvisioningFunctionUpgradeIntent {
  return createProvisioningFunctionUpgradeIntent({
    deploymentId: "00000000-0000-4000-8000-000000000004",
    requestedAt: intent.requestedAt,
    origin: claimed,
    record,
    epoch,
    from: release,
    buildId: "d".repeat(64),
    manifest: functionManifest(),
    baseline: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [
        service,
        { id: functionId(service), version: 1 },
      ]),
    ),
  });
}
const receipt = (
  service: (typeof hostedFunctionCatalog)[number]["service"],
) => {
  const definition = hostedFunctionCatalog.find(
    (entry) => entry.service === service,
  )!;
  return {
    service,
    id: functionId(service),
    slug: definition.slug,
    version: 2,
    createdAt: null,
    verifyJwt: definition.verifyJwt,
    entrypointPath: "index.js",
    importMap: false,
    importMapPath: null,
    bundleSha256: "opaque-" + service,
  };
};

async function read(query: string, parameters: string[] = [], role = "") {
  return JSON.parse(
    await database.sql(`\\set QUIET on
BEGIN TRANSACTION READ ONLY;
${role === "" ? "" : `SET LOCAL ROLE ${role};`}
PREPARE reader${parameters.length === 0 ? "" : "(bigint)"} AS SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${query}) row;
EXECUTE reader${parameters.length === 0 ? "" : `(${parameters.map(quote).join(",")})`};
COMMIT;`),
  ) as unknown;
}
// Effects for the platform's lease client: the bridge runs as the owner, reads as the reader.
const effects = {
  async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
    let data: unknown,
      status = init.method === "GET" ? 200 : 201;
    if (init.method === "GET") data = currentProject;
    else
      try {
        const body = bodySchema
          .extend({ parameters: z.array(z.string()).optional() })
          .parse(JSON.parse(String(init.body)));
        data = body.read_only
          ? await read(body.query)
          : await bridge(
              body.query,
              body.parameters![0]!,
              body.parameters![1]!,
            );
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
const lease = () => createProvisioningUpgradeLease({}, effects);
const acquire = (value: string) =>
  lease().acquire(record.project.reference, value, credential, signal());
// Runs a bridge request as the service would: its outer query over the two bound parameters.
async function bridge(outer: string, query: string, request: string) {
  return JSON.parse(
    await database.sql(`\\set QUIET on
PREPARE bridge(text,jsonb) AS SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (${outer}) row;
EXECUTE bridge(${quote(query)},${quote(request)});`),
  ) as unknown;
}
type Request = { body: string };
const parts = (request: Request) => {
  const body = bodySchema.parse(JSON.parse(request.body));
  expect(body.read_only).toBe(false);
  expect(body.query).toBe(provisioningMigrationApply);
  return [body.parameters[0]!, body.parameters[1]!] as const;
};
const write = (request: Request) =>
  bridge(provisioningMigrationApply, ...parts(request));
// The parts of a write request a refusal case changes; every other key is kept as sent.
const sentSchema = z.looseObject({
  next: z.looseObject({
    intent: z.looseObject({
      deploymentId: z.string(),
      originId: z.string(),
      project: z.looseObject({ name: z.string() }),
      setup: z.looseObject({ buildId: z.string() }),
      upgrade: z.looseObject({ epoch: z.number() }),
    }),
  }),
  ledger: z.array(z.looseObject({ checksum: z.string() })),
});
type Sent = z.infer<typeof sentSchema>;
// Runs the write in its own block and returns the refusal message, which rolls it back.
async function refusal(request: Request, change?: (value: Sent) => void) {
  const [query, raw] = parts(request);
  let value: unknown = JSON.parse(raw);
  if (change !== undefined) {
    const sent = sentSchema.parse(value);
    change(sent);
    value = sent;
  }
  return database.sql(`\\set QUIET on
CREATE OR REPLACE FUNCTION pg_temp.fn_refusal(q text,b jsonb) RETURNS text LANGUAGE plpgsql AS $refusal$
BEGIN
  BEGIN PERFORM eb_setup.apply_migrations(q,b); EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END;
  RETURN 'committed';
END $refusal$;
PREPARE refusal(text,jsonb) AS SELECT pg_temp.fn_refusal($1,$2);
EXECUTE refusal(${quote(query)},${quote(JSON.stringify(value))});`);
}
async function attempt(statement: string) {
  return database.sql(`\\set QUIET on
CREATE OR REPLACE FUNCTION pg_temp.attempt() RETURNS text LANGUAGE plpgsql AS $attempt$
BEGIN
  BEGIN ${statement}; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END;
  RETURN 'committed';
END $attempt$;
SELECT pg_temp.attempt();`);
}
const stored = async () =>
  JSON.parse(
    await database.sql(
      "SELECT COALESCE(jsonb_object_agg(epoch, stage), '{}'::jsonb) FROM eb_private.upgrade_function_stage",
    ),
  ) as Record<string, unknown>;
const readStage = async (epoch: number, value = policy()) => {
  const request = value.readRequest(claimed, record, credential, epoch),
    body = bodySchema.parse(JSON.parse(request.body));
  expect(body.read_only).toBe(true);
  return value.readResult(
    claimed,
    record,
    await read(body.query, body.parameters, "stage_reader"),
    epoch,
  );
};
const expire = () =>
  database.sql(
    "UPDATE eb_private.upgrade_lease SET expires_at=acquired_at+interval '1 microsecond' WHERE singleton",
  );
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const setupStage = () =>
  database.sql("SELECT COALESCE(stage::text,'absent') FROM eb_setup.origin");
// Setup's own record as initial setup leaves it: every function staged and the publication claimed.
async function stageCreation() {
  const creation = createProvisioningFunctionStagePolicy({
      buildId: intent.buildId,
      migrations: full.manifest,
      functions: functionManifest(),
    }),
    deployment = createProvisioningFunctionStageIntent({
      deploymentId: "00000000-0000-4000-8000-000000000003",
      requestedAt: intent.requestedAt,
      origin: claimed,
      record,
      manifest: functionManifest(),
      baseline: Object.fromEntries(
        hostedFunctionCatalog.map(({ service }) => [service, null]),
      ),
    });
  let current = prepare(deployment);
  expect(await refusal(creation.prepareRequest(deployment, credential))).toBe(
    "committed",
  );
  for (const { service } of hostedFunctionCatalog) {
    const first = { ...receipt(service), version: 1 },
      claim = dispatch(current, service);
    expect(
      await refusal(creation.claimRequest(current, service, credential)),
    ).toBe("committed");
    expect(
      await refusal(creation.observeRequest(claim, first, credential)),
    ).toBe("committed");
    current = observe(claim, first);
  }
  expect(
    await refusal(creation.claimPublicationRequest(current, credential)),
  ).toBe("committed");
  expect(await setupStage()).toContain('"publication"');
  return setupStage();
}

beforeEach(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql(`ALTER ROLE service_role BYPASSRLS;
CREATE ROLE stage_reader NOLOGIN NOBYPASSRLS; GRANT pg_read_all_data TO stage_reader;
CREATE ROLE stage_probe NOLOGIN;`);
  await database.sql(provisioningOriginInitializer);
  const initial = parseProvisioningOrigin(await read(provisioningOriginRead));
  await database.sql(`PREPARE claim(uuid,jsonb,jsonb) AS ${provisioningOriginClaim};
EXECUTE claim(${quote(initial.originId)},${quote(JSON.stringify(intent))},${quote(JSON.stringify(project))});`);
  claimed = parseProvisioningOrigin(await read(provisioningOriginRead));
  const body = createProvisioningMigrationSubmission(
    full.manifest,
    full.sources,
    intent.buildId,
  ).request(claimed, record, credential).body;
  expect(await write({ body })).toEqual([{ committed: true }]);
  // The release this group runs, as setup's last step records it.
  await database.sql(
    `INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint) VALUES(1,'${intent.buildId}',${hostedCount},'${"e".repeat(64)}')`,
  );
});
afterEach(async () => {
  if (database) await database.dispose();
});

it("creates one private record per term that only its own live term can write and nothing can remove", async () => {
  expect(full.manifest.migrations.map((entry) => entry.id)).toContain(
    "0205_upgrade_function_stage",
  );
  expect(
    await database.sql(`SELECT jsonb_agg(jsonb_build_array(r.rolname,
  has_table_privilege(r.rolname,'eb_private.upgrade_function_stage','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  has_function_privilege(r.rolname,'eb_private.fn_upgrade_function_stage_guard()','EXECUTE')) ORDER BY r.rolname)
FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','stage_probe')`),
  ).toBe(
    JSON.stringify(
      ["anon", "authenticated", "service_role", "stage_probe"].map((name) => [
        name,
        false,
        false,
      ]),
    ).replaceAll(",", ", "),
  );
  const row = (epoch: number) =>
    `INSERT INTO eb_private.upgrade_function_stage(epoch,stage) VALUES(${epoch},'{"intent":{"upgrade":{"epoch":${epoch}}}}')`;
  // No term is held yet.
  expect(await attempt(row(1))).toBe("EB_UPGRADE_STAGE_TERM");
  const term = (await acquire(first)).lease!;
  expect(term.epoch).toBe(1);
  // Only the lease's current epoch, and only while it is live.
  expect(await attempt(row(2))).toBe("EB_UPGRADE_STAGE_TERM");
  // 'committed' keeps the row.
  expect(await attempt(row(1))).toBe("committed");
  for (const [statement, message] of [
    ["DELETE FROM eb_private.upgrade_function_stage", "EB_UPGRADE_STAGE_FIXED"],
    ["TRUNCATE eb_private.upgrade_function_stage", "EB_UPGRADE_STAGE_FIXED"],
    [
      `UPDATE eb_private.upgrade_function_stage SET epoch=2, stage=jsonb_set(stage,'{intent,upgrade,epoch}','2')`,
      "EB_UPGRADE_STAGE_TERM",
    ],
  ] as const)
    expect(await attempt(statement)).toBe(message);
  await expire();
  expect(
    await attempt(
      `UPDATE eb_private.upgrade_function_stage SET stage=stage||'{"changed":true}'`,
    ),
  ).toBe("EB_UPGRADE_STAGE_TERM");
  // Once a later term holds the lease, an earlier record cannot be moved into it, which would
  // erase the earlier term's record while passing the lease and record checks.
  expect((await acquire(second)).lease!.epoch).toBe(2);
  expect(
    await attempt(
      `UPDATE eb_private.upgrade_function_stage SET epoch=2, stage=jsonb_set(stage,'{intent,upgrade,epoch}','2') WHERE epoch=1`,
    ),
  ).toBe("EB_UPGRADE_STAGE_TERM");
  // Each check is reached with the guard disabled, since the guard runs first.
  for (const [values, check] of [
    [
      `0,'{"intent":{"upgrade":{"epoch":0}}}'`,
      "ck_upgrade_function_stage_epoch",
    ],
    [`5,'[]'`, "ck_upgrade_function_stage_record"],
    [
      `5,'{"intent":{"upgrade":{"epoch":6}}}'`,
      "ck_upgrade_function_stage_term",
    ],
    [`5,'{}'`, "ck_upgrade_function_stage_term"],
  ])
    expect(
      await attempt(
        `ALTER TABLE eb_private.upgrade_function_stage DISABLE TRIGGER tr_upgrade_function_stage_change; INSERT INTO eb_private.upgrade_function_stage(epoch,stage) VALUES(${values})`,
      ),
    ).toContain(check);
  expect(
    await database.sql(
      "SELECT count(*) FROM pg_trigger WHERE tgrelid='eb_private.upgrade_function_stage'::regclass AND tgenabled='O'",
    ),
  ).toBe("2");
});

it("stages a complete set through the bridge in its term, reads it back as the read-only role, and leaves setup's record alone", async () => {
  const creation = await stageCreation();
  await acquire(first);
  const value = policy(),
    target = upgradeIntent();
  expect(await readStage(1)).toBeNull();
  let current = prepare(target);
  expect(await write(value.prepareRequest(target, credential))).toEqual([
    { committed: true },
  ]);
  for (const { service } of hostedFunctionCatalog) {
    const claim = dispatch(current, service);
    await write(value.claimRequest(current, service, credential));
    const next = observe(claim, receipt(service));
    await write(value.observeRequest(claim, receipt(service), credential));
    current = next;
  }
  await write(value.claimPublicationRequest(current, credential));
  current = publish(current);
  expect(await stored()).toEqual({ "1": plain(current) });
  expect(await readStage(1)).toEqual(current);
  expect(await readStage(2)).toBeNull();
  expect(JSON.stringify(await stored())).not.toContain(first);
  // A stale prior record is a conflict, and an exact replay of a committed transition too.
  expect(await refusal(value.prepareRequest(target, credential))).toBe(
    "EB_PROVISIONING_STAGE_CONFLICT",
  );
  // A prior record that was stored once but has since been replaced is a conflict too.
  expect(
    await refusal(value.claimRequest(prepare(target), "images", credential)),
  ).toBe("EB_PROVISIONING_STAGE_CONFLICT");
  expect(await stored()).toEqual({ "1": plain(current) });
  expect(await setupStage()).toBe(creation);
  expect(JSON.stringify(await readStage(1))).toContain(" & <x>");
});

it("refuses a write from no term, another holder, an expired term or an earlier one after a takeover", async () => {
  const target = upgradeIntent();
  expect(await refusal(policy().prepareRequest(target, credential))).toBe(
    "EB_UPGRADE_LEASE_LOST",
  );
  await acquire(first);
  // The lease is live at this epoch, so only the fence can refuse another holder.
  expect(await refusal(policy(second).prepareRequest(target, credential))).toBe(
    "EB_UPGRADE_LEASE_LOST",
  );
  await write(policy().prepareRequest(target, credential));
  await expire();
  expect(
    await refusal(policy().claimRequest(prepare(target), "images", credential)),
  ).toBe("EB_UPGRADE_LEASE_LOST");
  const takeover = (await acquire(second)).lease!;
  expect(takeover.epoch).toBe(2);
  expect(
    await refusal(policy().claimRequest(prepare(target), "images", credential)),
  ).toBe("EB_UPGRADE_LEASE_LOST");
  // The new term writes its own record and the earlier one is left as it was.
  const next = upgradeIntent(2);
  await write(policy(second).prepareRequest(next, credential));
  expect(await stored()).toEqual({
    "1": plain(prepare(target)),
    "2": plain(prepare(next)),
  });
});

it("refuses a record of another term, origin, history or release, and a replaced intent", async () => {
  await acquire(first);
  const target = upgradeIntent(),
    request = policy().prepareRequest(target, credential);
  for (const [change, message] of [
    [
      (value: Sent) => (value.next.intent.upgrade.epoch = 2),
      "EB_PROVISIONING_STAGE_TERM",
    ],
    [
      (value: Sent) => (value.next.intent.originId = holder(9)),
      "EB_PROVISIONING_ORIGIN_MISMATCH",
    ],
    [
      (value: Sent) => (value.next.intent.project.name = "another"),
      "EB_PROVISIONING_ORIGIN_MISMATCH",
    ],
    [
      (value: Sent) => (value.next.intent.setup.buildId = "f".repeat(64)),
      "EB_PROVISIONING_ORIGIN_MISMATCH",
    ],
    [(value: Sent) => value.ledger.pop(), "EB_PROVISIONING_LEDGER_MISMATCH"],
    [
      (value: Sent) => (value.ledger[0]!.checksum = "f".repeat(64)),
      "EB_PROVISIONING_LEDGER_MISMATCH",
    ],
  ] as const)
    expect(await refusal(request, change)).toBe(message);
  for (const release of [
    from({ ordinal: 2 }),
    from({ buildId: "c".repeat(64) }),
    from({ migrationCount: hostedCount - 1 }),
    from({ functionFingerprint: "f".repeat(64) }),
  ])
    expect(
      await refusal(
        policy().prepareRequest(upgradeIntent(1, release), credential),
      ),
    ).toBe("EB_PROVISIONING_RELEASE_MISMATCH");
  // A later ledger row is the active release, not the first.
  await database.sql(
    `INSERT INTO eb_private.release_ledger(ordinal,build_id,migration_count,function_fingerprint) VALUES(2,'${"c".repeat(64)}',${hostedCount},'${"e".repeat(64)}')`,
  );
  expect(await refusal(request)).toBe("EB_PROVISIONING_RELEASE_MISMATCH");
  const later = upgradeIntent(1, from({ ordinal: 2, buildId: "c".repeat(64) }));
  await write(policy().prepareRequest(later, credential));
  // A transition must keep the term's intent.
  expect(
    await refusal(
      policy().claimRequest(prepare(later), "images", credential),
      (value: Sent) => (value.next.intent.deploymentId = holder(8)),
    ),
  ).toBe("EB_PROVISIONING_STAGE_TERM");
  expect(await stored()).toEqual({ "1": plain(prepare(later)) });
});

it("rechecks the setup origin and the hosted installation at the write", async () => {
  await acquire(first);
  const request = policy().prepareRequest(upgradeIntent(), credential);
  for (const [change, message] of [
    [
      "UPDATE eb_setup.origin SET created_at=created_at+interval '1 millisecond'",
      "EB_PROVISIONING_ORIGIN_MISMATCH",
    ],
    [
      "UPDATE eb_setup.origin SET intent=NULL,project=NULL",
      "EB_PROVISIONING_ORIGIN_MISMATCH",
    ],
    [
      "UPDATE eb_private.installation SET mode='local'",
      "EB_PROVISIONING_LEDGER_MISMATCH",
    ],
  ] as const)
    expect(
      await attempt(
        `${change}; PERFORM eb_setup.apply_migrations(${quote(parts(request)[0])},${quote(parts(request)[1])}::jsonb); RAISE EXCEPTION 'committed'`,
      ),
    ).toBe(message);
  expect(await stored()).toEqual({});
});

it("holds any change to the lease behind a stage write that skipped the fence, until it commits", async () => {
  const term = (await acquire(first)).lease!;
  await database.sql("CREATE TABLE public.stage_gate(open boolean)");
  const order: string[] = [];
  // A privileged writer that takes neither the migration lock nor the fence.
  const running = database
    .sql(
      `\\set QUIET on
BEGIN;
INSERT INTO eb_private.upgrade_function_stage(epoch,stage) VALUES(${term.epoch},'{"intent":{"upgrade":{"epoch":${term.epoch}}}}');
DO $gate$ BEGIN
  FOR attempt IN 1..600 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM public.stage_gate);
    PERFORM pg_catalog.pg_sleep(0.05);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.stage_gate) THEN RAISE EXCEPTION 'gate never opened'; END IF;
END $gate$;
COMMIT;`,
    )
    .then((output) => {
      order.push("write");
      return output;
    });
  const until = async (statement: string) => {
    for (let probe = 0; (await database.sql(statement)) !== "1"; probe++)
      expect(probe).toBeLessThan(200);
  };
  await until(
    "SELECT count(*) FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND state='active' AND query LIKE '%public.stage_gate%'",
  );
  // Ending the term must wait for the write, so the record cannot change after a later term starts.
  const ending = expire().then(() => order.push("expire"));
  await until(
    "SELECT count(*) FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock'",
  );
  expect(order).toEqual([]);
  await database.sql("INSERT INTO public.stage_gate VALUES(true)");
  await Promise.all([running, ending]);
  expect(order.sort()).toEqual(["expire", "write"]);
  expect((await acquire(second)).lease).toEqual({
    holder: second,
    epoch: term.epoch + 1,
  });
  expect(
    await attempt(
      `UPDATE eb_private.upgrade_function_stage SET stage=stage||'{"changed":true}'`,
    ),
  ).toBe("EB_UPGRADE_STAGE_TERM");
  expect(Object.keys(await stored())).toEqual([String(term.epoch)]);
});

it("lets one of two concurrent identical writes commit, and holds a takeover until a write in the term commits", async () => {
  const term = (await acquire(first)).lease!,
    target = upgradeIntent(),
    request = policy().prepareRequest(target, credential);
  const results = await Promise.all([refusal(request), refusal(request)]);
  expect(results.sort()).toEqual([
    "EB_PROVISIONING_STAGE_CONFLICT",
    "committed",
  ]);
  // A write's transaction keeps the migration lock and the lease row until it commits. It waits on a
  // gate the test opens only once the takeover is seen waiting, then lets its own term expire.
  await database.sql("CREATE TABLE public.stage_gate(open boolean)");
  const [query, raw] = parts(
    policy().claimRequest(prepare(target), "images", credential),
  );
  const order: string[] = [];
  const running = database
    .sql(
      `\\set QUIET on
BEGIN;
PREPARE held(text,jsonb) AS SELECT eb_setup.apply_migrations($1::text,$2::jsonb);
EXECUTE held(${quote(query)},${quote(raw)});
DO $gate$ BEGIN
  FOR attempt IN 1..600 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM public.stage_gate);
    PERFORM pg_catalog.pg_sleep(0.05);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.stage_gate) THEN RAISE EXCEPTION 'gate never opened'; END IF;
END $gate$;
UPDATE eb_private.upgrade_lease SET expires_at=acquired_at+interval '1 microsecond' WHERE singleton;
COMMIT;`,
    )
    .then((output) => {
      order.push("write");
      return output;
    });
  const until = async (statement: string) => {
    for (let probe = 0; (await database.sql(statement)) !== "1"; probe++)
      expect(probe).toBeLessThan(200);
  };
  const lock =
    "locktype='advisory' AND classid=(736298104171::bigint>>32)::oid AND objid=(736298104171::bigint&4294967295)::oid AND objsubid=1";
  await until(
    `SELECT count(*) FROM pg_locks WHERE ${lock} AND granted AND pid<>pg_backend_pid()`,
  );
  const takeover = acquire(second).then((value) => {
    order.push("takeover");
    return value;
  });
  await until(`SELECT count(*) FROM pg_locks WHERE ${lock} AND NOT granted`);
  expect(order).toEqual([]);
  await database.sql("INSERT INTO public.stage_gate VALUES(true)");
  await running;
  // The takeover was seen waiting before the gate opened, and the write still committed in its
  // own term; which client process exits first afterwards is not ordered.
  expect((await takeover).lease).toEqual({
    holder: second,
    epoch: term.epoch + 1,
  });
  expect(order.sort()).toEqual(["takeover", "write"]);
  const claimed = dispatch(prepare(target), "images");
  expect(await stored()).toEqual({ "1": plain(claimed) });
  expect(
    await refusal(
      policy().observeRequest(claimed, receipt("images"), credential),
    ),
  ).toBe("EB_UPGRADE_LEASE_LOST");
});

it("reads a group without the table as unavailable", async () => {
  await database.sql(
    "ALTER TABLE eb_private.upgrade_function_stage RENAME TO upgrade_function_stage_hidden",
  );
  const request = policy().readRequest(claimed, record, credential, 1),
    body = bodySchema.parse(JSON.parse(request.body));
  expect(await read(body.query, body.parameters, "stage_reader")).toEqual([
    { present: false, stage: null },
  ]);
  await expect(readStage(1)).rejects.toThrow("capability_unavailable");
});
