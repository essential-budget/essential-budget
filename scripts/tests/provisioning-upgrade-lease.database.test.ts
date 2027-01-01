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
import { createProvisioningUpgradeLease } from "../../packages/platform/src/provisioning-upgrade-lease.js";
import {
  record,
  intent,
  project,
  credential,
  currentProject,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { readMigrations } from "../database-inputs.js";

// Real PostgreSQL 17 with the complete hosted build: the lease table's own guards, every lease
// operation through the setup bridge, the fence as an upgrade step calls it, concurrent sessions,
// and the status read as a separate read-only role.
let database: DisposableDatabase;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const requestSchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const bindingSchema = z.tuple([z.string(), z.string()]);
const full = readMigrations(process.cwd());
const earlier = {
  manifest: {
    ...full.manifest,
    // The last release before the lease: every migration ahead of the one that creates it.
    migrations: full.manifest.migrations.slice(
      0,
      full.manifest.migrations.findIndex(
        (entry) => entry.id === "0204_upgrade_lease",
      ),
    ),
  },
  sources: full.sources,
};
const holder = (suffix: number) =>
  "00000000-0000-4000-8000-" + suffix.toString(16).padStart(12, "0");
const first = holder(1),
  second = holder(2);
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
const reference = record.project.reference;
const lease = () => createProvisioningUpgradeLease({}, effects);
const acquire = (value: string) =>
  lease().acquire(reference, value, credential, signal());
const renew = (term: { holder: string; epoch: number }) =>
  lease().renew(reference, term, credential, signal());
const release = (term: { holder: string; epoch: number }) =>
  lease().release(reference, term, credential, signal());
const observe = () => {
  readRole = "lease_reader";
  return lease().read(reference, credential, signal());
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
const row = async () =>
  JSON.parse(
    await database.sql(
      "SELECT to_jsonb(l) - 'acquired_at' - 'expires_at' || jsonb_build_object('timed', acquired_at IS NOT NULL AND expires_at IS NOT NULL) FROM eb_private.upgrade_lease l",
    ),
  ) as unknown;
// Moves the current term's expiry into the past, since the test cannot wait ten minutes.
const expire = () =>
  database.sql(
    "UPDATE eb_private.upgrade_lease SET expires_at=acquired_at+interval '1 microsecond' WHERE singleton",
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
// An upgrade database step as 13.1 will write one: the migration lock, then the fence, here with
// SQL arguments so a test can pass NULL.
const fence = (holderSql: string, epochSql: string) =>
  attempt(
    `PERFORM pg_catalog.pg_advisory_xact_lock(736298104171::bigint); PERFORM eb_private.fn_require_upgrade_lease(${holderSql},${epochSql})`,
  );
const step = (term: { holder: string; epoch: number }) =>
  fence(`'${term.holder}'::uuid`, String(term.epoch));
// The migration lock's key as pg_locks shows it.
const migrationLock =
  "locktype='advisory' AND classid=(736298104171::bigint>>32)::oid AND objid=(736298104171::bigint&4294967295)::oid AND objsubid=1";

beforeEach(async () => {
  writes = 0;
  readRole = null;
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql(`ALTER ROLE service_role BYPASSRLS;
CREATE ROLE lease_reader NOLOGIN NOBYPASSRLS; GRANT pg_read_all_data TO lease_reader;
CREATE ROLE lease_probe NOLOGIN;`);
  await database.sql(provisioningOriginInitializer);
  const claimed = await original();
  await database.sql(`PREPARE claim(uuid,jsonb,jsonb) AS ${provisioningOriginClaim};
EXECUTE claim(${quote(claimed.originId)},${quote(JSON.stringify(intent))},${quote(JSON.stringify(project))});`);
});
afterEach(async () => {
  if (database) await database.dispose();
});

it("creates one private, free lease whose epoch only a new term advances and no client role can use", async () => {
  await apply(full);
  expect(full.manifest.migrations.map((entry) => entry.id)).toContain(
    "0204_upgrade_lease",
  );
  const functions = [
    "fn_upgrade_lease_guard()",
    "fn_acquire_upgrade_lease(uuid)",
    "fn_renew_upgrade_lease(uuid,bigint)",
    "fn_release_upgrade_lease(uuid,bigint)",
    "fn_require_upgrade_lease(uuid,bigint)",
  ];
  expect(
    await database.sql(`SELECT jsonb_agg(jsonb_build_array(r.rolname,
  has_table_privilege(r.rolname,'eb_private.upgrade_lease','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  ${functions.map((value) => `has_function_privilege(r.rolname,'eb_private.${value}','EXECUTE')`).join(",")}) ORDER BY r.rolname)
FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','lease_probe')`),
  ).toBe(
    JSON.stringify(
      ["anon", "authenticated", "lease_probe", "service_role"].map((name) => [
        name,
        false,
        false,
        false,
        false,
        false,
        false,
      ]),
    ).replaceAll(",", ", "),
  );
  expect(await row()).toEqual({
    singleton: true,
    epoch: 0,
    holder: null,
    timed: false,
  });
  const term = `'${first}'::uuid,clock_timestamp(),clock_timestamp()+interval '1 minute'`;
  for (const [statement, refusal] of [
    [
      "INSERT INTO eb_private.upgrade_lease(singleton,epoch) VALUES(true,0)",
      "EB_UPGRADE_LEASE_FIXED",
    ],
    ["DELETE FROM eb_private.upgrade_lease", "EB_UPGRADE_LEASE_FIXED"],
    ["TRUNCATE eb_private.upgrade_lease", "EB_UPGRADE_LEASE_FIXED"],
    ["UPDATE eb_private.upgrade_lease SET epoch=1", "EB_UPGRADE_LEASE_EPOCH"],
    ["UPDATE eb_private.upgrade_lease SET epoch=-1", "EB_UPGRADE_LEASE_EPOCH"],
    [
      `UPDATE eb_private.upgrade_lease SET (epoch,holder,acquired_at,expires_at)=(2,${term})`,
      "EB_UPGRADE_LEASE_EPOCH",
    ],
    [
      `UPDATE eb_private.upgrade_lease SET (holder,acquired_at,expires_at)=(${term})`,
      "EB_UPGRADE_LEASE_EPOCH",
    ],
  ] as const)
    expect(await attempt(statement)).toBe(refusal);
  // Each check is reached with the guard disabled, since the guard runs first.
  for (const [change, check] of [
    ["epoch=-1", "ck_upgrade_lease_epoch"],
    [`holder='${first}'::uuid`, "ck_upgrade_lease_term"],
    [
      `(holder,acquired_at,expires_at)=('${first}'::uuid,clock_timestamp(),clock_timestamp())`,
      "ck_upgrade_lease_term",
    ],
    [`(holder,acquired_at,expires_at)=(${term})`, "ck_upgrade_lease_term"],
    ["singleton=false", "ck_upgrade_lease_singleton"],
  ])
    expect(
      await attempt(
        `ALTER TABLE eb_private.upgrade_lease DISABLE TRIGGER tr_upgrade_lease_change; UPDATE eb_private.upgrade_lease SET ${change}`,
      ),
    ).toContain(check);
  expect(
    await database.sql(
      "SELECT count(*) FROM pg_trigger WHERE tgrelid='eb_private.upgrade_lease'::regclass AND tgenabled='O'",
    ),
  ).toBe("2");
  for (const call of [
    "fn_acquire_upgrade_lease(NULL)",
    `fn_renew_upgrade_lease('${first}'::uuid,NULL)`,
    "fn_renew_upgrade_lease(NULL,1)",
    `fn_release_upgrade_lease(NULL,1)`,
    `fn_release_upgrade_lease('${first}'::uuid,NULL)`,
  ])
    expect(await attempt(`PERFORM eb_private.${call}`)).toBe(
      "EB_UPGRADE_LEASE_HOLDER",
    );
  expect(await step({ holder: first, epoch: 0 })).toBe("EB_UPGRADE_LEASE_LOST");
  expect(await row()).toEqual({
    singleton: true,
    epoch: 0,
    holder: null,
    timed: false,
  });
});

it("acquires a ten-minute term, replays it, refuses another holder, renews, fences and releases", async () => {
  await apply(full);
  expect(await observe()).toEqual({
    status: "free",
    epoch: 0,
    expiresAt: null,
  });
  const acquired = await acquire(first);
  expect(acquired).toEqual({
    status: "acquired",
    lease: { holder: first, epoch: 1 },
    expiresAt: expect.any(String),
  });
  expect(
    await database.sql(
      "SELECT expires_at-acquired_at=interval '10 minutes' FROM eb_private.upgrade_lease",
    ),
  ).toBe("t");
  const term = acquired.lease!;
  // A lost reply is resolved by asking again: the same term, unchanged.
  const sent = writes;
  expect(await acquire(first)).toEqual({ ...acquired, status: "held" });
  expect(writes - sent).toBe(1);
  expect(await acquire(second)).toEqual({
    status: "busy",
    lease: null,
    expiresAt: acquired.expiresAt,
  });
  expect(await observe()).toEqual({
    status: "held",
    epoch: 1,
    expiresAt: acquired.expiresAt,
  });
  const renewed = await renew(term);
  expect(renewed).toEqual({
    status: "renewed",
    lease: term,
    expiresAt: expect.any(String),
  });
  // Renewal counts ten minutes from now, so it strictly extends the term.
  expect(
    await database.sql(
      "SELECT expires_at-acquired_at>interval '10 minutes' FROM eb_private.upgrade_lease",
    ),
  ).toBe("t");
  expect(Date.parse(renewed.expiresAt!)).toBeGreaterThanOrEqual(
    Date.parse(acquired.expiresAt),
  );
  expect(await renew({ holder: second, epoch: 1 })).toEqual({
    status: "lost",
    lease: null,
    expiresAt: null,
  });
  expect(await step(term)).toBe("committed");
  // The fence runs only inside the migration lock, which every lease write takes first.
  for (const lock of ["", "PERFORM pg_catalog.pg_advisory_xact_lock(1);"])
    expect(
      await attempt(
        `${lock} PERFORM eb_private.fn_require_upgrade_lease('${first}'::uuid,1)`,
      ),
    ).toBe("EB_UPGRADE_LEASE_ORDER");
  for (const [holderSql, epochSql] of [
    ["NULL", "1"],
    [`'${first}'::uuid`, "NULL"],
  ] as const)
    expect(await fence(holderSql, epochSql)).toBe("EB_UPGRADE_LEASE_LOST");
  // Within a held term the guard keeps the holder and acquisition time, and the epoch never falls.
  for (const change of [
    `holder='${second}'::uuid`,
    "acquired_at=acquired_at-interval '1 second'",
    "(epoch,holder,acquired_at,expires_at)=(0,NULL,NULL,NULL)",
  ])
    expect(await attempt(`UPDATE eb_private.upgrade_lease SET ${change}`)).toBe(
      "EB_UPGRADE_LEASE_EPOCH",
    );
  expect(await step({ holder: second, epoch: 1 })).toBe(
    "EB_UPGRADE_LEASE_LOST",
  );
  expect(await step({ holder: first, epoch: 2 })).toBe("EB_UPGRADE_LEASE_LOST");
  expect(await release({ holder: second, epoch: 1 })).toEqual({
    status: "lost",
  });
  expect(await row()).toEqual({
    singleton: true,
    epoch: 1,
    holder: first,
    timed: true,
  });
  expect(await release(term)).toEqual({ status: "released" });
  expect(await observe()).toEqual({
    status: "free",
    epoch: 1,
    expiresAt: null,
  });
  expect(await release(term)).toEqual({ status: "released" });
  expect(await renew(term)).toEqual({
    status: "lost",
    lease: null,
    expiresAt: null,
  });
  expect(await step(term)).toBe("EB_UPGRADE_LEASE_LOST");
  expect(await acquire(second)).toEqual({
    status: "acquired",
    lease: { holder: second, epoch: 2 },
    expiresAt: expect.any(String),
  });
});

it("lets a new term take over an expired lease and fences every later step of the old term", async () => {
  await apply(full);
  const old = (await acquire(first)).lease!;
  await expire();
  expect(await observe()).toEqual({
    status: "expired",
    epoch: 1,
    expiresAt: expect.any(String),
  });
  expect(await step(old)).toBe("EB_UPGRADE_LEASE_LOST");
  expect(await renew(old)).toEqual({
    status: "lost",
    lease: null,
    expiresAt: null,
  });
  const taken = (await acquire(second)).lease!;
  expect(taken).toEqual({ holder: second, epoch: 2 });
  expect(await step(old)).toBe("EB_UPGRADE_LEASE_LOST");
  expect(await release(old)).toEqual({ status: "lost" });
  expect(await row()).toEqual({
    singleton: true,
    epoch: 2,
    holder: second,
    timed: true,
  });
  expect(await step(taken)).toBe("committed");
  // The same holder after its own term expired starts a new term, and its old steps fail too.
  await expire();
  expect((await acquire(second)).lease).toEqual({ holder: second, epoch: 3 });
  expect(await step(taken)).toBe("EB_UPGRADE_LEASE_LOST");
  // The right holder with an earlier term can neither renew nor release the current one.
  expect(await renew(taken)).toEqual({
    status: "lost",
    lease: null,
    expiresAt: null,
  });
  expect(await release(taken)).toEqual({ status: "lost" });
  expect(await row()).toEqual({
    singleton: true,
    epoch: 3,
    holder: second,
    timed: true,
  });
  expect(await step({ holder: second, epoch: 3 })).toBe("committed");
  // A holder whose own term expired untaken can still release it, keeping the epoch.
  await expire();
  expect(await release({ holder: second, epoch: 3 })).toEqual({
    status: "released",
  });
  expect(await row()).toEqual({
    singleton: true,
    epoch: 3,
    holder: null,
    timed: false,
  });
});

it("lets exactly one of two concurrent holders win, and holds a takeover behind a step that passed the fence", async () => {
  await apply(full);
  // The bridge takes the migration lock first, so the two requests run one after the other and the
  // second always sees the first's committed term.
  for (let round = 0; round < 5; round++) {
    const results = await Promise.all([
      acquire(holder(10 + round)),
      acquire(holder(20 + round)),
    ]);
    expect(results.map((value) => value.status).sort()).toEqual([
      "acquired",
      "busy",
    ]);
    const winner = results.find((value) => value.status === "acquired")!;
    expect(winner.lease!.epoch).toBe(round + 1);
    expect(await release(winner.lease!)).toEqual({ status: "released" });
  }
  const old = (await acquire(first)).lease!;
  // A step holds the migration lock from before its fence until it commits, so a takeover, whose
  // bridge takes that lock first, waits behind it. The step waits on a gate the test opens only
  // once the takeover is seen waiting, then lets its own term expire and commits.
  await database.sql("CREATE TABLE public.lease_gate(open boolean)");
  const order: string[] = [];
  const running = database
    .sql(
      `\\set QUIET on
BEGIN;
SELECT pg_catalog.pg_advisory_xact_lock(736298104171::bigint);
SELECT eb_private.fn_require_upgrade_lease('${old.holder}'::uuid,${old.epoch});
DO $gate$ BEGIN
  FOR attempt IN 1..600 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM public.lease_gate);
    PERFORM pg_catalog.pg_sleep(0.05);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.lease_gate) THEN RAISE EXCEPTION 'gate never opened'; END IF;
END $gate$;
UPDATE eb_private.upgrade_lease SET expires_at=acquired_at+interval '1 microsecond' WHERE singleton;
SELECT 'finished=' || pg_catalog.clock_timestamp();
COMMIT;`,
    )
    .then((output) => {
      order.push("step");
      return output;
    });
  const until = async (query: string) => {
    for (let probe = 0; (await database.sql(query)) !== "1"; probe++)
      expect(probe).toBeLessThan(200);
  };
  await until(
    `SELECT count(*) FROM pg_locks WHERE ${migrationLock} AND granted AND pid<>pg_backend_pid()`,
  );
  const takeover = acquire(second).then((value) => {
    order.push("takeover");
    return value;
  });
  await until(
    `SELECT count(*) FROM pg_locks WHERE ${migrationLock} AND NOT granted`,
  );
  expect(order).toEqual([]);
  // The fence also holds the row itself, so even a write that skips the migration lock waits.
  expect(
    await attempt(
      "PERFORM pg_catalog.set_config('lock_timeout','200ms',true); UPDATE eb_private.upgrade_lease SET expires_at=expires_at WHERE singleton",
    ),
  ).toBe("canceling statement due to lock timeout");
  await database.sql("INSERT INTO public.lease_gate VALUES(true)");
  const finished = /^finished=(.+)$/m.exec(await running)?.[1];
  expect(finished).toBeDefined();
  expect(old.epoch).toBe(6);
  expect((await takeover).lease).toEqual({
    holder: second,
    epoch: old.epoch + 1,
  });
  // The order comes from the database: the takeover stamps its term only after it holds the row,
  // so a term that starts after the step's last statement waited for the step to commit. The order
  // in which the two client processes report back is not evidence; either can exit first (D2074).
  expect(
    await database.sql(
      `SELECT acquired_at>${quote(finished!)}::timestamptz FROM eb_private.upgrade_lease WHERE singleton`,
    ),
  ).toBe("t");
  expect(await step(old)).toBe("EB_UPGRADE_LEASE_LOST");
  // Acquire decides on the row it has locked, never an older copy: a writer that skips the
  // migration lock starts a term and waits on a gate, and an acquisition behind it reports that
  // term busy once it commits instead of overwriting it.
  expect(await release({ holder: second, epoch: 7 })).toEqual({
    status: "released",
  });
  await database.sql("CREATE TABLE public.lease_gate_direct(open boolean)");
  const direct = database.sql(`\\set QUIET on
BEGIN;
UPDATE eb_private.upgrade_lease SET (epoch,holder,acquired_at,expires_at)=(epoch+1,'${holder(3)}'::uuid,clock_timestamp(),clock_timestamp()+interval '10 minutes') WHERE singleton;
DO $gate$ BEGIN
  FOR attempt IN 1..600 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM public.lease_gate_direct);
    PERFORM pg_catalog.pg_sleep(0.05);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.lease_gate_direct) THEN RAISE EXCEPTION 'gate never opened'; END IF;
END $gate$;
COMMIT;`);
  // The writer sleeps at its gate only after its update, so it holds the row from then on.
  await until(
    "SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep' AND pid<>pg_backend_pid()",
  );
  const behind = acquire(first);
  await until(
    "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND pid<>pg_backend_pid()",
  );
  await database.sql("INSERT INTO public.lease_gate_direct VALUES(true)");
  await direct;
  expect(await behind).toEqual({
    status: "busy",
    lease: null,
    expiresAt: expect.any(String),
  });
  expect(await row()).toEqual({
    singleton: true,
    epoch: 8,
    holder: holder(3),
    timed: true,
  });
}, 30_000);

it("reads a group without the lease table as unavailable and refuses to lease it", async () => {
  // A project with no migrations has no table either.
  expect(await observe()).toEqual({
    status: "unavailable",
    epoch: null,
    expiresAt: null,
  });
  await apply(earlier);
  expect(await observe()).toEqual({
    status: "unavailable",
    epoch: null,
    expiresAt: null,
  });
  const sent = writes;
  await expect(acquire(first)).rejects.toThrow(/^capability_unavailable$/);
  expect(writes - sent).toBe(1);
});
