import { notificationNoticeFixtures } from "../../packages/core/tests/notification-notice-fixture.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  auth,
  budgetRow,
  invalid,
  pairing,
  product,
  runRestoreControl,
  settings,
  stage,
  target,
  theme,
} from "./portable-restore-fixture.js";
const source = id(15000),
  imageId = id(15001),
  iconSetId = id(15002),
  iconId = id(15003);
const timestamps = {
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const notification = {
  id: id(15004),
  recipient_id: source,
  kind: "budget-invite",
  budget_id: budget,
  invitation_id: id(15005),
  historical_budget_id: null,
  historical_invitation_id: null,
  parameters: JSON.stringify(notificationNoticeFixtures()[0]!.parameters),
  read_at: null,
  actioned_at: null,
  response: null,
  ...timestamps,
};
const appearance = {
  "user-theme": [{ ...theme, owner_user_id: source }],
  "icon-set": [
    {
      id: iconSetId,
      owner_user_id: source,
      name: "Synthetic icons",
      description: null,
      icon_style: null,
      line_thickness: "thick",
      corner_smoothing: 77,
      use_defaults: false,
      search_language: "english",
      search_text: "",
      ...timestamps,
    },
  ],
  "icon-set-item": [
    {
      id: iconId,
      owner_user_id: source,
      icon_set_id: iconSetId,
      key: "synthetic-icon",
      name: "Synthetic icon",
      description: "",
      object_id: imageId,
      status: "generated",
      error_code: null,
      category: null,
      tags: ["synthetic"],
      expanded_description: null,
      corner_smoothing: null,
      generated_at: account.created_at,
      ...timestamps,
    },
  ],
  "user-icon-override": [
    {
      id: id(15006),
      owner_user_id: source,
      icon_set_id: iconSetId,
      base_icon_id: iconId,
      key: "synthetic-icon",
      name: "Synthetic override",
      description: null,
      object_id: imageId,
      is_hidden: false,
      is_addition: false,
      category: null,
      tags: [],
      ...timestamps,
    },
  ],
  "file-object": [
    {
      id: imageId,
      owner_user_id: source,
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
    },
  ],
};
const personalRows = {
  ...appearance,
  "user-settings": [
    {
      ...settings,
      user_id: source,
      theme_id: theme.id,
      icon_set_id: iconSetId,
      last_selected_budget_id: budget,
    },
  ],
  "user-budget-sort": [
    {
      user_id: source,
      budget_id: budget,
      sort_order: "0.12345678",
      version: "1",
    },
  ],
  "product-record": [
    {
      ...product,
      budget_id: null,
      owner_user_id: source,
      photo_id: imageId,
      photo_provenance: "camera_read",
    },
  ],
  "product-pairing": [{ ...pairing, budget_id: null, owner_user_id: source }],
  "product-name": [
    {
      id: id(15007),
      owner_user_id: source,
      budget_id: null,
      name: "Synthetic product",
      abbreviation: null,
      gtin: product.gtin,
      merchant_key: null,
      provenance: "typed",
      ...timestamps,
    },
  ],
  "notification-preferences": [
    {
      user_id: source,
      push_enabled: true,
      delivery_hour: 9,
      timezone: "UTC",
      digest_frequency: "daily",
      digest_weekday: 1,
      include_past_due: false,
      updated_at: account.updated_at,
      version: "1",
    },
  ],
  "notification-kind-preferences": [
    { user_id: source, kind: "budget-invite", enabled: true },
  ],
  notification: [notification],
};
const personalStage = (
  rows: Record<string, unknown[]> = {},
  request = id(15100),
  origin = source,
) => stage(rows, true, request, origin);
const map = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const step = (offset = 0) =>
  `eb_private.fn_portable_restore_project_step(${target},${offset})`;
const projected = (kind: string) =>
  `(SELECT projected_payload FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='${kind}')`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const budgetStage = "current_setting('synthetic.budget_stage')::uuid";
const selected = `${stage({ budget: [{ ...budgetRow, theme_id: theme.id, icon_set_id: iconSetId }] })}
 SELECT set_config('synthetic.budget_stage',${target}::text,true);
 ${personalStage(personalRows)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${budgetStage}]);`;
const noCopies =
  "SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND (relname LIKE 'portable_projected_%' OR relname LIKE 'portable_native_%');";

describe("personal projection and complete selected native graph", () => {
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

  it("classifies every retained personal UUID field", async () => {
    expect(
      await database.sql(`SELECT count(*) FROM jsonb_each(eb_private.fn_portable_row_profile()) p,
      LATERAL jsonb_each_text(p.value->'columns') c(name,type)
      WHERE p.value->>'scope' IN ('personal','dual') AND c.type IN ('uuid','uuid?') AND NOT(
       (c.name='id' AND p.value->'key'='["id"]'::jsonb) OR p.value->'ownership' ? c.name
       OR (p.value->>'scope'='dual' AND c.name='budget_id')
       OR (p.key='notification' AND c.name IN ('budget_id','invitation_id','historical_budget_id','historical_invitation_id'))
       OR (p.key='user-settings' AND c.name='last_selected_budget_id') OR (p.key='user-budget-sort' AND c.name='budget_id')
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(eb_private.fn_portable_reference_profile()) r(value),
        LATERAL jsonb_array_elements_text(r.value->'sourceColumns') WITH ORDINALITY k(name,position)
        WHERE r.value->>'source'=p.key AND r.value->>'mode'='retained' AND k.name=c.name AND r.value->'targetColumns'->>(k.position::integer-1)='id'))`),
    ).toBe("0");
  });
  it("projects all thirteen personal kinds with selected budget dependencies and no live writes", async () => {
    expect(
      await last(`${selected}
      SELECT set_config('synthetic.original',(SELECT jsonb_agg(payload ORDER BY stage_id,entity,ordinal)::text FROM eb_private.portable_restore_rows),true);
      SELECT ${step()};SELECT eb_private.fn_portable_restore_project_budget_step(${budgetStage},0);
      SELECT ${validate}->>'sourceRows',${validate}->>'selectedStages',
       (SELECT count(DISTINCT entity) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
       (SELECT jsonb_agg(payload ORDER BY stage_id,entity,ordinal)=current_setting('synthetic.original')::jsonb FROM eb_private.portable_restore_rows),
       ${projected("user-theme")}->>'theme_data'=${json(theme.theme_data)}#>>'{}',
       ${projected("notification")}->>'parameters'=${json(notification.parameters)}#>>'{}',
       ${projected("notification")}->'invitation_id'='null'::jsonb,${projected("notification")}->>'historical_invitation_id'='${notification.invitation_id}',
       ${projected("notification")}->'historical_budget_id'='null'::jsonb,
       (SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.invitations),
       (SELECT count(*) FROM public.file_objects),(SELECT count(*) FROM public.notifications);`),
    ).toBe("15|2|13|t|t|t|t|t|t|6|1|0|0|0");
    expect(
      await last(`${selected}SELECT ${step()};SELECT eb_private.fn_portable_restore_project_budget_step(${budgetStage},0);
      SELECT ${validate};
      SELECT bool_and(r.projected_payload->>c.name='${id(1)}') FROM eb_private.portable_restore_rows r,
       LATERAL jsonb_array_elements_text(eb_private.fn_portable_row_profile()->r.entity->'ownership') c(name) WHERE r.stage_id=${target};`),
    ).toBe("t");
  });
  it("retains unavailable budget and invitation references as inert history even when IDs exist live", async () => {
    expect(
      await last(`${personalStage({ notification: [notification] })}${map}SELECT ${step()};SELECT ${validate};
      SELECT ${projected("notification")}->'budget_id'='null'::jsonb,
       ${projected("notification")}->>'historical_budget_id'='${budget}',
       ${projected("notification")}->'invitation_id'='null'::jsonb,
       ${projected("notification")}->>'historical_invitation_id'='${notification.invitation_id}',
       (SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.invitations);`),
    ).toBe("t|t|t|t|4|0");
  });
  it("preserves historical alternatives from earlier restores unchanged", async () => {
    const inherited = {
      ...notification,
      budget_id: null,
      invitation_id: null,
      historical_budget_id: id(15110),
      historical_invitation_id: id(15111),
    };
    expect(
      await last(`${personalStage({ notification: [inherited] })}${map}SELECT ${step()};SELECT ${validate};
      SELECT ${projected("notification")}-ARRAY['id','recipient_id']=${json(inherited)}-ARRAY['id','recipient_id'];`),
    ).toBe("t");
  });
  it.each(["budget", "invitation"])(
    "rejects simultaneous live and historical %s references",
    async (kind) => {
      const row = { ...notification, [`historical_${kind}_id`]: id(15120) };
      expect(
        await last(`${personalStage({ notification: [row] })}${invalid(`eb_private.fn_portable_restore_map(${target},ARRAY[${target}])`)}
      SELECT count(*) FROM eb_private.portable_restore_rows WHERE destination_id IS NOT NULL;`),
      ).toBe("0");
    },
  );
  it("requires explicitly selected budgets for settings and ordering", async () => {
    for (const rows of [
      {
        "user-settings": [
          { ...settings, user_id: source, last_selected_budget_id: budget },
        ],
      },
      { "user-budget-sort": personalRows["user-budget-sort"] },
    ]) {
      expect(
        await last(`${personalStage(rows)}${refuse(`PERFORM eb_private.fn_portable_restore_map(${target},ARRAY[${target}])`, "23503", "EB_DEPENDENCY_CONFLICT")}
        SELECT count(*) FROM eb_private.portable_restore_rows WHERE destination_id IS NOT NULL;`),
      ).toBe("0");
    }
  });
  it("requires every selected stage to complete projection before validating the graph", async () => {
    expect(
      await last(`${selected}SELECT eb_private.fn_portable_restore_project_budget_step(${budgetStage},0);
      ${invalid(`eb_private.fn_portable_restore_validate_projected_budget(${budgetStage})`)}
      ${invalid(`(SELECT count(*) FROM eb_private.fn_portable_restore_projected_rows(${target}))`)}${noCopies}`),
    ).toBe("0");
  });
  it("rejects altered personal output and composite dependency scope", async () => {
    expect(
      await last(`${selected}SELECT ${step()};SELECT eb_private.fn_portable_restore_project_budget_step(${budgetStage},0);
      UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,'{owner_user_id}','"${id(2)}"') WHERE stage_id=${target} AND entity='icon-set-item';
      ${invalid(validate)}${noCopies}`),
    ).toBe("0");
    expect(
      await last(`${selected}
      UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{object_id}','"${id(15140)}"') WHERE stage_id=${target} AND entity='icon-set-item';
      ${refuse(`PERFORM ${step()}`, "23503", "EB_DEPENDENCY_CONFLICT")}
      SELECT projection_offset,(SELECT count(*) FROM eb_private.portable_restore_rows WHERE projected_payload IS NOT NULL) FROM eb_private.portable_restore_sessions WHERE id=${target};`),
    ).toBe("0|0");
  });
  it("does not merge two selected personal origins into one destination settings row", async () => {
    expect(
      await last(`${personalStage()}SELECT set_config('synthetic.first_personal',${target}::text,true);
      ${personalStage({}, id(15150), id(15151))}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.first_personal')::uuid]);
      SELECT ${step()};SELECT eb_private.fn_portable_restore_project_step(current_setting('synthetic.first_personal')::uuid,0);
      ${invalid(validate)}${noCopies}`),
    ).toBe("0");
  });
  it("preserves exact eligible nested JSON through the actual native constraint", async () => {
    const exact = '{"version":1,"legend":{"width":0.12345678901234567890}}';
    const constraint =
      "ALTER TABLE public.user_settings ADD CONSTRAINT synthetic_personal_exact CHECK(chart_preferences#>'{legend,width}'='0.12345678901234567890'::jsonb);";
    const rows = (chart_preferences: string) => ({
      "user-settings": [{ ...settings, user_id: source, chart_preferences }],
    });
    expect(
      await last(
        `${constraint}${personalStage(rows(exact))}${map}SELECT ${step()};SELECT ${validate}->>'sourceRows';`,
      ),
    ).toBe("1");
    expect(
      await last(
        `${personalStage(rows('{"version":1,"legend":{"width":0.12345678901234568}}'))}${map}SELECT ${step()};${constraint}${invalid(validate)}${noCopies}`,
      ),
    ).toBe("0");
  });
  it("retains unsupported large notification JSON during staging but refuses semantic projection", async () => {
    const parameters =
      '{"label":"Synthetic preserved notice","exact":90071992547409931234567890}';
    expect(
      await last(
        `${personalStage({ notification: [{ ...notification, parameters }] })}${map}${invalid(step())}SELECT (payload->>'parameters')::jsonb->'exact'='90071992547409931234567890'::jsonb,(SELECT count(projected_payload) FROM eb_private.portable_restore_rows) FROM eb_private.portable_restore_rows WHERE entity='notification';`,
      ),
    ).toBe("t|0");
  });
  it("uses bounded durable receipts and retains the last write after completion", async () => {
    const notices = Array.from({ length: 130 }, (_, n) => ({
      ...notification,
      id: id(15200 + n),
    }));
    expect(
      await last(`${personalStage({ notification: notices })}${map}
      SELECT set_config('synthetic.receipt',${step()}::text,true);
      DO $bounds$ BEGIN
       IF (current_setting('synthetic.receipt')::jsonb->>'processed')::integer<>64
        OR ${step()}<>current_setting('synthetic.receipt')::jsonb
        OR (${step(64)}->>'processed')::integer<>64 OR (${step(128)}->>'processed')::integer<>3 THEN
        RAISE EXCEPTION 'Synthetic personal batch bound or replay mismatch';END IF;
      END $bounds$;
      SELECT set_config('synthetic.last_receipt',${step(128)}::text,true);
      SELECT ${step(131)}->>'processed',${step(128)}=current_setting('synthetic.last_receipt')::jsonb,
       ${validate}->>'sourceRows',(SELECT count(*) FROM public.notifications);`),
    ).toBe("0|t|131|0");
  });
  it("rechecks selected authority and late native-validation expiry", async () => {
    expect(
      await last(`${selected}SELECT ${step()};SELECT eb_private.fn_portable_restore_project_budget_step(${budgetStage},0);
      CREATE FUNCTION eb_private.synthetic_personal_expiry() RETURNS boolean LANGUAGE plpgsql AS $expiry$ BEGIN
       UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${budgetStage};RETURN true;END $expiry$;
      ALTER TABLE public.user_themes ADD CONSTRAINT synthetic_personal_expiry CHECK(eb_private.synthetic_personal_expiry());
      ${refuse(`PERFORM ${validate}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions;`),
    ).toBe("t");
    expect(
      await last(`${personalStage()}${map}SELECT ${step()};${auth(2)}
      ${refuse(`PERFORM ${step()}`, "42501", "EB_DENIED")}${refuse(`PERFORM ${validate}`, "42501", "EB_DENIED")}${noCopies}`),
    ).toBe("0");
  });
  it("serializes cross-target projection and validation through the complete selected lock order", async () => {
    await database.sql(`BEGIN;${auth()}${selected}COMMIT;`);
    try {
      const targets = (
        await database.sql(
          "SELECT id FROM eb_private.portable_restore_sessions ORDER BY id",
        )
      ).split("\n");
      expect(targets).toHaveLength(2);
      const steps = await synchronizedSql(
        database,
        "READ COMMITTED",
        targets.map((value) => ({
          prepare: "",
          run: `${auth()}SELECT eb_private.fn_portable_restore_project_step('${value}',0)->>'state';`,
        })),
      );
      expect(steps).toEqual(["projected", "projected"]);
      const validations = await synchronizedSql(
        database,
        "READ COMMITTED",
        targets.toReversed().map((value) => ({
          prepare: "",
          run: `${auth()}SELECT eb_private.fn_portable_restore_validate_projected_selection('${value}')->>'sourceRows';`,
        })),
      );
      expect(validations).toEqual(["15", "15"]);
    } finally {
      await database.sql(`BEGIN;${auth()}DO $cleanup$ DECLARE owned uuid;result jsonb;BEGIN
       FOR owned IN SELECT id FROM eb_private.portable_restore_sessions LOOP
        FOR n IN 1..10 LOOP result:=eb_private.fn_portable_restore_purge(owned,false);EXIT WHEN result->>'state'='absent';END LOOP;
        IF result->>'state'<>'absent' THEN RAISE EXCEPTION 'Synthetic personal cleanup incomplete';END IF;
       END LOOP;END $cleanup$;COMMIT;`);
    }
  });
  it("validates native uniqueness across personal rows and preserves unrelated temporary objects", async () => {
    const duplicate = {
      ...appearance["icon-set-item"][0],
      id: id(15400),
      key: "another-synthetic-icon",
    };
    expect(
      await last(`${personalStage({ ...appearance, "icon-set-item": [...appearance["icon-set-item"], duplicate] })}${map}SELECT ${step()};
      UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{key}','"same-synthetic-key"'),
       projected_payload=jsonb_set(projected_payload,'{key}','"same-synthetic-key"') WHERE stage_id=${target} AND entity='icon-set-item';
      CREATE TEMP TABLE synthetic_unrelated(value text) ON COMMIT DROP;INSERT INTO synthetic_unrelated VALUES('preserved');
      ${invalid(validate)}SELECT value FROM synthetic_unrelated;`),
    ).toBe("preserved");
  });
  it("keeps the budget compatibility entry point scoped and all new routines private", async () => {
    expect(
      await last(`${personalStage()}${map}${invalid(`eb_private.fn_portable_restore_project_budget_step(${target},0)`)}
      ${invalid(`eb_private.fn_portable_restore_validate_projected_budget(${target})`)}
      SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target};`),
    ).toBe("0");
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog']),
      bool_and(NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE'))
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname IN
       ('fn_portable_restore_project_personal_row','fn_portable_restore_project_row','fn_portable_restore_project_step','fn_portable_restore_projected_rows','fn_portable_restore_validate_projected_selection');`),
    ).toBe("5|t|t|t");
  });
});
