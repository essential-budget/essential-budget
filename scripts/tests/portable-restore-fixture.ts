import type { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  budgetPortableKinds,
  personalPortableKinds,
} from "../../packages/core/src/portable-manifest.js";
import { budget, claims, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";

export const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
export const auth = (actor = 1) =>
  claims(actor).replace("SET LOCAL ROLE authenticated; ", "");
export const target = "current_setting('synthetic.restore')::uuid";
export const manifest = (
  counts: Record<string, number> = {},
  personal = false,
) => {
  const contents: Record<string, number> = Object.fromEntries(
    (personal ? personalPortableKinds : budgetPortableKinds).map((kind) => [
      kind,
      0,
    ]),
  );
  if (personal) contents["user-settings"] = 1;
  else {
    contents.budget = 1;
    contents["budget-guard"] = 1;
  }
  Object.assign(contents, counts);
  const partCount =
    Object.values(contents).filter((count) => count > 0).length +
    contents["file-object"]!;
  return {
    format: "essential-budget-portable-v1",
    contentVersion: 1,
    generationId: id(2000),
    createdAt: "2026-01-02T03:04:05.000Z",
    sourceId: personal ? id(1) : budget,
    key: {
      keyId: id(2001),
      recipient: "age1" + "q".repeat(58),
      identitySha256: "a".repeat(64),
    },
    firstPage: {
      id: id(2002),
      ciphertextBytes: 200,
      ciphertextSha256: "b".repeat(64),
    },
    pageCount: Math.ceil(partCount / 256),
    partCount,
    imageCount: contents["file-object"],
    scope: personal ? "personal-assets" : "budget",
    ...(personal ? {} : { currencyLocked: false }),
    contents,
  };
};
export const begin = (value = manifest(), requestId = id(2100)) =>
  `eb_private.fn_portable_restore_begin(${json({ requestId, manifest: value })})`;
export const open = (value = manifest()) =>
  `SELECT set_config('synthetic.restore',(${begin(value)}->>'stageId'),true);`;
export const append = (
  kind: string,
  offset: number,
  bytes: Uint8Array,
  stage = target,
) =>
  `eb_private.fn_portable_restore_append(${stage},${quote(kind)},${offset},${quote(Buffer.from(bytes).toString("base64"))})`;
export const encodedRow = (value: unknown) =>
  Buffer.from(JSON.stringify(value) + "\n");
export const invalid = (expression: string) =>
  refuse(`PERFORM ${expression}`, "22023", "EB_RECOVERY_INVALID");
export const account = {
  id: id(2200),
  budget_id: budget,
  bank_account_id: null,
  name: "Synthetic á🌲",
  description: null,
  icon_name: null,
  type: "checking",
  balance: "9007199254740991",
  sort_order: "1.00000000",
  version: "1",
  last_modified_by: id(4),
  created_at: "2026-01-02T03:04:05.123456Z",
  updated_at: "2026-01-02T03:04:05.654321Z",
};

export async function runRestoreControl(
  database: DisposableDatabase,
  sql: string,
) {
  const output = await database
    .sql(`BEGIN;${auth()}${sql}ROLLBACK;`)
    .catch(async () => {
      const diagnostic = await database.sql(`BEGIN;${auth()}
        SELECT set_config('synthetic.restore_error','none',true);
        DO $diagnostic$ BEGIN EXECUTE $subject$${sql}$subject$;
        EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.restore_error',SQLSTATE||' '||left(SQLERRM,200),true); END $diagnostic$;
        SELECT current_setting('synthetic.restore_error');ROLLBACK;`);
      throw new Error(
        "Synthetic staging control: " + diagnostic.split("\n").at(-2),
      );
    });
  return output.split("\n").at(-2);
}

export const budgetRow = {
  id: budget,
  name: "Synthetic source",
  currency: "JPY",
  receipts_first: false,
  share_details_visible_to_all: false,
  is_ai_generated: false,
  theme_id: null,
  icon_set_id: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
export const settings = {
  user_id: id(1),
  interface_language: "en",
  format_locale: "en-US",
  timezone: "UTC",
  appearance: "device",
  search_language: "english",
  last_selected_budget_id: null,
  date_format: "locale",
  single_tap_edit: false,
  theme_id: null,
  icon_set_id: null,
  planner_preferences: "{}",
  chart_preferences: "{}",
  provider_preferences: "{}",
  planner_header_type: 0,
  max_events_per_day: null,
  ai_enabled: false,
  ai_reasoning_level: "low",
  welcome_complete: false,
  updated_at: account.updated_at,
  version: "1",
  display_preferences: "{}",
};
export const theme = {
  id: id(3000),
  owner_user_id: id(1),
  name: "Synthetic theme",
  description: null,
  theme_data: '{"wide":9007199254740993,"exact":0.12345678901234567890}',
  prompts: "null",
  style_preset: null,
  is_ai_generated: false,
  search_language: "english",
  search_text: "",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
export const category = {
  id: id(3001),
  budget_id: budget,
  parent_id: null,
  type: "expense",
  name: "Synthetic category",
  description: null,
  icon_name: null,
  sort_order: "1",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
export const product = {
  id: id(3002),
  owner_user_id: null,
  budget_id: budget,
  gtin: "00000000000017",
  gtin_provenance: "typed",
  name: null,
  name_provenance: null,
  size_quantity: null,
  size_unit: null,
  pack_count: null,
  size_provenance: null,
  photo_id: null,
  photo_provenance: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
export const pairing = {
  id: id(3003),
  owner_user_id: null,
  budget_id: budget,
  merchant_key: "synthetic",
  abbreviation: "item",
  gtin: product.gtin,
  provenance: "typed",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
export const stage = (
  rows: Record<string, unknown[]> = {},
  personal = false,
  requestId = id(3100),
) => {
  const records: Record<string, unknown[]> = personal
    ? { "user-settings": [settings], ...rows }
    : {
        budget: [budgetRow],
        "budget-guard": [{ budget_id: budget, currency_locked: false }],
        ...rows,
      };
  const root = manifest(
    Object.fromEntries(
      Object.entries(records).map(([kind, values]) => [kind, values.length]),
    ),
    personal,
  );
  let sql = `SELECT set_config('synthetic.restore',(${begin(root, requestId)}->>'stageId'),true);`;
  for (const [kind, values] of Object.entries(records)) {
    let offset = 0;
    for (const value of values) {
      const bytes = encodedRow(value);
      sql += `SELECT ${append(kind, offset, bytes)};`;
      offset += bytes.length;
    }
  }
  return sql + `SELECT eb_private.fn_portable_restore_rows_finish(${target});`;
};
