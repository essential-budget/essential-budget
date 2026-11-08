import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { shoppingCloseoutSnapshotSchema } from "../../packages/core/src/shopping-closeout.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { seed, remember } from "./backup-snapshot-fixture.js";
import {
  captureStage,
  invalid,
  runRestoreControl,
  target,
} from "./portable-restore-fixture.js";
const receipt = id(21000),
  list = id(21001),
  item = id(21002);
const facts = { name: "Synthetic original á🍎", quantity: "0.12500000" };
const graph = (snapshot: unknown = facts) => `
  INSERT INTO public.receipts(id,budget_id,currency) VALUES('${receipt}','${budget}','JPY');
  INSERT INTO public.shopping_lists(id,budget_id,name) VALUES('${list}','${budget}','Synthetic list');
  INSERT INTO public.shopping_items(id,budget_id,list_id,name,quantity,closed_out_receipt_id,actual_unit_price,planned_unit_price,closeout_snapshot)
    VALUES('${item}','${budget}','${list}','Synthetic edited name',0.25,'${receipt}',-123,125,${json(snapshot)});`;
const captured = `${remember}${captureStage}
  SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
  SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = `eb_private.fn_portable_restore_project_budget_row(${target},'shopping-item',${json([item])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const trial = `eb_private.fn_portable_restore_validate_financial(${target})`;
describe("retained shopping closeout semantics during restore", () => {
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
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("agrees with the shared schema on exact quantities and complete snapshot shapes", async () => {
    for (const value of [
      facts,
      { ...facts, quantity: null },
      { ...facts, quantity: "0.00000001" },
      { ...facts, quantity: "9007199254740991.00000000" },
      null,
      [],
      {},
      { name: "Synthetic" },
      { ...facts, quantity: 0.125 },
      { ...facts, quantity: "0" },
      { ...facts, quantity: "-1" },
      { ...facts, quantity: "0.000000001" },
      { ...facts, quantity: "1.000000000" },
      { ...facts, quantity: "9007199254740991.00000001" },
      { ...facts, quantity: "9007199254740992" },
      { ...facts, quantity: "99999999999999999" },
      { ...facts, quantity: "1e2" },
      { ...facts, quantity: "NaN" },
      { ...facts, quantity: "01" },
      { ...facts, quantity: " 1" },
      { ...facts, quantity: "1 " },
      { ...facts, name: "   " },
      { ...facts, name: "" },
      { ...facts, name: 12 },
      { ...facts, name: "  Synthetic  " },
      { ...facts, receiptId: receipt },
      { ...facts, amount: 0.1 },
    ]) {
      const expected = shoppingCloseoutSnapshotSchema.safeParse(value).success;
      expect(
        await database.sql(
          `SELECT eb_private.fn_shopping_closeout_snapshot_valid(${json(value)});`,
        ),
      ).toBe(expected ? "t" : "f");
    }
    expect(
      await database.sql(
        "SELECT eb_private.fn_shopping_closeout_snapshot_valid(NULL);",
      ),
    ).toBe("f");
  });
  it("preserves frozen facts independently of edited items while mapping the receipt and list", async () => {
    const output = await last(`${seed}${graph()}${captured}SELECT ${project};`);
    const projected = JSON.parse(output ?? "null") as Record<string, unknown>;
    expect(JSON.parse(String(projected.closeout_snapshot))).toEqual(facts);
    expect(projected).toMatchObject({
      name: "Synthetic edited name",
      quantity: "0.25000000",
      actual_unit_price: "-123",
      planned_unit_price: "125",
    });
    expect(projected.closed_out_receipt_id).not.toBe(receipt);
    expect(projected.list_id).not.toBe(list);
    expect(
      await last(
        `${seed}${graph()}${captured}SELECT ${step};SELECT ${trial}->>'state';`,
      ),
    ).toBe("native-validated");
  });
  it("preserves unknown original quantities without replacing them with current values", async () => {
    const output = await last(
      `${seed}${graph({ ...facts, quantity: null })}${captured}SELECT ${project};`,
    );
    const projected = JSON.parse(output ?? "null") as Record<string, unknown>;
    expect(JSON.parse(String(projected.closeout_snapshot))).toEqual({
      ...facts,
      quantity: null,
    });
    expect(projected.quantity).toBe("0.25000000");
  });
  it("allows an item with no closeout and no invented snapshot", async () => {
    expect(
      await last(
        `${seed}${graph()}UPDATE public.shopping_items SET closed_out_receipt_id=NULL,closeout_snapshot=NULL,actual_unit_price=NULL,planned_unit_price=NULL WHERE id='${item}';${captured}SELECT ${project}->'closeout_snapshot';`,
      ),
    ).toBe("null");
  });
  it("refuses malformed retained facts before any projection batch can commit", async () => {
    for (const snapshot of [
      {},
      { ...facts, quantity: "9007199254740991.00000001" },
      { ...facts, quantity: "0.000000001" },
      { ...facts, receiptId: receipt },
    ]) {
      expect(
        await last(`${seed}${graph(snapshot)}${captured}${invalid(project)}${invalid(step)}
        SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
          (SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),
          (SELECT closeout_snapshot=${json(snapshot)} FROM public.shopping_items WHERE id='${item}');`),
      ).toBe("0|0|t");
    }
  });
  it("rechecks retained semantics during native validation after private staging corruption", async () => {
    expect(
      await last(`${seed}${graph()}${captured}SELECT ${step};
      UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{closeout_snapshot}',to_jsonb('{"name":"Synthetic","quantity":"0"}'::text))
        WHERE stage_id=${target} AND entity='shopping-item';${invalid(trial)}
      SELECT (SELECT closeout_snapshot=${json(facts)} FROM public.shopping_items WHERE id='${item}'),(SELECT count(*) FROM public.budgets);`),
    ).toBe("t|1");
  });
  it("keeps validation private and grants no additional restore authority", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_shopping_closeout_snapshot_valid(jsonb)','EXECUTE');`,
        ),
      ).toBe("f");
  });
});
