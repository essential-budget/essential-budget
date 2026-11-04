import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  account,
  auth,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";

const importId = id(30100),
  receiptId = id(30101),
  setId = id(30102),
  iconId = id(30103),
  imageId = id(30104);
const times = {
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const imports = (state = "committing") => ({
  id: importId,
  budget_id: budget,
  account_id: null,
  source_account_key: "synthetic-interrupted",
  source_kind: "manual",
  source_format: null,
  file_sha256: null,
  currency: "JPY",
  options: "{}",
  state,
  row_count: "9",
  error_count: "1",
  committed_count: "4",
  requested_by: id(1),
  requested_by_attribution_id: null,
  ...times,
});
const receipts = (state = "running") => ({
  id: receiptId,
  budget_id: budget,
  requested_by: id(1),
  requested_by_attribution_id: null,
  state,
  ...times,
});
const iconSet = {
  id: setId,
  owner_user_id: id(1),
  name: "Synthetic recovery icons",
  description: null,
  icon_style: null,
  line_thickness: "thick",
  corner_smoothing: 77,
  use_defaults: false,
  search_language: "english",
  search_text: "",
  ...times,
};
const icon = (status = "generating", withImage = false, withDate = false) => ({
  id: iconId,
  owner_user_id: id(1),
  icon_set_id: setId,
  key: "synthetic-icon",
  name: "Synthetic icon",
  description: "",
  object_id: withImage ? imageId : null,
  status,
  error_code: "synthetic-prior-error",
  category: null,
  tags: ["synthetic"],
  expanded_description: null,
  corner_smoothing: null,
  generated_at: withDate ? account.created_at : null,
  ...times,
});
const image = {
  id: imageId,
  owner_user_id: id(1),
  budget_id: null,
  kind: "image",
  state: "confirmed",
  mime_type: "image/png",
  sha256: "a".repeat(64),
  byte_size: "100",
  width: 1,
  height: 1,
  confirmed_at: account.created_at,
  created_at: account.created_at,
};
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const budgetStage = (
  importState = "committing",
  receiptState = "running",
  currencyLocked = true,
) =>
  `${stage({ "import-batch": [imports(importState)], "receipt-batch": [receipts(receiptState)] }, false, id(3100), budget, currencyLocked)}${prepare}`;
const personal = (status = "generating", withImage = false, withDate = false) =>
  `${stage({ "icon-set": [iconSet], "icon-set-item": [icon(status, withImage, withDate)], ...(withImage ? { "file-object": [image] } : {}) }, true)}${prepare}`;
const project = (kind: string, sourceId: string) =>
  `eb_private.fn_portable_restore_project_row(${target},'${kind}',${json([sourceId])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const native = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const trial = `eb_private.fn_portable_restore_validate_financial(${target})`;

describe("restored data never claims execution of an absent source job", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("normalizes interrupted import and receipt batches without erasing counts or source state", async () => {
    expect(
      await last(
        `${budgetStage()}SELECT ${project("import-batch", importId)}->>'state',${project("receipt-batch", receiptId)}->>'state';`,
      ),
    ).toBe("review|pending");
    expect(
      await last(
        `${budgetStage()}SELECT ${project("import-batch", importId)}->>'committed_count',${project("import-batch", importId)}->>'error_count',${project("import-batch", importId)}->>'row_count',(SELECT payload->>'state' FROM eb_private.portable_restore_rows WHERE entity='import-batch'),(SELECT payload->>'state' FROM eb_private.portable_restore_rows WHERE entity='receipt-batch');`,
      ),
    ).toBe("4|1|9|committing|running");
  });
  it("normalizes interrupted icon generation while retaining any completed prior image", async () => {
    for (const [withImage, withDate, status] of [
      [false, false, "pending"],
      [false, true, "pending"],
      [true, false, "pending"],
      [true, true, "generated"],
    ] as const) {
      expect(
        await last(
          `${personal("generating", withImage, withDate)}SELECT ${project("icon-set-item", iconId)}->>'status',${project("icon-set-item", iconId)}->'error_code'='null'::jsonb,${project("icon-set-item", iconId)}->'generated_at'=${json(icon("generating", withImage, withDate).generated_at)},(SELECT payload->>'status' FROM eb_private.portable_restore_rows WHERE entity='icon-set-item');`,
        ),
      ).toBe(`${status}|t|t|generating`);
    }
  });
  it("preserves every stable batch state and existing completed counts", async () => {
    for (const state of [
      "pending",
      "review",
      "complete",
      "failed",
      "cancelled",
    ])
      expect(
        await last(
          `${budgetStage(state, "complete")}SELECT ${project("import-batch", importId)}->>'state',${project("import-batch", importId)}->>'committed_count';`,
        ),
      ).toBe(`${state}|4`);
    for (const state of ["pending", "complete", "failed", "cancelled"])
      expect(
        await last(
          `${budgetStage("complete", state)}SELECT ${project("receipt-batch", receiptId)}->>'state';`,
        ),
      ).toBe(state);
  });
  it("retains stable icon states, prior image history and historical errors", async () => {
    for (const status of ["pending", "generated", "failed"])
      expect(
        await last(
          `${personal(status, true, true)}SELECT ${project("icon-set-item", iconId)}->>'status',${project("icon-set-item", iconId)}->>'error_code',${project("icon-set-item", iconId)}->'generated_at'=${json(account.created_at)};`,
        ),
      ).toBe(`${status}|synthetic-prior-error|t`);
  });
  it.each([
    ["budget batches", budgetStage(), "4"],
    ["pending personal icon", personal(), "3"],
    ["retained personal image", personal("generating", true, true), "4"],
  ])(
    "validates native/financial graphs without live rows or jobs and replays exact receipts: %s",
    async (_label, setup, rows) => {
      expect(
        await last(
          `${setup}SELECT set_config('synthetic.state_receipt',${step}::text,true);SELECT ${native};SELECT ${trial};SELECT ${step}=current_setting('synthetic.state_receipt')::jsonb,${native}->>'sourceRows',(SELECT count(*) FROM public.jobs),(SELECT count(*) FROM public.import_batches),(SELECT count(*) FROM public.receipt_batches),(SELECT count(*) FROM public.icon_set_items);`,
        ),
      ).toBe(`t|${rows}|0|0|0|0`);
    },
  );
  it("retains the native refusal of an inconsistent unlocked financial source", async () => {
    expect(
      await last(
        `${budgetStage("committing", "running", false)}SELECT ${step};SELECT ${native};${invalid(trial)}SELECT (SELECT count(*) FROM public.import_batches),(SELECT count(*) FROM public.jobs);`,
      ),
    ).toBe("0|0");
  });
  it("preserves incomplete prior icon images as data without claiming generation completed", async () => {
    expect(
      await last(
        `${personal("generating", true, false)}SELECT ${step};SELECT ${native};SELECT (${project("icon-set-item", iconId)}->>'object_id')=(eb_private.fn_portable_restore_key(${target},'file-object',${json([imageId])})->>0),${project("icon-set-item", iconId)}->>'status',${project("icon-set-item", iconId)}->'generated_at'='null'::jsonb;`,
      ),
    ).toBe("t|pending|t");
  });
  it("rejects tampering that reinstates source running states", async () => {
    for (const [setup, kind, field, value] of [
      [budgetStage(), "import-batch", "state", "committing"],
      [budgetStage(), "receipt-batch", "state", "running"],
      [personal(), "icon-set-item", "status", "generating"],
    ])
      expect(
        await last(
          `${setup}SELECT ${step};UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,ARRAY['${field}'],${json(value)}) WHERE stage_id=${target} AND entity='${kind}';${invalid(native)}SELECT count(*) FROM public.jobs;`,
        ),
      ).toBe("0");
  });
  it("refuses foreign actors and rolls back state changes on late expiry", async () => {
    for (const setup of [budgetStage(), personal()])
      expect(
        await last(`${setup}${auth(2)}${refuse(`PERFORM ${step}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_restored_state() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_state_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_restored_state();
      ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions),(SELECT count(*) FROM public.jobs);`),
      ).toBe("0|t|0");
  });
  it("keeps both existing projection boundaries private and hardened", async () => {
    for (const name of [
      "fn_portable_restore_project_budget_row",
      "fn_portable_restore_project_personal_row",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${name}(uuid,text,jsonb)'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
  });
});
