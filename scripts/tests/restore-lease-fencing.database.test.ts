import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  open,
  target,
  budgetRow,
  encodedRow,
  runRestoreControl,
} from "./portable-restore-fixture.js";
import { setup, budgetStage } from "./restore-publication-fixture.js";

const renew = `public.fn_restore_stage(jsonb_build_object('operation','renew','stageId',${target}))`;
const append = (bytes = encodedRow(budgetRow)) =>
  `public.fn_restore_stage(${json({ operation: "append", entity: "budget", offset: 0, payload: bytes.toString("base64") })}||jsonb_build_object('stageId',${target}))`;
const expireDuringExtension = `
 CREATE FUNCTION pg_temp.delay_restore_extension() RETURNS trigger LANGUAGE plpgsql AS $pause$
 BEGIN PERFORM pg_sleep(greatest(0,extract(epoch FROM current_setting('synthetic.old_deadline')::timestamptz-clock_timestamp()))::double precision+0.02);RETURN NEW;END $pause$;
 CREATE TRIGGER synthetic_delay_restore BEFORE UPDATE ON eb_private.portable_restore_sessions
  FOR EACH ROW WHEN(NEW.expires_at>OLD.expires_at) EXECUTE FUNCTION pg_temp.delay_restore_extension();`;
const deadline = (selected = target) => `
 UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=${selected};
 SELECT set_config('synthetic.old_deadline',(SELECT expires_at::text FROM eb_private.portable_restore_sessions WHERE id=${selected}),true);`;
const progress = `SELECT (SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
 (SELECT count(*) FROM eb_private.portable_restore_receipts WHERE stage_id=${target}),
 (SELECT count(*) FROM eb_private.portable_restore_fragments WHERE stage_id=${target}),
 (SELECT sum(byte_count) FROM eb_private.portable_restore_streams WHERE stage_id=${target}),
 (SELECT expires_at<=clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target});`;

describe("restore extension retains its original deadline", () => {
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

  it.each(["complete-row", "fragment"] as const)(
    "rolls back %s data and its receipt when extension outlives the old lease",
    async (kind) => {
      const bytes =
        kind === "complete-row" ? encodedRow(budgetRow) : Buffer.from("{");
      expect(
        await last(`${open()}${expireDuringExtension}${deadline()}
      ${refuse(`PERFORM ${append(bytes)}`, "55000", "EB_RECOVERY_FAILED")}${progress}`),
      ).toBe("0|0|0|0|t");
    },
  );

  it("rolls back an individual lease extension instead of reviving expired work", async () => {
    expect(
      await last(`${open()}${expireDuringExtension}${deadline()}
      ${refuse(`PERFORM ${renew}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT expires_at::text=current_setting('synthetic.old_deadline'),expires_at<=clock_timestamp()
       FROM eb_private.portable_restore_sessions WHERE id=${target};`),
    ).toBe("t|t");
  });

  it("rolls back all selected leases when a different archive has the earlier deadline", async () => {
    expect(
      await last(`${setup()}${expireDuringExtension}${deadline(budgetStage)}
      SELECT set_config('synthetic.old_leases',(SELECT jsonb_object_agg(id,expires_at::text)::text FROM eb_private.portable_restore_sessions),true);
      ${refuse(`PERFORM ${renew}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT jsonb_object_agg(id,expires_at::text) FROM eb_private.portable_restore_sessions)=current_setting('synthetic.old_leases')::jsonb,
        (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target}),
        (SELECT expires_at<=clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${budgetStage});`),
    ).toBe("t|t|t");
  });

  it.each(["renew", "append"] as const)(
    "rechecks the original %s deadline after post-extension authorization",
    async (operation) => {
      expect(
        await last(`${open()}
      CREATE FUNCTION pg_temp.arm_restore_delay() RETURNS trigger LANGUAGE plpgsql AS $arm$
        BEGIN PERFORM set_config('synthetic.delay_armed','yes',true);RETURN NEW;END $arm$;
      CREATE TRIGGER synthetic_arm_restore BEFORE UPDATE ON eb_private.portable_restore_sessions
        FOR EACH ROW WHEN(NEW.expires_at>OLD.expires_at) EXECUTE FUNCTION pg_temp.arm_restore_delay();
      CREATE FUNCTION pg_temp.delay_restore_authority() RETURNS trigger LANGUAGE plpgsql AS $delay$
        BEGIN IF current_setting('synthetic.delay_armed',true)='yes' THEN
          PERFORM set_config('synthetic.delay_armed','no',true);
          PERFORM pg_sleep(greatest(0,extract(epoch FROM current_setting('synthetic.old_deadline')::timestamptz-clock_timestamp()))::double precision+0.02);
        END IF;RETURN NULL;END $delay$;
      CREATE TRIGGER synthetic_delay_authority AFTER UPDATE ON eb_private.identity_state
        FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.delay_restore_authority();
      ${deadline()}
      ${refuse(`PERFORM ${operation === "renew" ? renew : append()}`, "55000", "EB_RECOVERY_FAILED")}${progress}`),
      ).toBe("0|0|0|0|t");
    },
  );

  it("retains a healthy committed chunk's exact receipt and does not extend on replay", async () => {
    expect(
      await last(`${open()}
      SELECT set_config('synthetic.receipt',${append()}::text,true);
      SELECT set_config('synthetic.live_lease',(SELECT expires_at::text FROM eb_private.portable_restore_sessions WHERE id=${target}),true);
      SELECT ${append()}=current_setting('synthetic.receipt')::jsonb,
        (SELECT expires_at::text=current_setting('synthetic.live_lease') FROM eb_private.portable_restore_sessions WHERE id=${target}),
        (SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${target});`),
    ).toBe("t|t|1");
  });

  it("extends every healthy selected lease without changing archived rows", async () => {
    expect(
      await last(`${setup()}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 minute';
      SELECT ${renew};
      SELECT count(*)=2 AND bool_and(expires_at>clock_timestamp()+interval '59 minutes'),
        (SELECT count(*) FROM eb_private.portable_restore_rows) FROM eb_private.portable_restore_sessions;`),
    ).toBe("t|7");
  });

  it("leaves a failed extension eligible for the existing bounded cleanup", async () => {
    expect(
      await last(`${open()}${expireDuringExtension}${deadline()}
      ${refuse(`PERFORM ${append()}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT eb_private.fn_portable_restore_purge(${target},true)->>'state';`),
    ).toBe("absent");
  });
});
