import { createProvisioningFirstOwnerCoordinator } from "../../packages/platform/src/server/provisioning-first-owner-coordinator.js";
import { setTimeout } from "node:timers/promises";
import { beforeEach, afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  parseProvisioningOrigin,
  type ProvisioningOrigin,
} from "../../packages/core/src/hosted-provisioning-origin.js";
import { type RetiredProvisioningFirstOwner } from "../../packages/core/src/hosted-provisioning-first-owner-recovery.js";
import { type ProvisioningFirstOwnerRecord } from "../../packages/core/src/hosted-provisioning-first-owner.js";
import { createProvisioningFirstOwnerPolicy } from "../../packages/platform/src/server/provisioning-first-owner-policy.js";
import { createProvisioningFirstOwnerJournal } from "../../packages/platform/src/server/provisioning-first-owner-journal.js";
import {
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
  provisioningFirstOwnerFinalize,
  provisioningFirstOwnerHistoryRead,
  provisioningFirstOwnerHistoryList,
  provisioningFirstOwnerReplacementApply,
  provisioningFirstOwnerSelectionApply,
} from "../../packages/platform/src/server/provisioning-first-owner-sql.js";
import {
  provisioningOriginInitializer,
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../../packages/platform/src/provisioning-origin-sql.js";
import {
  firstOwnerIntent,
  firstOwnerReplacementIntent,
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
      : body.query === provisioningFirstOwnerHistoryRead
        ? "uuid,timestamptz,jsonb,jsonb,uuid"
        : body.query === provisioningFirstOwnerHistoryList
          ? "uuid,timestamptz,jsonb,jsonb,jsonb"
          : "text,jsonb";
  if (!body.read_only)
    expect([
      provisioningFirstOwnerApply,
      provisioningFirstOwnerReplacementApply,
      provisioningFirstOwnerSelectionApply,
    ]).toContain(body.query);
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
it("the real journal recovers lost preparation, claim and completion replies without another permit", async () => {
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
    const dispatched = (await read())!;
    await insertReservedAuth(dispatched);
    lose = "finalize";
    await expect(
      journal.finalize(
        origin,
        record,
        dispatched,
        credential,
        new AbortController().signal,
      ),
    ).rejects.toThrow("retry_later");
    lose = "";
    const completed = await journal.finalize(
      origin,
      record,
      dispatched,
      credential,
      new AbortController().signal,
    );
    expect(completed.provisionedAt).not.toBeNull();
    expect(completed).toEqual(await read());
    expect(writes).toBe(5);
  } finally {
    owner.abort();
  }
});
async function readyForFinalization() {
  const saved = (await claim(await prepare()))!;
  await insertReservedAuth(saved);
  return saved;
}
async function insertReservedAuth(saved: ProvisioningFirstOwnerRecord) {
  const metadata = {
    essential_budget_setup_owner: {
      requestId: saved.intent.requestId,
      originId: saved.intent.originId,
      instanceId: saved.instanceId,
    },
  };
  await database.sql(
    `INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) VALUES(${quote(saved.userId)},${quote(saved.intent.email)},CURRENT_TIMESTAMP,${quote(JSON.stringify(metadata))}::jsonb)`,
  );
}
async function finalize(previous: ProvisioningFirstOwnerRecord) {
  return policy.finalizeResult(
    previous,
    await execute(policy.finalizeRequest(origin, record, previous, credential)),
  );
}
it("finalizes the exact confirmed reserved Auth identity and recovers one historical receipt", async () => {
  const saved = await readyForFinalization(),
    completed = await finalize(saved);
  expect(completed.provisionedAt).not.toBeNull();
  expect(completed).toEqual(await read());
  expect(
    await database.sql(
      `SELECT role FROM public.instance_members WHERE user_id=${quote(saved.userId)}`,
    ),
  ).toBe("administrator");
  expect(await finalize(completed)).toEqual(completed);
  await expect(finalize(saved)).rejects.toThrow("recovery_required");
  expect(await prepare()).toEqual(completed);
});
it.each([
  ["missing marker", "UPDATE auth.users SET raw_app_meta_data='{}'"],
  [
    "wrong private marker",
    "UPDATE auth.users SET raw_app_meta_data=jsonb_set(raw_app_meta_data,'{essential_budget_setup_owner,requestId}','\"00000000-0000-4000-8000-000000000099\"')",
  ],
  [
    "editable user marker",
    "UPDATE auth.users SET raw_user_meta_data=raw_app_meta_data,raw_app_meta_data='{}'",
  ],
  [
    "different email",
    "UPDATE auth.users SET email='different@example.invalid'",
  ],
  ["unconfirmed email", "UPDATE auth.users SET email_confirmed_at=NULL"],
  [
    "banned account",
    "UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+interval '1 hour'",
  ],
  ["deleted account", "UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP"],
  ["disabled user", "UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP"],
  ["absent account", "DELETE FROM auth.users"],
] as const)(
  "refuses a new grant for %s without recording completion",
  async (_, change) => {
    const saved = await readyForFinalization();
    await database.sql(change);
    await expect(finalize(saved)).rejects.toThrow("recovery_required");
    expect((await read())!.provisionedAt).toBeNull();
    expect(
      await database.sql(
        "SELECT count(*) FROM public.instance_members WHERE role='administrator'",
      ),
    ).toBe("0");
  },
);
it("refuses an undispatched journal even when Auth metadata matches", async () => {
  const saved = await readyForFinalization();
  await database.sql(
    "UPDATE eb_setup.origin SET first_owner=jsonb_set(first_owner,'{dispatched}','false')",
  );
  await expect(finalize(saved)).rejects.toThrow("recovery_required");
  expect(
    await database.sql(
      "SELECT first_owner_id IS NULL FROM eb_private.identity_state",
    ),
  ).toBe("t");
});
it("existing completion survives demotion and later account deletion without another grant", async () => {
  const saved = await readyForFinalization(),
    completed = await finalize(saved);
  await database.sql(`INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000099');
 INSERT INTO public.instance_members(user_id,role) VALUES('00000000-0000-4000-8000-000000000099','administrator');
 UPDATE public.instance_members SET role='member' WHERE user_id=${quote(saved.userId)};`);
  expect(await finalize(completed)).toEqual(completed);
  expect(
    await database.sql(
      `SELECT role FROM public.instance_members WHERE user_id=${quote(saved.userId)}`,
    ),
  ).toBe("member");
  await database.sql(`DELETE FROM auth.users WHERE id=${quote(saved.userId)}`);
  expect(await finalize(completed)).toEqual(completed);
  expect(
    await database.sql(
      `SELECT count(*) FROM public.instance_members WHERE user_id=${quote(saved.userId)}`,
    ),
  ).toBe("0");
});
it("simultaneous finalizations commit one original timestamp and no replacement membership", async () => {
  const saved = await readyForFinalization(),
    results = await Promise.allSettled([finalize(saved), finalize(saved)]);
  expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(
    1,
  );
  const completed = (await read())!;
  expect(await finalize(completed)).toEqual(completed);
  expect(
    await database.sql(
      `SELECT count(*) FROM public.instance_members WHERE user_id=${quote(saved.userId)}`,
    ),
  ).toBe("1");
});
it("owner finalization rolls back the role and history if journal persistence fails", async () => {
  const saved = await readyForFinalization();
  await database.sql(`CREATE FUNCTION eb_setup.synthetic_fail_completion() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic completion failure';END$$;
 CREATE TRIGGER synthetic_fail_completion BEFORE UPDATE ON eb_setup.origin FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_fail_completion();`);
  await refused(
    policy.finalizeRequest(origin, record, saved, credential),
    "synthetic completion failure",
  );
  expect(
    await database.sql(
      "SELECT first_owner_id IS NULL FROM eb_private.identity_state",
    ),
  ).toBe("t");
  expect(
    await database.sql("SELECT count(*) FROM public.instance_members"),
  ).toBe("0");
  expect(await read()).toEqual(saved);
});
it("a false provisioning acknowledgment cannot produce a completed journal", async () => {
  const saved = await readyForFinalization();
  await database.sql(
    "CREATE OR REPLACE FUNCTION public.fn_provision_first_owner(target_user_id uuid) RETURNS uuid LANGUAGE sql AS $$SELECT target_user_id$$",
  );
  await refused(
    policy.finalizeRequest(origin, record, saved, credential),
    "EB_PROVISIONING_OWNER_UNCONFIRMED",
  );
  expect(await read()).toEqual(saved);
});
it.each(["origin", "ledger", "instance"] as const)(
  "finalization checks changed %s inside the transaction",
  async (kind) => {
    const saved = await readyForFinalization();
    if (kind === "origin")
      await database.sql(
        "UPDATE eb_setup.origin SET origin_id='00000000-0000-4000-8000-000000000099'",
      );
    else if (kind === "ledger")
      await database.sql(
        "UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1",
      );
    else
      await database.sql(
        "UPDATE eb_private.identity_state SET instance_id='00000000-0000-4000-8000-000000000099'",
      );
    if (kind === "instance")
      await expect(finalize(saved)).rejects.toThrow("recovery_required");
    else
      await refused(
        policy.finalizeRequest(origin, record, saved, credential),
        kind === "origin"
          ? "EB_PROVISIONING_ORIGIN_MISMATCH"
          : "EB_PROVISIONING_LEDGER_MISMATCH",
      );
    expect(
      await database.sql("SELECT count(*) FROM public.instance_members"),
    ).toBe("0");
  },
);
it("a false journal acknowledgment rolls back the initial role and owner identity", async () => {
  const saved = await readyForFinalization();
  await database.sql(`CREATE FUNCTION eb_setup.synthetic_wrong_completion() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.first_owner:=jsonb_set(NEW.first_owner,'{provisionedAt}','null');RETURN NEW;END$$;
 CREATE TRIGGER synthetic_wrong_completion BEFORE UPDATE ON eb_setup.origin FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_wrong_completion();`);
  await refused(
    policy.finalizeRequest(origin, record, saved, credential),
    "EB_PROVISIONING_OWNER_UNCONFIRMED",
  );
  expect(
    await database.sql(
      "SELECT first_owner_id IS NULL FROM eb_private.identity_state",
    ),
  ).toBe("t");
  expect(
    await database.sql("SELECT count(*) FROM public.instance_members"),
  ).toBe("0");
  expect(await read()).toEqual(saved);
});
it("another recorded first owner cannot be adopted by finalization", async () => {
  const saved = await readyForFinalization();
  await database.sql(
    "UPDATE eb_private.identity_state SET first_owner_id='00000000-0000-4000-8000-000000000099',provisioned_at=CURRENT_TIMESTAMP",
  );
  await expect(finalize(saved)).rejects.toThrow("recovery_required");
  expect(await read()).toEqual(saved);
});
it.each(["marker", "confirmation"] as const)(
  "serializes Auth %s changes with the final grant",
  async (kind) => {
    const saved = await readyForFinalization();
    let control: Promise<string> | undefined,
      attempt: Promise<unknown> | undefined;
    async function waitFor(query: string) {
      for (let n = 0; n < 100; n++) {
        if ((await database.sql(query)) === "1") return;
        await setTimeout(25);
      }
      throw new Error("Owner finalization serialization barrier timed out");
    }
    try {
      control =
        database.sql(`SET application_name='synthetic-owner-control';BEGIN;
   UPDATE auth.users SET ${kind === "marker" ? "raw_app_meta_data='{}'" : "email_confirmed_at=NULL"} WHERE id=${quote(saved.userId)};
   SELECT pg_sleep(4);COMMIT;`);
      await waitFor(
        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-owner-control' AND wait_event='PgSleep'",
      );
      const body = bodySchema.parse(
        JSON.parse(
          policy.finalizeRequest(origin, record, saved, credential).body,
        ),
      );
      attempt = database.sql(`\\set QUIET on
   SET application_name='synthetic-owner-finalize';BEGIN;
   PREPARE finalize_owner(text,jsonb) AS SELECT jsonb_agg(row) FROM (${body.query}) row;
   EXECUTE finalize_owner(${body.parameters.map(quote).join(",")});COMMIT;`);
      await waitFor(
        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-owner-finalize' AND wait_event_type='Lock'",
      );
      const [, result] = await Promise.all([control, attempt]);
      expect(JSON.parse(String(result))).toEqual([{ owner: null }]);
      expect(await read()).toEqual(saved);
      expect(
        await database.sql("SELECT count(*) FROM public.instance_members"),
      ).toBe("0");
    } finally {
      await Promise.allSettled(
        [control, attempt].filter((task) => task !== undefined),
      );
    }
  },
);
it.each(["lost replies", "changed Auth marker"] as const)(
  "the full first-owner coordinator preserves transactional identity after %s",
  async (scenario) => {
    const build = readMigrations(process.cwd()),
      lifetime = new AbortController();
    const createSchema = z.strictObject({
      id: z.uuid(),
      email: z.email(),
      password: z.string(),
      email_confirm: z.literal(true),
      app_metadata: z.record(z.string(), z.unknown()),
    });
    let authPosts = 0,
      authReads = 0,
      loseFinalization = true;
    const coordinator = createProvisioningFirstOwnerCoordinator(
      { buildId: intent.buildId, migrations: build.manifest },
      {},
      {
        async fetch(url, init) {
          let result: unknown, status: number;
          if (url.includes(".supabase.co/auth/v1/admin/users")) {
            if (init.method === "POST") {
              authPosts++;
              const input = createSchema.parse(JSON.parse(String(init.body)));
              await database.sql(
                `INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) VALUES(${quote(input.id)},${quote(input.email)},CURRENT_TIMESTAMP,${quote(JSON.stringify(input.app_metadata))}::jsonb)`,
              );
              const confirmed = {
                id: input.id,
                email: input.email,
                role: "authenticated",
                email_confirmed_at: "2026-11-17T12:00:01Z",
                app_metadata: input.app_metadata,
              };
              if (scenario === "lost replies")
                throw new Error("synthetic lost Auth commit reply");
              await database.sql(
                "UPDATE auth.users SET raw_app_meta_data='{}'",
              );
              result = confirmed;
              status = 200;
            } else {
              authReads++;
              const id = url.split("/").at(-1)!;
              expect(z.uuid().safeParse(id).success).toBe(true);
              result = JSON.parse(
                await database.sql(
                  `SELECT COALESCE((SELECT jsonb_build_object('id',id,'email',email,'role','authenticated','email_confirmed_at',email_confirmed_at,'app_metadata',raw_app_meta_data) FROM auth.users WHERE id=${quote(id)}),'null'::jsonb)`,
                ),
              );
              status = result === null ? 404 : 200;
              if (result === null) result = { code: "user_not_found" };
            }
          } else if (init.method === "GET") {
            status = 200;
            if (url.endsWith("/api-keys?reveal=true"))
              result = [
                {
                  name: "default",
                  type: "publishable",
                  api_key: "sb_publishable_" + "p".repeat(24),
                },
                {
                  name: "default",
                  type: "secret",
                  api_key: "sb_secret_" + "s".repeat(24),
                },
              ];
            else if (url.endsWith("/config/auth"))
              result = { disable_signup: true };
            else result = currentProject;
          } else {
            const body = bodySchema.parse(JSON.parse(String(init.body)));
            result = await execute({ body: JSON.stringify(body) });
            status = 201;
            if (
              scenario === "lost replies" &&
              loseFinalization &&
              body.parameters[0] === provisioningFirstOwnerFinalize
            )
              throw new Error("synthetic lost finalization reply");
          }
          const response = Response.json(result, { status });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      lifetime.signal,
    );
    try {
      await expect(
        coordinator.provision(
          origin,
          record,
          ownerIntent,
          credential,
          "Synthetic original password",
          new AbortController().signal,
        ),
      ).rejects.toThrow(
        scenario === "lost replies" ? "retry_later" : "recovery_required",
      );
      expect(authPosts).toBe(1);
      expect(await database.sql("SELECT count(*) FROM auth.users")).toBe("1");
      if (scenario === "lost replies") {
        loseFinalization = false;
        const completed = await coordinator.provision(
          origin,
          record,
          ownerIntent,
          credential,
          "A different synthetic password",
          new AbortController().signal,
        );
        expect(completed.passwordOutcome).toBe("unchanged");
        expect(completed.owner.provisionedAt).not.toBeNull();
        expect(completed.owner).toEqual(await read());
        expect(authPosts).toBe(1);
        expect(authReads).toBe(2);
        expect(
          await database.sql(
            "SELECT count(*) FROM public.instance_members WHERE role='administrator'",
          ),
        ).toBe("1");
      } else {
        expect((await read())!.provisionedAt).toBeNull();
        expect(
          await database.sql("SELECT count(*) FROM public.instance_members"),
        ).toBe("0");
      }
    } finally {
      lifetime.abort();
    }
  },
);
async function retiredAttempt(requestId = ownerIntent.requestId) {
  if (
    !policy.catalogResult(
      await execute(policy.historyCatalogRequest(origin, record, credential)),
    )
  )
    return null;
  return policy.historyResult(
    origin,
    record,
    requestId,
    await execute(policy.historyRequest(origin, record, requestId, credential)),
  );
}
async function replaceOwner(
  previous: ProvisioningFirstOwnerRecord,
  nextIntent = firstOwnerReplacementIntent(ownerIntent),
) {
  return policy.replacementResult(
    previous,
    nextIntent,
    await execute(
      policy.replacementRequest(
        origin,
        record,
        previous,
        nextIntent,
        credential,
      ),
    ),
  );
}
it("explicit replacement archives an unconfirmed attempt and reserves one different server identity", async () => {
  const old = (await claim(await prepare()))!;
  expect(await retiredAttempt()).toBeNull();
  const replacement = await replaceOwner(old);
  expect(replacement.retired.owner).toEqual(old);
  expect(replacement.current.userId).not.toBe(old.userId);
  expect(replacement.current.userId[14]).toBe("4");
  expect(replacement.current.instanceId).toBe(old.instanceId);
  expect(replacement.current.intent).toEqual(
    firstOwnerReplacementIntent(ownerIntent),
  );
  expect(replacement.current.dispatched).toBe(false);
  expect(replacement.current.provisionedAt).toBeNull();
  expect(replacement.current.createdAt).toBe(replacement.retired.retiredAt);
  expect(await read()).toEqual(replacement.current);
  expect(await retiredAttempt()).toEqual(replacement.retired);
  expect(await replaceOwner(old)).toEqual(replacement);
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("1");
  expect(await database.sql("SELECT count(*) FROM auth.users")).toBe("0");
});
it("an undispatched intent can be deliberately corrected without clearing its original record", async () => {
  const old = await prepare(),
    replacement = await replaceOwner(old);
  expect(replacement.retired.owner.dispatched).toBe(false);
  expect(await retiredAttempt()).toEqual(replacement.retired);
});
it("identical concurrent replacements recover one archive and one new reservation", async () => {
  const old = (await claim(await prepare()))!,
    values = await Promise.all([replaceOwner(old), replaceOwner(old)]);
  expect(values[0]).toEqual(values[1]);
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("1");
});
it("different concurrent replacement intents cannot both replace the original", async () => {
  const old = (await claim(await prepare()))!,
    other = {
      ...firstOwnerReplacementIntent(ownerIntent),
      requestId: "00000000-0000-4000-8000-000000000019",
      email: "other@example.invalid",
    };
  const results = await Promise.allSettled([
    replaceOwner(old),
    replaceOwner(old, other),
  ]);
  expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(
    1,
  );
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("1");
});
it("late old Auth creation and finalization cannot grant the retired identity", async () => {
  const initial = await prepare(),
    old = (await claim(initial))!,
    replacement = await replaceOwner(old);
  await insertReservedAuth(old);
  await expect(finalize(old)).rejects.toThrow("recovery_required");
  expect(await claim(initial)).toBeNull();
  expect(await read()).toEqual(replacement.current);
  const current = (await claim(replacement.current))!;
  await insertReservedAuth(current);
  const complete = await finalize(current);
  expect(complete.userId).toBe(replacement.current.userId);
  expect(
    await database.sql(
      `SELECT count(*) FROM public.instance_members WHERE user_id=${quote(old.userId)}`,
    ),
  ).toBe("0");
  expect(await retiredAttempt()).toEqual(replacement.retired);
});
it("an existing original Auth account requires original recovery instead of replacement", async () => {
  const old = await readyForFinalization();
  await expect(replaceOwner(old)).rejects.toThrow("recovery_required");
  expect(await read()).toEqual(old);
  expect(await retiredAttempt()).toBeNull();
});
it.each(["first owner", "administrator"] as const)(
  "recorded %s prevents a replacement reservation",
  async (kind) => {
    const old = (await claim(await prepare()))!;
    if (kind === "first owner")
      await database.sql(
        `UPDATE eb_private.identity_state SET first_owner_id=${quote(old.userId)},provisioned_at=CURRENT_TIMESTAMP`,
      );
    else
      await database.sql(
        "INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000099');INSERT INTO public.instance_members(user_id,role) VALUES('00000000-0000-4000-8000-000000000099','administrator')",
      );
    await expect(replaceOwner(old)).rejects.toThrow("recovery_required");
    expect(await read()).toEqual(old);
    expect(await retiredAttempt()).toBeNull();
  },
);
it("archive reads distinguish missing requests from corrupt stored JSON null", async () => {
  const old = await prepare(),
    replacement = await replaceOwner(old);
  expect(
    await retiredAttempt("00000000-0000-4000-8000-000000000099"),
  ).toBeNull();
  await database.sql(
    "UPDATE eb_setup.first_owner_history SET record='null'::jsonb",
  );
  await expect(retiredAttempt()).rejects.toThrow("capability_unavailable");
  await expect(replaceOwner(old)).rejects.toThrow("recovery_required");
  expect(await read()).toEqual(replacement.current);
});
it("missing archival evidence cannot allocate another identity on replacement replay", async () => {
  const old = await prepare(),
    replacement = await replaceOwner(old);
  await database.sql("DELETE FROM eb_setup.first_owner_history");
  await expect(replaceOwner(old)).rejects.toThrow("recovery_required");
  expect(await read()).toEqual(replacement.current);
});
it("an already retired request UUID cannot be reused for a new reservation", async () => {
  const old = await prepare(),
    replacement = await replaceOwner(old);
  await expect(replaceOwner(replacement.current, ownerIntent)).rejects.toThrow(
    "recovery_required",
  );
  expect(await read()).toEqual(replacement.current);
  expect(await retiredAttempt()).toEqual(replacement.retired);
});
it("wrong existing history shape is refused without rewriting current progress", async () => {
  const old = await prepare();
  await database.sql(
    "CREATE TABLE eb_setup.first_owner_history(request_id uuid PRIMARY KEY,record text NOT NULL)",
  );
  await expect(retiredAttempt()).rejects.toThrow("capability_unavailable");
  await refused(
    policy.replacementRequest(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(ownerIntent),
      credential,
    ),
    "EB_PROVISIONING_OWNER_HISTORY_SCHEMA",
  );
  expect(await read()).toEqual(old);
});
it("a false current-record acknowledgment rolls back archive creation and reservation", async () => {
  const old = await prepare();
  await database.sql(
    `CREATE FUNCTION eb_setup.synthetic_refuse_replacement() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN OLD;END$$;CREATE TRIGGER synthetic_refuse_replacement BEFORE UPDATE ON eb_setup.origin FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_refuse_replacement();`,
  );
  await refused(
    policy.replacementRequest(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(ownerIntent),
      credential,
    ),
    "EB_PROVISIONING_OWNER_REPLACEMENT_UNCONFIRMED",
  );
  expect(await read()).toEqual(old);
  expect(await retiredAttempt()).toBeNull();
  expect(
    await database.sql(
      "SELECT to_regclass('eb_setup.first_owner_history') IS NULL",
    ),
  ).toBe("t");
});
it("a false archive acknowledgment preserves both earlier history and current reservation", async () => {
  const old = await prepare(),
    replacement = await replaceOwner(old),
    third = {
      ...firstOwnerReplacementIntent(ownerIntent),
      requestId: "00000000-0000-4000-8000-000000000019",
    };
  await database.sql(
    `CREATE FUNCTION eb_setup.synthetic_wrong_archive() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.record:='null'::jsonb;RETURN NEW;END$$;CREATE TRIGGER synthetic_wrong_archive BEFORE INSERT ON eb_setup.first_owner_history FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_wrong_archive();`,
  );
  await refused(
    policy.replacementRequest(
      origin,
      record,
      replacement.current,
      third,
      credential,
    ),
    "EB_PROVISIONING_OWNER_REPLACEMENT_UNCONFIRMED",
  );
  expect(await read()).toEqual(replacement.current);
  expect(await retiredAttempt()).toEqual(replacement.retired);
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("1");
});
it.each(["origin", "ledger", "instance"] as const)(
  "replacement guards changed %s inside its transaction",
  async (kind) => {
    const old = await prepare();
    if (kind === "origin")
      await database.sql(
        "UPDATE eb_setup.origin SET origin_id='00000000-0000-4000-8000-000000000099'",
      );
    else if (kind === "ledger")
      await database.sql(
        "UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1",
      );
    else
      await database.sql(
        "UPDATE eb_private.identity_state SET instance_id='00000000-0000-4000-8000-000000000099'",
      );
    if (kind === "instance")
      await expect(replaceOwner(old)).rejects.toThrow("recovery_required");
    else
      await refused(
        policy.replacementRequest(
          origin,
          record,
          old,
          firstOwnerReplacementIntent(ownerIntent),
          credential,
        ),
        kind === "origin"
          ? "EB_PROVISIONING_ORIGIN_MISMATCH"
          : "EB_PROVISIONING_LEDGER_MISMATCH",
      );
    expect(
      await database.sql(`SELECT first_owner->>'userId' FROM eb_setup.origin`),
    ).toBe(old.userId);
  },
);
it("retired history remains private to setup authority", async () => {
  await replaceOwner(await prepare());
  for (const role of ["anon", "authenticated", "service_role"])
    expect(
      await database.sql(
        `SELECT has_any_column_privilege('${role}','eb_setup.first_owner_history','SELECT,INSERT,UPDATE,REFERENCES')`,
      ),
    ).toBe("f");
});
it("the actual journal resumes a lost replacement reply without another reservation", async () => {
  const old = (await claim(await prepare()))!,
    build = readMigrations(process.cwd()),
    lifetime = new AbortController();
  let lose = true,
    writes = 0;
  const journal = createProvisioningFirstOwnerJournal(
    { buildId: intent.buildId, migrations: build.manifest },
    {},
    {
      async fetch(url, init) {
        let value: unknown, status: number;
        if (init.method === "GET") {
          value = currentProject;
          status = 200;
        } else {
          const body = bodySchema.parse(JSON.parse(String(init.body)));
          value = await execute({ body: JSON.stringify(body) });
          status = 201;
          if (body.query === provisioningFirstOwnerReplacementApply) {
            writes++;
            if (lose) throw new Error("synthetic lost replacement reply");
          }
        }
        const response = Response.json(value, { status });
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    },
    lifetime.signal,
  );
  try {
    await expect(
      journal.replace(
        origin,
        record,
        old,
        firstOwnerReplacementIntent(ownerIntent),
        credential,
        new AbortController().signal,
      ),
    ).rejects.toThrow("retry_later");
    const saved = await read();
    lose = false;
    const replacement = await journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(ownerIntent),
      credential,
      new AbortController().signal,
    );
    expect(replacement.current).toEqual(saved);
    expect(
      await journal.readAttempt(
        origin,
        record,
        old.intent.requestId,
        credential,
        new AbortController().signal,
      ),
    ).toEqual(replacement.retired);
    expect(
      await journal.history(
        origin,
        record,
        null,
        credential,
        new AbortController().signal,
      ),
    ).toEqual({ entries: [replacement.retired], nextCursor: null });
    expect(writes).toBe(2);
    expect(
      await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
    ).toBe("1");
  } finally {
    lifetime.abort();
  }
});
it("replacement replay observes later completed new-owner history without another reservation", async () => {
  const old = await prepare(),
    replacement = await replaceOwner(old),
    current = (await claim(replacement.current))!;
  await insertReservedAuth(current);
  const completed = await finalize(current);
  const replay = await replaceOwner(old);
  expect(replay.retired).toEqual(replacement.retired);
  expect(replay.current).toEqual(completed);
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("1");
});
it("replacement waits for an in-flight original Auth insertion and then refuses retirement", async () => {
  const old = (await claim(await prepare()))!;
  let control: Promise<string> | undefined,
    attempt: Promise<string> | undefined;
  async function waitFor(query: string) {
    for (let n = 0; n < 100; n++) {
      if ((await database.sql(query)) === "1") return;
      await setTimeout(25);
    }
    throw new Error("Owner replacement serialization barrier timed out");
  }
  try {
    control = database.sql(
      `SET application_name='synthetic-owner-insert-control';BEGIN;INSERT INTO auth.users(id,email) VALUES(${quote(old.userId)},${quote(old.intent.email)});SELECT pg_sleep(4);COMMIT;`,
    );
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-owner-insert-control' AND wait_event='PgSleep'",
    );
    const body = bodySchema.parse(
      JSON.parse(
        policy.replacementRequest(
          origin,
          record,
          old,
          firstOwnerReplacementIntent(ownerIntent),
          credential,
        ).body,
      ),
    );
    attempt = database.sql(`\\set QUIET on
   SET application_name='synthetic-owner-replace';BEGIN;
   PREPARE replace_owner(text,jsonb) AS SELECT jsonb_agg(row) FROM (${body.query}) row;
   EXECUTE replace_owner(${body.parameters.map(quote).join(",")});COMMIT;`);
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-owner-replace' AND wait_event_type='Lock'",
    );
    const [, result] = await Promise.all([control, attempt]);
    expect(JSON.parse(result)).toEqual([{ replacement: null }]);
    expect(await read()).toEqual(old);
    expect(await retiredAttempt()).toBeNull();
  } finally {
    await Promise.allSettled(
      [control, attempt].filter((task) => task !== undefined),
    );
  }
});
async function historyPage(cursor: unknown = null) {
  return policy.historyPageResult(
    origin,
    record,
    cursor,
    await execute(
      policy.historyPageRequest(origin, record, cursor, credential),
    ),
  );
}
it("actual history pages use bounded stable timestamp/UUID keysets without repeating older entries", async () => {
  const replacement = await replaceOwner(await prepare()),
    base = replacement.retired;
  const rows = Array.from({ length: 31 }, (_, index) => ({
    ...base,
    owner: {
      ...base.owner,
      intent: {
        ...base.owner.intent,
        requestId:
          "00000000-0000-4000-8000-" + String(100 + index).padStart(12, "0"),
      },
      userId:
        "00000000-0000-4000-8000-" + String(200 + index).padStart(12, "0"),
    },
  }));
  await database.sql(
    "INSERT INTO eb_setup.first_owner_history(request_id,record) VALUES " +
      rows
        .map(
          (row) =>
            `(${quote(row.owner.intent.requestId)},${quote(JSON.stringify(row))}::jsonb)`,
        )
        .join(","),
  );
  const first = await historyPage();
  expect(first.entries).toEqual([...rows].reverse().slice(0, 30));
  expect(first.nextCursor).toEqual({
    retiredAt: base.retiredAt,
    requestId: rows[1]!.owner.intent.requestId,
  });
  const added = {
    ...rows[0]!,
    owner: {
      ...rows[0]!.owner,
      intent: {
        ...rows[0]!.owner.intent,
        requestId: "00000000-0000-4000-8000-000000000999",
      },
    },
  };
  await database.sql(
    `INSERT INTO eb_setup.first_owner_history VALUES(${quote(added.owner.intent.requestId)},${quote(JSON.stringify(added))}::jsonb)`,
  );
  const second = await historyPage(first.nextCursor);
  expect(second).toEqual({ entries: [rows[0], base], nextCursor: null });
  expect((await historyPage()).entries[0]).toEqual(added);
  expect(
    await historyPage({
      retiredAt: base.retiredAt,
      requestId: base.owner.intent.requestId,
    }),
  ).toEqual({ entries: [], nextCursor: null });
});
it("history pages refuse a record whose request identity differs from its table key", async () => {
  await replaceOwner(await prepare());
  await database.sql(
    `UPDATE eb_setup.first_owner_history SET record=jsonb_set(record,'{owner,intent,requestId}','"00000000-0000-4000-8000-000000000099"')`,
  );
  await expect(historyPage()).rejects.toThrow("duplicate_request_mismatch");
});
it("history pages retain corrupt JSON-null evidence instead of silently skipping it", async () => {
  await replaceOwner(await prepare());
  await database.sql(
    "UPDATE eb_setup.first_owner_history SET record='null'::jsonb",
  );
  await expect(historyPage()).rejects.toThrow("capability_unavailable");
  expect(
    await database.sql(
      "SELECT record='null'::jsonb FROM eb_setup.first_owner_history",
    ),
  ).toBe("t");
});
it.each(["original", "instance"] as const)(
  "history enumeration refuses a changed %s",
  async (kind) => {
    await replaceOwner(await prepare());
    await database.sql(
      kind === "original"
        ? "UPDATE eb_setup.origin SET origin_id='00000000-0000-4000-8000-000000000099'"
        : "UPDATE eb_private.identity_state SET instance_id='00000000-0000-4000-8000-000000000099'",
    );
    await expect(historyPage()).rejects.toThrow("duplicate_request_mismatch");
  },
);

async function selectionSetup() {
  const old = (await claim(await prepare()))!,
    replacement = await replaceOwner(old);
  await insertReservedAuth(old);
  return { current: replacement.current, selected: replacement.retired };
}
async function selectOwner(
  previous: ProvisioningFirstOwnerRecord,
  selected: RetiredProvisioningFirstOwner,
) {
  return policy.selectionResult(
    previous,
    selected,
    await execute(
      policy.selectionRequest(origin, record, previous, selected, credential),
    ),
  );
}
async function archivedOwner(requestId: string) {
  return policy.historyResult(
    origin,
    record,
    requestId,
    await execute(policy.historyRequest(origin, record, requestId, credential)),
  );
}
async function unchangedSelection(
  current: ProvisioningFirstOwnerRecord,
  selected: RetiredProvisioningFirstOwner,
) {
  expect(await read()).toEqual(current);
  expect(await archivedOwner(selected.owner.intent.requestId)).toEqual(
    selected,
  );
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("1");
  expect(
    await database.sql("SELECT count(*) FROM public.instance_members"),
  ).toBe("0");
}
it("completes a deliberately selected late original while preserving both Auth accounts, passwords and archives", async () => {
  const setup = await selectionSetup(),
    current = (await claim(setup.current))!,
    selected = setup.selected;
  await insertReservedAuth(current);
  await database.sql(
    "UPDATE auth.users SET encrypted_password='synthetic-unchanged-password'",
  );
  const completed = await selectOwner(current, selected);
  expect(completed.selected).toEqual(selected);
  expect(completed.retired.owner).toEqual(current);
  expect(completed.current).toEqual({
    ...selected.owner,
    provisionedAt: completed.current.provisionedAt,
  });
  expect(completed.current.provisionedAt).not.toBeNull();
  expect(await read()).toEqual(completed.current);
  expect(await archivedOwner(selected.owner.intent.requestId)).toEqual(
    selected,
  );
  expect(await archivedOwner(current.intent.requestId)).toEqual(
    completed.retired,
  );
  expect(
    await database.sql(
      "SELECT count(*) FROM auth.users WHERE encrypted_password='synthetic-unchanged-password'",
    ),
  ).toBe("2");
  expect(
    await database.sql(
      "SELECT user_id FROM public.instance_members WHERE role='administrator'",
    ),
  ).toBe(selected.owner.userId);
  expect(await selectOwner(current, selected)).toEqual(completed);
  await expect(finalize(current)).rejects.toThrow("recovery_required");
});
it.each([
  ["missing account", "DELETE FROM auth.users"],
  ["wrong email", "UPDATE auth.users SET email='foreign@example.invalid'"],
  ["missing marker", "UPDATE auth.users SET raw_app_meta_data='{}'"],
  ["unconfirmed email", "UPDATE auth.users SET email_confirmed_at=NULL"],
  ["deleted account", "UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP"],
  [
    "banned account",
    "UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+interval '1 hour'",
  ],
  [
    "disabled projection",
    "UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP",
  ],
])(
  "selected completion refuses %s without archiving current progress",
  async (_name, sql) => {
    const { current, selected } = await selectionSetup();
    await database.sql(sql!);
    await expect(selectOwner(current, selected)).rejects.toThrow(
      "recovery_required",
    );
    await unchangedSelection(current, selected);
  },
);
it.each(["retirement time", "dispatch", "missing", "corrupt"] as const)(
  "selected completion refuses changed archive %s inside the transaction",
  async (kind) => {
    const { current, selected } = await selectionSetup();
    const sql =
      kind === "retirement time"
        ? "UPDATE eb_setup.first_owner_history SET record=jsonb_set(record,'{retiredAt}','\"2026-11-17T12:00:04.000Z\"')"
        : kind === "dispatch"
          ? "UPDATE eb_setup.first_owner_history SET record=jsonb_set(record,'{owner,dispatched}','false')"
          : kind === "missing"
            ? "DELETE FROM eb_setup.first_owner_history"
            : "UPDATE eb_setup.first_owner_history SET record='null'::jsonb";
    await database.sql(sql);
    await expect(selectOwner(current, selected)).rejects.toThrow(
      "recovery_required",
    );
    expect(await read()).toEqual(current);
    expect(
      await database.sql("SELECT count(*) FROM public.instance_members"),
    ).toBe("0");
  },
);
it("concurrent identical selections converge on one completion and unchanged archives", async () => {
  const { current, selected } = await selectionSetup();
  const results = await Promise.all([
    selectOwner(current, selected),
    selectOwner(current, selected),
  ]);
  expect(results[0]).toEqual(results[1]);
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("2");
  expect(
    await database.sql("SELECT count(*) FROM public.instance_members"),
  ).toBe("1");
});
it("competing different prior selections grant only the first committed identity", async () => {
  const { current: second, selected: first } = await selectionSetup(),
    claimed = (await claim(second))!,
    thirdIntent = {
      ...second.intent,
      requestId: "00000000-0000-4000-8000-000000000088",
      email: "third@example.invalid",
    },
    replacement = await replaceOwner(claimed, thirdIntent);
  await insertReservedAuth(claimed);
  const results = await Promise.allSettled([
    selectOwner(replacement.current, first),
    selectOwner(replacement.current, replacement.retired),
  ]);
  expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(
    1,
  );
  expect(results.filter((value) => value.status === "rejected")).toHaveLength(
    1,
  );
  expect(
    await database.sql("SELECT count(*) FROM public.instance_members"),
  ).toBe("1");
  expect(
    await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
  ).toBe("3");
  expect(await archivedOwner(first.owner.intent.requestId)).toEqual(first);
  expect(await archivedOwner(claimed.intent.requestId)).toEqual(
    replacement.retired,
  );
});
it.each(["demotion", "deletion"] as const)(
  "selection replay after owner %s does not restore membership",
  async (kind) => {
    const { current, selected } = await selectionSetup(),
      completed = await selectOwner(current, selected);
    await database.sql(
      "INSERT INTO auth.users(id,email) VALUES('00000000-0000-4000-8000-000000000099','successor@example.invalid');INSERT INTO public.instance_members(user_id,role) VALUES('00000000-0000-4000-8000-000000000099','administrator');",
    );
    await database.sql(
      kind === "demotion"
        ? `UPDATE public.instance_members SET role='member' WHERE user_id=${quote(selected.owner.userId)}`
        : `DELETE FROM auth.users WHERE id=${quote(selected.owner.userId)}`,
    );
    expect(await selectOwner(current, selected)).toEqual(completed);
    expect(
      await database.sql(
        `SELECT count(*) FROM public.instance_members WHERE user_id=${quote(selected.owner.userId)} AND role='administrator'`,
      ),
    ).toBe("0");
  },
);
it("a historical selected first owner can be recorded without granting a second role", async () => {
  const { current, selected } = await selectionSetup();
  await database.sql(`SELECT public.fn_provision_first_owner(${quote(selected.owner.userId)});
INSERT INTO auth.users(id,email) VALUES('00000000-0000-4000-8000-000000000099','successor@example.invalid');
INSERT INTO public.instance_members(user_id,role) VALUES('00000000-0000-4000-8000-000000000099','administrator');
UPDATE public.instance_members SET role='member' WHERE user_id=${quote(selected.owner.userId)};`);
  expect(
    (await selectOwner(current, selected)).current.provisionedAt,
  ).not.toBeNull();
  expect(
    await database.sql(
      `SELECT role FROM public.instance_members WHERE user_id=${quote(selected.owner.userId)}`,
    ),
  ).toBe("member");
});
it("another completed first owner freezes prior-attempt selection", async () => {
  const { current, selected } = await selectionSetup();
  await database.sql(
    "UPDATE eb_private.identity_state SET first_owner_id='00000000-0000-4000-8000-000000000099',provisioned_at=CURRENT_TIMESTAMP",
  );
  await expect(selectOwner(current, selected)).rejects.toThrow(
    "recovery_required",
  );
  await unchangedSelection(current, selected);
});
it("a newer current dispatch makes a stale selection CAS fail without discarding its evidence", async () => {
  const { current, selected } = await selectionSetup(),
    claimed = (await claim(current))!;
  await expect(selectOwner(current, selected)).rejects.toThrow(
    "recovery_required",
  );
  await unchangedSelection(claimed, selected);
});
it.each(["origin", "ledger", "instance"] as const)(
  "selection rechecks changed %s transactionally",
  async (kind) => {
    const { current, selected } = await selectionSetup();
    await database.sql(
      kind === "origin"
        ? "UPDATE eb_setup.origin SET origin_id='00000000-0000-4000-8000-000000000099'"
        : kind === "ledger"
          ? "UPDATE eb_private.schema_migrations SET checksum=repeat('c',64) WHERE ordinal=1"
          : "UPDATE eb_private.identity_state SET instance_id='00000000-0000-4000-8000-000000000099'",
    );
    if (kind === "instance")
      await expect(selectOwner(current, selected)).rejects.toThrow(
        "recovery_required",
      );
    else
      await refused(
        policy.selectionRequest(origin, record, current, selected, credential),
        kind === "origin"
          ? "EB_PROVISIONING_ORIGIN_MISMATCH"
          : "EB_PROVISIONING_LEDGER_MISMATCH",
      );
    expect(
      await database.sql("SELECT count(*) FROM public.instance_members"),
    ).toBe("0");
    expect(
      await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
    ).toBe("1");
  },
);
it.each(["grant", "current", "archive", "selected archive"] as const)(
  "a false %s acknowledgment rolls back the entire selection",
  async (kind) => {
    const { current, selected } = await selectionSetup();
    const sql =
      kind === "grant"
        ? "CREATE OR REPLACE FUNCTION public.fn_provision_first_owner(target_user_id uuid) RETURNS uuid LANGUAGE sql AS $$SELECT target_user_id$$"
        : kind === "current"
          ? "CREATE FUNCTION eb_setup.synthetic_selection() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.first_owner:=OLD.first_owner;RETURN NEW;END$$;CREATE TRIGGER synthetic_selection BEFORE UPDATE ON eb_setup.origin FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_selection();"
          : kind === "archive"
            ? "CREATE FUNCTION eb_setup.synthetic_selection() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.record:='null'::jsonb;RETURN NEW;END$$;CREATE TRIGGER synthetic_selection BEFORE INSERT ON eb_setup.first_owner_history FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_selection();"
            : `CREATE FUNCTION eb_setup.synthetic_selection() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE eb_setup.first_owner_history SET record=jsonb_set(record,'{retiredAt}','"2026-11-17T12:00:04.000Z"') WHERE request_id=${quote(selected.owner.intent.requestId)};RETURN NEW;END$$;CREATE TRIGGER synthetic_selection BEFORE INSERT ON eb_setup.first_owner_history FOR EACH ROW EXECUTE FUNCTION eb_setup.synthetic_selection();`;
    await database.sql(sql);
    await refused(
      policy.selectionRequest(origin, record, current, selected, credential),
      kind === "grant" || kind === "current"
        ? "EB_PROVISIONING_OWNER_UNCONFIRMED"
        : "EB_PROVISIONING_OWNER_SELECTION_UNCONFIRMED",
    );
    await unchangedSelection(current, selected);
    expect(
      await database.sql(
        "SELECT first_owner_id IS NULL FROM eb_private.identity_state",
      ),
    ).toBe("t");
  },
);
it("the actual journal recovers a lost selected-completion reply without creating another account or grant", async () => {
  const { current, selected } = await selectionSetup(),
    build = readMigrations(process.cwd()),
    lifetime = new AbortController();
  let lose = true,
    writes = 0;
  const journal = createProvisioningFirstOwnerJournal(
    { buildId: intent.buildId, migrations: build.manifest },
    {},
    {
      async fetch(url, init) {
        let value: unknown, status: number;
        if (init.method === "GET") {
          value = currentProject;
          status = 200;
        } else {
          const body = bodySchema.parse(JSON.parse(String(init.body)));
          value = await execute({ body: JSON.stringify(body) });
          status = 201;
          if (body.query === provisioningFirstOwnerSelectionApply) {
            writes++;
            if (lose) throw new Error("synthetic lost selection reply");
          }
        }
        const response = Response.json(value, { status });
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    },
    lifetime.signal,
  );
  try {
    await expect(
      journal.completeAttempt(
        origin,
        record,
        current,
        selected,
        credential,
        new AbortController().signal,
      ),
    ).rejects.toThrow("retry_later");
    lose = false;
    const completed = await journal.completeAttempt(
      origin,
      record,
      current,
      selected,
      credential,
      new AbortController().signal,
    );
    expect(completed.current).toEqual(await read());
    expect(completed.selected).toEqual(selected);
    expect(writes).toBe(2);
    expect(await database.sql("SELECT count(*) FROM auth.users")).toBe("1");
    expect(
      await database.sql("SELECT count(*) FROM public.instance_members"),
    ).toBe("1");
    expect(
      await database.sql("SELECT count(*) FROM eb_setup.first_owner_history"),
    ).toBe("2");
  } finally {
    lifetime.abort();
  }
});
it("selected completion serializes a concurrent private Auth marker change before granting access", async () => {
  const { current, selected } = await selectionSetup();
  let control: Promise<string> | undefined,
    attempt: Promise<string> | undefined;
  async function waitFor(query: string) {
    for (let n = 0; n < 100; n++) {
      if ((await database.sql(query)) === "1") return;
      await setTimeout(25);
    }
    throw new Error("Owner selection serialization barrier timed out");
  }
  try {
    control =
      database.sql(`SET application_name='synthetic-selection-control';BEGIN;
UPDATE auth.users SET raw_app_meta_data='{}' WHERE id=${quote(selected.owner.userId)};
SELECT pg_sleep(4);COMMIT;`);
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-selection-control' AND wait_event='PgSleep'",
    );
    const body = bodySchema.parse(
      JSON.parse(
        policy.selectionRequest(origin, record, current, selected, credential)
          .body,
      ),
    );
    attempt = database.sql(`\\set QUIET on
SET application_name='synthetic-selection-grant';BEGIN;
PREPARE select_owner(text,jsonb) AS SELECT jsonb_agg(row) FROM (${body.query}) row;
EXECUTE select_owner(${body.parameters.map(quote).join(",")});COMMIT;`);
    await waitFor(
      "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='synthetic-selection-grant' AND wait_event_type='Lock'",
    );
    const [, response] = await Promise.all([control, attempt]);
    expect(JSON.parse(String(response))).toEqual([{ selection: null }]);
    await unchangedSelection(current, selected);
  } finally {
    await Promise.allSettled(
      [control, attempt].filter((task) => task !== undefined),
    );
  }
});
it("selection refuses an incompatible private history table without changing the active reservation", async () => {
  const { current, selected } = await selectionSetup();
  await database.sql(
    "ALTER TABLE eb_setup.first_owner_history ADD COLUMN incompatible text",
  );
  await refused(
    policy.selectionRequest(origin, record, current, selected, credential),
    "EB_PROVISIONING_OWNER_HISTORY_SCHEMA",
  );
  expect(await read()).toEqual(current);
  expect(
    await database.sql("SELECT count(*) FROM public.instance_members"),
  ).toBe("0");
});
