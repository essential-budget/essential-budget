import { beforeEach, afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  parseProvisioningOrigin,
  type ProvisioningOrigin,
} from "../../packages/core/src/hosted-provisioning-origin.js";
import { type ProvisioningFirstOwnerRecord } from "../../packages/core/src/hosted-provisioning-first-owner.js";
import { createProvisioningFirstOwnerPolicy } from "../../packages/platform/src/server/provisioning-first-owner-policy.js";
import { createProvisioningFirstOwnerJournal } from "../../packages/platform/src/server/provisioning-first-owner-journal.js";
import {
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
} from "../../packages/platform/src/server/provisioning-first-owner-sql.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import {
  firstOwnerIntent,
  record,
  credential,
  intent,
  currentProject,
} from "../../packages/platform/tests/provisioning-first-owner-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
let database: DisposableDatabase,
  origin: ProvisioningOrigin,
  ownerIntent: ReturnType<typeof firstOwnerIntent>,
  policy: ReturnType<typeof createProvisioningFirstOwnerPolicy>;
beforeEach(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  await database.sql("ALTER ROLE service_role BYPASSRLS");
  await database.sql(provisioningOriginInitializer);
  const initial = parseProvisioningOrigin(
    JSON.parse(
      await database.sql(
        `SELECT jsonb_agg(row) FROM (${provisioningOriginRead}) row`,
      ),
    ),
  );
  origin = parseProvisioningOrigin(
    JSON.parse(
      await database.sql(`\\set QUIET on
 PREPARE owner_original(uuid,jsonb,jsonb) AS WITH claimed AS (${provisioningOriginClaim}) SELECT jsonb_agg(row) FROM claimed row;
 EXECUTE owner_original(${[initial.originId, JSON.stringify(record.intent), JSON.stringify(record.project)].map(quote).join(",")});`),
    ),
  );
  const build = readMigrations(process.cwd());
  await database.sql(
    migrationTransaction(build.manifest, "hosted", build.sources),
  );
  policy = createProvisioningFirstOwnerPolicy({
    buildId: intent.buildId,
    migrations: build.manifest,
  });
  ownerIntent = firstOwnerIntent(origin);
});
afterEach(async () => {
  if (database) await database.dispose();
});
async function execute(request: { body: string }): Promise<unknown> {
  const body = bodySchema.parse(JSON.parse(request.body));
  if (body.parameters.length === 0)
    return JSON.parse(
      await database.sql(
        `\\set QUIET on
BEGIN READ ONLY; SELECT COALESCE(jsonb_agg(row),'[]'::jsonb) FROM (${body.query}) row; COMMIT;`,
      ),
    );
  const types =
    body.query === provisioningFirstOwnerRead
      ? "uuid,timestamptz,jsonb,jsonb"
      : "text,jsonb";
  if (!body.read_only) expect(body.query).toBe(provisioningFirstOwnerApply);
  return JSON.parse(
    await database.sql(`\\set QUIET on
 ${body.read_only ? "BEGIN READ ONLY;" : "BEGIN;"}
 PREPARE owner_operation(${types}) AS SELECT COALESCE(jsonb_agg(row),'[]'::jsonb) FROM (${body.query}) row;
 EXECUTE owner_operation(${body.parameters.map(quote).join(",")}); COMMIT;`),
  );
}
async function read() {
  const exists = policy.catalogResult(
    await execute(policy.catalogRequest(origin, record, credential)),
  );
  return exists
    ? policy.readResult(
        origin,
        record,
        await execute(policy.readRequest(origin, record, credential)),
      )
    : null;
}
async function prepare(selected = ownerIntent) {
  return policy.prepareResult(
    origin,
    record,
    selected,
    await execute(policy.prepareRequest(origin, record, selected, credential)),
  );
}
async function claim(previous: ProvisioningFirstOwnerRecord) {
  return policy.claimResult(
    previous,
    await execute(policy.claimRequest(origin, record, previous, credential)),
  );
}
async function refused(request: { body: string }, code: string) {
  const body = bodySchema.parse(JSON.parse(request.body));
  expect(
    await database.sql(`\\set QUIET on
 CREATE FUNCTION pg_temp.owner_refusal(q text,b jsonb,expected text) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $refusal$
 BEGIN BEGIN PERFORM eb_setup.apply_migrations(q,b);EXCEPTION WHEN OTHERS THEN
 IF SQLERRM=expected THEN RETURN true;END IF;RAISE EXCEPTION 'Unexpected owner journal refusal';END;
 RAISE EXCEPTION 'Expected owner journal refusal';END $refusal$;
 PREPARE owner_refusal(text,jsonb,text) AS SELECT pg_temp.owner_refusal($1,$2,$3);
 EXECUTE owner_refusal(${[...body.parameters, code].map(quote).join(",")});`),
  ).toBe("t");
}
it("adds protected owner progress after the unchanged bounded initializer and reserves one server UUID", async () => {
  expect(new TextEncoder().encode(provisioningOriginInitializer).length).toBe(
    1014,
  );
  expect(await read()).toBeNull();
  const saved = await prepare();
  expect(saved.intent).toEqual(ownerIntent);
  expect(saved.dispatched).toBe(false);
  expect(saved.provisionedAt).toBeNull();
  expect(saved.userId[14]).toBe("4");
  expect(saved.instanceId).toBe(
    await database.sql("SELECT instance_id FROM eb_private.identity_state"),
  );
  expect(await read()).toEqual(saved);
  expect(await prepare()).toEqual(saved);
  expect(await database.sql("SELECT count(*) FROM auth.users")).toBe("0");
});
it("two same-intent reservations converge without choosing two Auth identities", async () => {
  const [first, second] = await Promise.all([prepare(), prepare()]);
  expect(first).toEqual(second);
  expect(await read()).toEqual(first);
});
it("competing different intents preserve the first committed original", async () => {
  const other = {
    ...ownerIntent,
    requestId: "00000000-0000-4000-8000-000000000009",
    email: "different@example.invalid",
  };
  const results = await Promise.allSettled([prepare(), prepare(other)]);
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(
    1,
  );
  const saved = (await read())!;
  expect([ownerIntent.requestId, other.requestId]).toContain(
    saved.intent.requestId,
  );
});
it("only one concurrent compare-and-swap returns an Auth creation permit", async () => {
  const saved = await prepare(),
    results = await Promise.all([claim(saved), claim(saved)]);
  expect(results.filter((result) => result !== null)).toHaveLength(1);
  expect(results.filter((result) => result === null)).toHaveLength(1);
  expect((await read())!.dispatched).toBe(true);
});
it("stale preparation never clears a committed dispatch marker", async () => {
  const saved = await prepare(),
    claimed = await claim(saved);
  expect(await prepare()).toEqual(claimed);
  expect(await claim(saved)).toBeNull();
});
it("a preexisting Auth identity cannot be adopted as a new creation attempt", async () => {
  const saved = await prepare();
  await database.sql(
    `INSERT INTO auth.users(id,email) VALUES(${quote(saved.userId)},'existing@example.invalid')`,
  );
  expect(await claim(saved)).toBeNull();
  expect((await read())!.dispatched).toBe(false);
});
it("a recorded first owner blocks a new reservation", async () => {
  await database.sql(
    "UPDATE eb_private.identity_state SET first_owner_id='00000000-0000-4000-8000-000000000009',provisioned_at=CURRENT_TIMESTAMP",
  );
  await expect(prepare()).rejects.toThrow("recovery_required");
  expect(await read()).toBeNull();
});
it("synchronizes the same committed first-owner receipt without restoring a later demotion", async () => {
  const saved = await prepare(),
    claimed = (await claim(saved))!;
  await database.sql(`INSERT INTO auth.users(id,email) VALUES(${quote(saved.userId)},'owner@example.invalid'),('00000000-0000-4000-8000-000000000009','successor@example.invalid');
 SELECT public.fn_provision_first_owner(${quote(saved.userId)});
 INSERT INTO public.instance_members(user_id,role) VALUES('00000000-0000-4000-8000-000000000009','administrator');
 UPDATE public.instance_members SET role='member' WHERE user_id=${quote(saved.userId)};`);
  const observed = await prepare();
  expect(observed.provisionedAt).not.toBeNull();
  expect(observed.userId).toBe(claimed.userId);
  expect(observed.dispatched).toBe(true);
  expect(
    await database.sql(
      `SELECT role FROM public.instance_members WHERE user_id=${quote(saved.userId)}`,
    ),
  ).toBe("member");
  expect(await prepare()).toEqual(observed);
});
it("does not synchronize unclaimed account adoption into a creation receipt", async () => {
  const saved = await prepare();
  await database.sql(
    `INSERT INTO auth.users(id) VALUES(${quote(saved.userId)}); SELECT public.fn_provision_first_owner(${quote(saved.userId)});`,
  );
  await expect(prepare()).rejects.toThrow("recovery_required");
  expect((await read())!.dispatched).toBe(false);
});
it("another completed owner prevents a pending original from receiving an attempt", async () => {
  const saved = await prepare();
  await database.sql(
    "UPDATE eb_private.identity_state SET first_owner_id='00000000-0000-4000-8000-000000000009',provisioned_at=CURRENT_TIMESTAMP",
  );
  expect(await claim(saved)).toBeNull();
  await expect(prepare()).rejects.toThrow("recovery_required");
});
it("replacement of the current database instance refuses old reservation recovery", async () => {
  const saved = await prepare();
  await database.sql(
    "UPDATE eb_private.identity_state SET instance_id='00000000-0000-4000-8000-000000000009'",
  );
  await expect(read()).rejects.toThrow("duplicate_request_mismatch");
  expect(await claim(saved)).toBeNull();
  await expect(prepare()).rejects.toThrow("recovery_required");
});
it("corrupt JSON null is retained separately from absent SQL-null progress", async () => {
  await prepare();
  await database.sql("UPDATE eb_setup.origin SET first_owner='null'::jsonb");
  await expect(read()).rejects.toThrow("capability_unavailable");
  await expect(prepare()).rejects.toThrow("recovery_required");
  expect(
    await database.sql(
      "SELECT first_owner IS NOT NULL AND first_owner='null'::jsonb FROM eb_setup.origin",
    ),
  ).toBe("t");
});
it("wrong existing column shape is refused without rewriting the metadata", async () => {
  await database.sql("ALTER TABLE eb_setup.origin ADD COLUMN first_owner text");
  await expect(read()).rejects.toThrow("capability_unavailable");
  await refused(
    policy.prepareRequest(origin, record, ownerIntent, credential),
    "EB_PROVISIONING_OWNER_SCHEMA",
  );
});
it("changed original nonce is checked inside the transaction", async () => {
  const changed = {
      ...origin,
      originId: "00000000-0000-4000-8000-000000000009",
    },
    selected = { ...ownerIntent, originId: changed.originId };
  await refused(
    policy.prepareRequest(changed, record, selected, credential),
    "EB_PROVISIONING_ORIGIN_MISMATCH",
  );
  expect(await read()).toBeNull();
});
it.each(["ledger", "installation"] as const)(
  "changed %s prevents both preparation and claims",
  async (kind) => {
    const saved = await prepare();
    await database.sql(
      kind === "ledger"
        ? "UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1"
        : "UPDATE eb_private.installation SET mode='local'",
    );
    await refused(
      policy.prepareRequest(origin, record, ownerIntent, credential),
      "EB_PROVISIONING_LEDGER_MISMATCH",
    );
    await refused(
      policy.claimRequest(origin, record, saved, credential),
      "EB_PROVISIONING_LEDGER_MISMATCH",
    );
    expect((await read())!.dispatched).toBe(false);
  },
);
it("a failed progress write rolls back the whole reservation", async () => {
  await database.sql(`CREATE FUNCTION eb_setup.synthetic_fail() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic failure';END$$;
 CREATE TRIGGER synthetic_fail BEFORE UPDATE ON eb_setup.origin FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_fail();`);
  await refused(
    policy.prepareRequest(origin, record, ownerIntent, credential),
    "synthetic failure",
  );
  expect(await read()).toBeNull();
});
it("first-owner progress keeps the original stage and private client grants intact", async () => {
  await database.sql(
    `UPDATE eb_setup.origin SET stage='{"synthetic":"retained"}'::jsonb`,
  );
  await prepare();
  expect(
    await database.sql("SELECT stage->>'synthetic' FROM eb_setup.origin"),
  ).toBe("retained");
  for (const role of ["anon", "authenticated", "service_role"])
    expect(
      await database.sql(
        `SELECT has_any_column_privilege('${role}','eb_setup.origin','SELECT,INSERT,UPDATE,REFERENCES') OR has_function_privilege('${role}','eb_setup.apply_migrations(text,jsonb)','EXECUTE')`,
      ),
    ).toBe("f");
});
it("the real journal recovers lost committed preparation and claim replies without another permit", async () => {
  const build = readMigrations(process.cwd()),
    owner = new AbortController();
  let lose = "prepare",
    writes = 0;
  const journal = createProvisioningFirstOwnerJournal(
    { buildId: intent.buildId, migrations: build.manifest },
    {},
    {
      async fetch(url, init) {
        let result: unknown, status: number;
        if (init.method === "GET") {
          result = currentProject;
          status = 200;
        } else {
          const body = bodySchema.parse(JSON.parse(String(init.body)));
          result = await execute({ body: JSON.stringify(body) });
          status = 201;
          if (!body.read_only) {
            writes++;
            if (lose !== "") throw new Error("synthetic lost reply");
          }
        }
        const response = Response.json(result, { status });
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    },
    owner.signal,
  );
  try {
    await expect(
      journal.prepare(
        origin,
        record,
        ownerIntent,
        credential,
        new AbortController().signal,
      ),
    ).rejects.toThrow("retry_later");
    lose = "";
    const saved = await journal.prepare(
      origin,
      record,
      ownerIntent,
      credential,
      new AbortController().signal,
    );
    expect(saved).toEqual(await read());
    lose = "claim";
    await expect(
      journal.claim(
        origin,
        record,
        saved,
        credential,
        new AbortController().signal,
      ),
    ).rejects.toThrow("retry_later");
    lose = "";
    expect(
      await journal.claim(
        origin,
        record,
        saved,
        credential,
        new AbortController().signal,
      ),
    ).toBeNull();
    expect(writes).toBe(3);
    expect((await read())!.dispatched).toBe(true);
  } finally {
    owner.abort();
  }
});
