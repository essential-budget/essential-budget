import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, budget, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  auth,
  invalid,
  runRestoreControl,
  account,
  settings,
  theme,
} from "./portable-restore-fixture.js";
import {
  personalStage,
  budgetStage,
  destination,
  publish,
  imageRow,
  setup,
} from "./restore-publication-fixture.js";

describe("atomic private restore publication", () => {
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

  it("preserves the exact destination private block list during personal and budget recovery", async () => {
    expect(
      await last(`INSERT INTO public.invitation_blocks(id,owner_user_id,blocked_user_id,reason) VALUES
        ('${id(41901)}','${id(1)}','${id(2)}','manual'),('${id(41902)}','${id(2)}','${id(1)}','declined-invitation');
        SELECT set_config('synthetic.blocks',(SELECT jsonb_agg(to_jsonb(b) ORDER BY id)::text FROM public.invitation_blocks b),true);
        ${setup()}SELECT ${publish};
        SELECT (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM public.invitation_blocks b)=current_setting('synthetic.blocks')::jsonb,
          (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications);`),
    ).toBe("t|2|1");
  });

  it.each(["accepted", "declined", "declined_blocked"])(
    "restores private %s history without live invitation or block policy",
    async (response) => {
      const notice = {
        id: id(41910),
        recipient_id: id(1),
        kind: "budget-invite",
        budget_id: null,
        invitation_id: null,
        historical_budget_id: budget,
        historical_invitation_id: id(41911),
        parameters: JSON.stringify({
          version: 1,
          budgetName: "Synthetic prior budget",
          permission: "view",
          actor: {
            kind: "historical-user",
            id: id(2),
            label: "prior@example.invalid",
          },
        }),
        read_at: account.created_at,
        actioned_at: account.created_at,
        response,
        created_at: account.created_at,
        updated_at: account.updated_at,
        version: "4",
      };
      expect(
        await last(`${setup({ rows: { notification: [notice] } })}SELECT ${publish};
      SELECT response,invitation_id IS NULL,historical_invitation_id='${id(41911)}',
        (SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.invitation_blocks),
        (SELECT count(*) FROM public.notification_deliveries) FROM public.notifications;`),
      ).toBe(`${response}|t|t|0|0|0`);
    },
  );

  it("restores a decline audit as inert attribution without granting or blocking its actors", async () => {
    const audit = {
      id: id(41912),
      budget_id: budget,
      actor_id: id(2),
      subject_id: id(2),
      actor_attribution_id: null,
      subject_attribution_id: null,
      action: "decline",
      previous_role: "edit",
      next_role: null,
      created_at: account.created_at,
    };
    expect(
      await last(`${setup({ budgetRows: { "access-history": [audit] }, budgetContentVersion: 3 })}SELECT ${publish};
      SELECT action,previous_role,next_role IS NULL,actor_id IS NULL,subject_id IS NULL,
        actor_attribution_id=subject_attribution_id,
        (SELECT count(*) FROM public.budget_access WHERE budget_id=${destination}),
        (SELECT count(*) FROM public.invitation_blocks),(SELECT count(*) FROM public.invitations)
      FROM public.access_audit WHERE budget_id=${destination};`),
    ).toBe("decline|edit|t|t|t|t|1|0|0");
  });

  it("preserves destination named invitation intent without importing grants into the restored budget", async () => {
    expect(
      await last(`INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at)
      VALUES('${id(41903)}','named','${id(20)}','view','${id(2)}','${id(1)}','private-invite@example.invalid',NULL);
      SELECT set_config('synthetic.invitation',(SELECT to_jsonb(i)::text FROM public.invitations i WHERE id='${id(41903)}'),true);
      ${setup()}SELECT ${publish};
      SELECT (SELECT to_jsonb(i) FROM public.invitations i WHERE id='${id(41903)}')=current_setting('synthetic.invitation')::jsonb,
        (SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.invitations WHERE budget_id=${destination});`),
    ).toBe("t|1|0");
  });

  it("commits the selected graph, sole new owner, explicit preferences and inactive inbox together", async () => {
    expect(
      await last(`${setup()}SELECT ${publish};
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.budget_access WHERE budget_id=${destination}),
      (SELECT role FROM public.budget_access WHERE budget_id=${destination} AND user_id='${id(1)}'),
      (SELECT interface_language||'|'||version::text FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT push_enabled::text||'|'||delivery_hour::text||'|'||version::text FROM public.notification_preferences WHERE user_id='${id(1)}'),
      (SELECT sort_order FROM public.user_budget_sort WHERE budget_id=${destination}),
      (SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.notification_deliveries),(SELECT count(*) FROM public.jobs),
      (SELECT count(*) FROM public.users),(SELECT count(*) FROM eb_private.portable_restore_publications),
      (SELECT count(*) FROM eb_private.portable_restore_sessions WHERE state='discarding');`),
    ).toBe("2|1|owner|es|2|true|18|2|123.12345678|1|0|0|6|1|2");
  });
  it("returns a durable exact receipt on retry without reapplying preferences or granting access", async () => {
    expect(
      await last(`${setup()}SELECT set_config('synthetic.published',${publish}::text,true);
      UPDATE public.user_settings SET interface_language='en',version=version+1 WHERE user_id='${id(1)}';
      SELECT ${publish}=current_setting('synthetic.published')::jsonb,${publish}->>'state',${publish}->>'sourceRows',jsonb_array_length(${publish}->'budgets'),${publish}->>'personalRevision',
      (SELECT version FROM public.user_settings WHERE user_id='${id(1)}'),(SELECT count(*) FROM public.budget_access WHERE budget_id=${destination});`),
    ).toBe("t|published|7|1|2|3|1");
  });
  it.each([
    ["keep-current", "keep-current"],
    ["use-backup", "keep-current"],
    ["keep-current", "use-backup"],
  ])(
    "applies only the explicit settings/notification decisions: %s / %s",
    async (settingsChoice, notificationsChoice) => {
      expect(
        await last(`${setup({ settingsChoice, notificationsChoice })}SELECT ${publish};
      SELECT (SELECT interface_language||'|'||version::text FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT delivery_hour::text||'|'||version::text FROM public.notification_preferences WHERE user_id='${id(1)}'),
      (SELECT string_agg(kind,',') FROM public.notification_kind_preferences WHERE user_id='${id(1)}'),
      (SELECT count(*) FROM public.notifications);`),
      ).toBe(
        `${settingsChoice === "use-backup" ? "es|2" : "en|1"}|${notificationsChoice === "use-backup" ? "18|2" : "9|1"}|${notificationsChoice === "use-backup" ? "system" : "budget-updated"}|1`,
      );
    },
  );
  it("resets absent archived notification preferences to native defaults with a monotonic live version", async () => {
    expect(
      await last(`UPDATE public.notification_preferences SET push_enabled=true,delivery_hour=22,version=12 WHERE user_id='${id(1)}';
      ${setup({ rows: { "notification-preferences": [], "notification-kind-preferences": [] } })}SELECT ${publish};
      SELECT push_enabled,delivery_hour,timezone,digest_frequency,digest_weekday,include_past_due,version,
      (SELECT count(*) FROM public.notification_kind_preferences WHERE user_id='${id(1)}') FROM public.notification_preferences WHERE user_id='${id(1)}';`),
    ).toBe("f|9|UTC|daily|1|f|13|0");
  });
  it("starts absent destination preferences at version one and keeps exact source JSON", async () => {
    expect(
      await last(`DELETE FROM public.user_settings WHERE user_id='${id(1)}';DELETE FROM public.notification_preferences WHERE user_id='${id(1)}';${setup()}SELECT ${publish};
      SELECT (SELECT version FROM public.user_settings WHERE user_id='${id(1)}'),(SELECT version FROM public.notification_preferences WHERE user_id='${id(1)}'),
      (SELECT parameters->>'message' FROM public.notifications);`),
    ).toBe("1|1|Synthetic restored notice");
  });
  it("publishes budget-only selections without changing any personal preferences", async () => {
    expect(
      await last(`${setup({ budgetOnly: true })}SELECT ${publish};SELECT (SELECT count(*) FROM public.budgets),
      (SELECT interface_language||'|'||version::text FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT sort_order=0 FROM public.user_budget_sort WHERE budget_id=${destination}),(SELECT count(*) FROM public.notifications);`),
    ).toBe("2|en|1|t|0");
  });
  it("refuses changed reviewed preferences before any graph, ownership or receipt write", async () => {
    expect(
      await last(`${setup()}UPDATE public.notification_kind_preferences SET enabled=true WHERE user_id='${id(1)}';
      ${refuse(`PERFORM ${publish}`, "P0001", "EB_VERSION_CONFLICT")}
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT bool_and(state='rows-ready') FROM eb_private.portable_restore_sessions);`),
    ).toBe("1|0|t");
  });
  it.each(["user_settings", "notification_preferences"])(
    "rolls back the entire graph when a live preference version is exhausted: %s",
    async (table) => {
      expect(
        await last(`UPDATE public.${table} SET version=9007199254740991 WHERE user_id='${id(1)}';${setup()}
      ${refuse(`PERFORM ${publish}`, "22003", "EB_VERSION_OVERFLOW")}SELECT (SELECT count(*) FROM public.budgets),
      (SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.scope_changes);`),
      ).toBe("1|0|0|0");
    },
  );
  it("rolls back rows and a provisional receipt after late stage expiry", async () => {
    expect(
      await last(`${setup()}
      CREATE FUNCTION pg_temp.expire_publication() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.target_stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_publication_expiry AFTER INSERT ON eb_private.portable_restore_publications FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_publication();
      ${refuse(`PERFORM ${publish}`, "55000", "EB_RECOVERY_FAILED")}SELECT (SELECT count(*) FROM public.budgets),
      (SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT interface_language FROM public.user_settings WHERE user_id='${id(1)}'),
      (SELECT bool_and(state='rows-ready' AND expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("1|0|en|t");
  });
  it("rolls back publication if stage-disposal triggers revoke the current session", async () => {
    expect(
      await last(`${setup()}CREATE FUNCTION pg_temp.revoke_publication_session() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
      DELETE FROM auth.sessions WHERE id='${id(101)}';RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_publication_session AFTER UPDATE OF state ON eb_private.portable_restore_sessions FOR EACH ROW WHEN(NEW.state='discarding') EXECUTE FUNCTION pg_temp.revoke_publication_session();
      ${refuse(`PERFORM ${publish}`, "42501", "EB_UNAUTHENTICATED")}SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT count(*) FROM auth.sessions WHERE id='${id(101)}');`),
    ).toBe("1|0|1");
  });
  it("refuses foreign actors, signed-out replay and mismatched idempotency requests", async () => {
    expect(
      await last(`${setup()}${auth(2)}${refuse(`PERFORM ${publish}`, "42501", "EB_DENIED")}${auth()}SELECT ${publish};
      ${refuse(`PERFORM eb_private.fn_portable_restore_publish(jsonb_set(current_setting('synthetic.publish_request')::jsonb,'{preferences,settings}','"keep-current"'))`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      DELETE FROM auth.sessions WHERE id='${id(101)}';${refuse(`PERFORM ${publish}`, "42501", "EB_UNAUTHENTICATED")}
      SELECT count(*) FROM eb_private.portable_restore_publications;`),
    ).toBe("1");
  });
  it("refuses missing image verification and protects published images after bounded stage cleanup", async () => {
    const withImage = setup({ rows: { "file-object": [imageRow] } });
    expect(
      await last(
        `${withImage}${invalid(publish)}SELECT count(*) FROM public.file_objects;`,
      ),
    ).toBe("0");
    expect(
      await last(`${withImage}SELECT eb_private.fn_portable_restore_image_reserve(${personalStage},'${imageRow.id}');
      SELECT eb_private.fn_portable_restore_image_verify(${personalStage},'${imageRow.id}',eb_private.fn_portable_restore_image_context(${personalStage},'${imageRow.id}')->'metadata');
      SELECT set_config('synthetic.image_destination',(eb_private.fn_portable_restore_image_context(${personalStage},'${imageRow.id}')->>'objectId'),true);
      SELECT ${publish};SELECT eb_private.fn_portable_restore_purge(${personalStage});SELECT eb_private.fn_portable_restore_purge(${budgetStage});
      SELECT ${publish}->>'images',(SELECT count(*) FROM public.file_objects),
      eb_private.fn_portable_restore_image_cleanup_allowed(current_setting('synthetic.image_destination')::uuid),(SELECT count(*) FROM eb_private.portable_restore_sessions);`),
    ).toBe("1|1|f|0");
  });
  it("retains completion receipts after stage purge and never recreates a lost grant on replay", async () => {
    expect(
      await last(`${setup()}SELECT set_config('synthetic.completed',${publish}::text,true);
      SELECT set_config('synthetic.destination',${destination}::text,true);
      SELECT eb_private.fn_portable_restore_purge(${personalStage});SELECT eb_private.fn_portable_restore_purge(${budgetStage});
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES(current_setting('synthetic.destination')::uuid,'${id(2)}','owner');
      DELETE FROM public.budget_access WHERE budget_id=current_setting('synthetic.destination')::uuid AND user_id='${id(1)}';
      SELECT ${publish}=current_setting('synthetic.completed')::jsonb,(SELECT count(*) FROM eb_private.portable_restore_sessions),
      (SELECT count(*) FROM public.budget_access WHERE budget_id=current_setting('synthetic.destination')::uuid AND user_id='${id(1)}');`),
    ).toBe("t|0|0");
  });
  it("emits a recognized personal restore marker and rebuilds authorized native revisions", async () => {
    expect(
      await last(`${setup()}SELECT ${publish};SELECT public.fn_changes_read(${json({ scope: { kind: "personal", id: id(1) }, afterRevision: 0 })})->>'state',
      (SELECT entity_kind||'|'||operation FROM public.scope_changes WHERE scope_kind='personal' AND revision=2),
      eb_private.fn_change_message('personal','${id(1)}',2)->>'event',
      (SELECT count(*) FROM public.scope_revisions WHERE kind='budget' AND id=${destination});`),
    ).toBe("changes|restore|invalidate|change|1");
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "commits one publication under concurrent identical requests: %s",
    async (isolation) => {
      const output = await database.sql(
        `BEGIN;${auth()}${setup({ budgetOnly: true })}SELECT current_setting('synthetic.publish_request');COMMIT;`,
      );
      const value: unknown = JSON.parse(output.split("\n").at(-2) ?? "null");
      const outcomes = await synchronizedSql(
        database,
        isolation,
        [1, 2].map(() => ({
          prepare: "",
          run: `${auth()}DO $race$ BEGIN
      PERFORM set_config('synthetic.result',eb_private.fn_portable_restore_publish(${json(value)})::text,true);
      EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.result','retry',true);END $race$;
      SELECT current_setting('synthetic.result')`,
        })),
      );
      const receipt = await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_publish(${json(value)});COMMIT;`,
      );
      const expected = receipt.split("\n").at(-2);
      expect(
        outcomes.filter((v) => v !== "retry").every((v) => v === expected),
      ).toBe(true);
      expect(outcomes.filter((v) => v !== "retry")).not.toHaveLength(0);
      expect(
        await database.sql(
          `SELECT count(*) FROM eb_private.portable_restore_publications WHERE request_id='${id(41100)}'`,
        ),
      ).toBe("1");
      // Each race has committed durable state; remove only its exact synthetic rows.
      await database.sql(`BEGIN;${auth()}
      DELETE FROM public.change_delivery WHERE scope_kind='personal' AND scope_id='${id(1)}';DELETE FROM public.scope_changes WHERE scope_kind='personal' AND scope_id='${id(1)}';
      DELETE FROM public.change_delivery WHERE scope_kind='budget' AND scope_id<>'${budget}';DELETE FROM public.scope_changes WHERE scope_kind='budget' AND scope_id<>'${budget}';
      DELETE FROM public.budgets WHERE id<>'${budget}';DELETE FROM public.scope_revisions WHERE kind='budget' AND id<>'${budget}';
      UPDATE public.scope_revisions SET revision=0 WHERE kind='personal' AND id='${id(1)}';
      DELETE FROM eb_private.portable_restore_publications WHERE request_id='${id(41100)}';
      SELECT eb_private.fn_portable_restore_purge(id) FROM eb_private.portable_restore_sessions;
      DELETE FROM public.notification_kind_preferences WHERE user_id='${id(1)}';COMMIT;`);
    },
  );
  it("rejects malformed publication envelopes without any partial write", async () => {
    for (const value of [
      null,
      {},
      { requestId: id(41100), stageId: null, preferences: {} },
      { requestId: id(41100), stageId: id(1), preferences: {}, actorId: id(2) },
    ])
      expect(
        await last(
          `${invalid(`eb_private.fn_portable_restore_publish(${json(value)})`)}SELECT count(*) FROM eb_private.portable_restore_publications;`,
        ),
      ).toBe("0");
  });
  it("refuses receipt replay after the destination instance changes", async () => {
    expect(
      await last(
        `${setup()}SELECT ${publish};UPDATE eb_private.identity_state SET instance_id='${id(41200)}';${refuse(`PERFORM ${publish}`, "42501", "EB_DENIED")}SELECT count(*) FROM eb_private.portable_restore_publications;`,
      ),
    ).toBe("1");
  });
  it("checks expiry again after staging changes to discarding", async () => {
    expect(
      await last(`${setup()}CREATE FUNCTION pg_temp.expire_disposal() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_disposal_expiry AFTER UPDATE OF state ON eb_private.portable_restore_sessions FOR EACH ROW WHEN(NEW.state='discarding') EXECUTE FUNCTION pg_temp.expire_disposal();
      ${refuse(`PERFORM ${publish}`, "55000", "EB_RECOVERY_FAILED")}SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT bool_and(state='rows-ready' AND expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("1|0|t");
  });
  it("rolls back publication when the personal revision is exhausted", async () => {
    expect(
      await last(`UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';${setup()}
      ${refuse(`PERFORM ${publish}`, "22003", "EB_REVISION_OVERFLOW")}SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.notifications),(SELECT count(*) FROM eb_private.portable_restore_publications);`),
    ).toBe("1|0|0");
  });
  it("keeps the native financial refusal and rolls back before granting any new ownership", async () => {
    expect(
      await last(`${setup({ budgetRows: { account: [{ ...account, balance: "123", last_modified_by: null, last_modified_by_attribution_id: null }] } })}${invalid(publish)}
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts),(SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT interface_language FROM public.user_settings WHERE user_id='${id(1)}');`),
    ).toBe("1|0|0|en");
  });
  it("rebuilds affected personal asset revisions while retaining unrelated current assets", async () => {
    expect(
      await last(`INSERT INTO public.asset_revisions(owner_user_id,kind,revision) VALUES('${id(1)}','theme-list',4);
      ${setup({ rows: { "user-theme": [theme], "user-settings": [{ ...settings, theme_id: theme.id }] } })}SELECT ${publish};
      SELECT (SELECT count(*) FROM public.user_themes),(SELECT revision FROM public.asset_revisions WHERE owner_user_id='${id(1)}' AND kind='theme-list'),
      (SELECT theme_id IS NOT NULL AND version=2 FROM public.user_settings WHERE user_id='${id(1)}');`),
    ).toBe("1|5|t");
  });
  it("exposes neither the publisher nor its durable receipt table to application or service roles", async () => {
    expect(
      await database.sql(
        `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.fn_portable_restore_publish(jsonb)'::regprocedure`,
      ),
    ).toBe("t|t|f|f|f");
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT relrowsecurity,has_table_privilege('${role}',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') FROM pg_class WHERE oid='eb_private.portable_restore_publications'::regclass`,
        ),
      ).toBe("t|f");
  });
});
