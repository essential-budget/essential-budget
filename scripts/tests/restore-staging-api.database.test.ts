import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { setup, budgetStage } from "./restore-publication-fixture.js";
import {
  requireRestoreStageResult,
  restoreStageResultSchema,
} from "../../packages/core/src/restore-staging.js";
import {
  auth,
  budgetRow,
  encodedRow,
  manifest,
  runRestoreControl,
  target,
} from "./portable-restore-fixture.js";

const call = (operation: string, extra: Record<string, unknown> = {}) =>
  `public.fn_restore_stage(${json({ operation, ...extra })}||jsonb_build_object('stageId',${target}))`;
const begin = `public.fn_restore_stage(${json({ operation: "begin", requestId: id(42000), manifest: manifest() })})`;
const open = `SET LOCAL ROLE authenticated;SELECT set_config('synthetic.restore',(${begin}->>'stageId'),true);`;
const append = (entity: string, row: unknown) =>
  call("append", {
    entity,
    offset: 0,
    payload: encodedRow(row).toString("base64"),
  });
const selection = `public.fn_restore_stage(jsonb_build_object('operation','select','stageId',${target},'selectedStageIds',jsonb_build_array(${target})))`;
const prepare = `${open}
 SELECT ${append("budget", budgetRow)};
 SELECT ${append("budget-guard", { budget_id: budget, currency_locked: false })};
 SELECT ${call("finish")};SELECT ${selection};`;
const projected = `${prepare}SELECT ${call("project", { offset: 0 })};`;

describe("current-member restore staging RPC", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest: migrations, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(migrations, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("shares the actual SQL result shapes with the portable boundary", async () => {
    for (const operation of [
      "finish",
      "status",
      "renew",
      "review",
      "discard",
    ] as const) {
      const reply: unknown = JSON.parse(
        (await last(`${projected}SELECT ${call(operation)};`))!,
      );
      const stageId = restoreStageResultSchema.parse(reply).stageId;
      expect(requireRestoreStageResult({ operation, stageId }, reply)).toEqual(
        reply,
      );
    }
  });

  it("renews every selected archive together and refuses an expired peer atomically", async () => {
    expect(
      await last(`${setup()}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 minute';
      SET LOCAL ROLE authenticated;SELECT ${call("renew")};RESET ROLE;
      SELECT count(*)=2 AND bool_and(expires_at>clock_timestamp()+interval '59 minutes') FROM eb_private.portable_restore_sessions;`),
    ).toBe("t");
    expect(
      await last(`${setup()}
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 minute';
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${budgetStage};
      SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${call("renew")}`, "55000", "EB_RECOVERY_FAILED")}
      RESET ROLE;SELECT bool_and(expires_at<clock_timestamp()+interval '2 minutes') FROM eb_private.portable_restore_sessions;`),
    ).toBe("t");
  });

  it("lets a current member stage, prepare and review without changing live rows", async () => {
    const result = await last(`${projected}
      SELECT ${call("review")};`);
    const review: unknown = JSON.parse(result!);
    expect(review).toMatchObject({
      operation: "review",
      state: "reviewed",
      validation: {
        state: "native-validated",
        selectedStages: 1,
        sourceRows: 2,
        budgets: 1,
      },
      images: { state: "images-verified", images: 0 },
      preferences: { personalStageId: null },
    });
    expect(
      await last(`${projected}SELECT ${call("review")};RESET ROLE;
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.budget_access),
       (SELECT count(*) FROM eb_private.portable_restore_publications),(SELECT count(*) FROM public.jobs);`),
    ).toBe("1|4|0|0");
  });

  it("permits members without source-budget access because imports create new budgets", async () => {
    expect(
      await last(
        `${auth(5)}${projected}SELECT ${call("review")}->'validation'->>'budgets';`,
      ),
    ).toBe("1");
  });

  it("replays the original begin and binds its request identifier", async () => {
    expect(
      await last(
        `${open}SELECT (${begin}->>'stageId')::uuid=${target},${begin}->>'requestId';`,
      ),
    ).toBe(`t|${id(42000)}`);
    expect(
      await last(`${open}
      ${refuse(`PERFORM public.fn_restore_stage(${json({ operation: "begin", requestId: id(42000), manifest: { ...manifest(), createdAt: "2026-01-03T03:04:05.000Z" } })})`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      SELECT ${call("status")}->>'state';`),
    ).toBe("receiving");
  });

  it("replays exact chunks, sealing, selection and last projection receipts", async () => {
    expect(
      await last(`${projected}
      SELECT ${append("budget", budgetRow)}->>'rows';
      SELECT ${call("finish")}->>'state';
      SELECT ${selection}->>'rows';
      SELECT ${call("project", { offset: 0 })}->>'nextOffset';`),
    ).toBe("2");
    expect(
      await last(`${projected}
      ${refuse(`PERFORM ${append("budget", { ...budgetRow, name: "Changed" })}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      SELECT ${call("status")}->>'projectionOffset';`),
    ).toBe("2");
  });

  it("returns bounded progress without row payloads, claims or credentials", async () => {
    const status: unknown = JSON.parse(
      (await last(`${prepare}SELECT ${call("status")};`))!,
    );
    expect(status).toMatchObject({
      operation: "status",
      state: "rows-ready",
      sourceId: budget,
      generationId: id(2000),
      scope: "budget",
      projectionOffset: 0,
      selectedStageIds: [expect.any(String)],
      streams: [
        { entity: "budget", rows: 1, pendingBytes: 0 },
        { entity: "budget-guard", rows: 1, pendingBytes: 0 },
      ],
    });
    expect(Object.keys(status as object).sort()).toEqual([
      "expiresAt",
      "generationId",
      "operation",
      "projectionOffset",
      "scope",
      "selectedStageIds",
      "sourceId",
      "stageId",
      "state",
      "streams",
    ]);
    expect(JSON.stringify(status)).not.toContain("Synthetic source");
  });

  it("extends a live lease and reports the new expiration", async () => {
    expect(
      await last(`${open}RESET ROLE;
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 minute' WHERE id=${target};
      SET LOCAL ROLE authenticated;SELECT ${call("renew")};RESET ROLE;
      SELECT expires_at>clock_timestamp()+interval '59 minutes' FROM eb_private.portable_restore_sessions WHERE id=${target};`),
    ).toBe("t");
  });

  it("never revives expired work during renewal or status", async () => {
    expect(
      await last(`${open}RESET ROLE;
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};
      SET LOCAL ROLE authenticated;
      ${["renew", "status"].map((op) => refuse(`PERFORM ${call(op)}`, "55000", "EB_RECOVERY_FAILED")).join("\n")}
      RESET ROLE;SELECT expires_at<clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target};`),
    ).toBe("t");
  });

  it("discards expired work with bounded cleanup and replays absent cleanup", async () => {
    expect(
      await last(`${prepare}RESET ROLE;
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};
      SET LOCAL ROLE authenticated;SELECT ${call("discard")};SELECT ${call("discard")}->>'state';`),
    ).toBe("absent");
  });

  it("refuses an incomplete row set and premature projection or review", async () => {
    expect(
      await last(`${open}
      ${refuse(`PERFORM ${call("finish")}`, "22023", "EB_RECOVERY_INVALID")}
      ${refuse(`PERFORM ${call("project", { offset: 0 })}`, "22023", "EB_RECOVERY_INVALID")}
      ${refuse(`PERFORM ${call("review")}`, "22023", "EB_RECOVERY_INVALID")}
      SELECT ${call("status")}->>'state';`),
    ).toBe("receiving");
  });

  it("rejects malformed operations and caller-controlled execution authority", async () => {
    const bad: unknown[] = [
      null,
      [],
      {},
      { operation: "publish" },
      { operation: "image-verify" },
      {
        operation: "begin",
        requestId: id(42000),
        manifest: manifest(),
        actorId: id(2),
      },
      {
        operation: "begin",
        requestId: id(42000),
        manifest: manifest(),
        passphrase: "Synthetic",
      },
      { operation: "status", stageId: id(42000), expiredOnly: true },
      {
        operation: "append",
        stageId: id(42000),
        entity: 1,
        offset: 0,
        payload: "eA==",
      },
      {
        operation: "append",
        stageId: id(42000),
        entity: "budget",
        offset: "0",
        payload: "eA==",
      },
      {
        operation: "append",
        stageId: id(42000),
        entity: "budget",
        offset: 0,
        payload: null,
      },
      { operation: "project", stageId: id(42000), offset: -1 },
      { operation: "select", stageId: id(42000), selectedStageIds: [null] },
      { operation: "select", stageId: id(42000), selectedStageIds: {} },
    ];
    expect(
      await last(`SET LOCAL ROLE authenticated;
      ${bad.map((v) => refuse(`PERFORM public.fn_restore_stage(${json(v)})`, "22023", "EB_RECOVERY_INVALID")).join("\n")}
      RESET ROLE;SELECT count(*) FROM eb_private.portable_restore_sessions;`),
    ).toBe("0");
  });

  it("rejects duplicate or missing selection IDs", async () => {
    expect(
      await last(`${prepare}
      ${refuse(`PERFORM public.fn_restore_stage(jsonb_build_object('operation','select','stageId',${target},'selectedStageIds',jsonb_build_array(${target},${target})))`, "22023", "EB_RECOVERY_INVALID")}
      ${refuse(`PERFORM ${call("select", { selectedStageIds: [] })}`, "22023", "EB_RECOVERY_INVALID")}
      SELECT ${call("status")}->>'state';`),
    ).toBe("rows-ready");
  });

  it("refuses overlarge and noncanonical chunks before writing progress", async () => {
    expect(
      await last(`${open}
      ${["A".repeat(87388), "eA==\n"].map((payload) => refuse(`PERFORM ${call("append", { entity: "budget", offset: 0, payload })}`, "22023", "EB_RECOVERY_INVALID")).join("\n")}
      RESET ROLE;SELECT sum(byte_count) FROM eb_private.portable_restore_streams WHERE stage_id=${target};`),
    ).toBe("0");
  });

  it("refuses a foreign member's stages for every operation", async () => {
    expect(
      await last(`${projected}${claims(2)}
      ${[
        call("append", { entity: "budget", offset: 0, payload: "eA==" }),
        call("finish"),
        selection,
        call("project", { offset: 0 }),
        ...["review", "status", "renew", "discard"].map((op) => call(op)),
      ]
        .map((sql) => refuse(`PERFORM ${sql}`, "42501", "EB_DENIED"))
        .join("\n")}
      RESET ROLE;SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${target};`),
    ).toBe("2");
  });

  it("refuses sessions removed after staging", async () => {
    expect(
      await last(`${projected}RESET ROLE;DELETE FROM auth.sessions WHERE id='${id(101)}';SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${call("review")}`, "42501", "EB_UNAUTHENTICATED")}
      ${refuse(`PERFORM ${call("discard")}`, "42501", "EB_UNAUTHENTICATED")}
      RESET ROLE;SELECT count(*) FROM eb_private.portable_restore_sessions;`),
    ).toBe("1");
  });

  it("refuses removed membership and unapproved accounts", async () => {
    expect(
      await last(`${open}RESET ROLE;DELETE FROM public.instance_members WHERE user_id='${id(1)}';SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${call("status")}`, "42501", "EB_MEMBERSHIP_REQUIRED")}
      ${claims(3)}${refuse(`PERFORM ${begin}`, "42501", "EB_MEMBERSHIP_REQUIRED")}
      RESET ROLE;SELECT count(*) FROM eb_private.portable_restore_sessions;`),
    ).toBe("1");
  });

  it("refuses a changed current instance", async () => {
    expect(
      await last(`${open}RESET ROLE;UPDATE eb_private.identity_state SET instance_id='${id(42001)}';SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${call("status")}`, "42501", "EB_DENIED")}
      ${refuse(`PERFORM ${call("discard")}`, "42501", "EB_DENIED")}
      RESET ROLE;SELECT count(*) FROM eb_private.portable_restore_sessions;`),
    ).toBe("1");
  });

  it("grants only authenticated entry and keeps materialization and attestation private", async () => {
    expect(
      await database.sql(`SELECT p.prosecdef,p.proconfig=ARRAY['search_path=pg_catalog'],
      has_function_privilege('authenticated',p.oid,'EXECUTE'),
      NOT has_function_privilege('anon',p.oid,'EXECUTE'),NOT has_function_privilege('service_role',p.oid,'EXECUTE')
      FROM pg_proc p WHERE p.oid='public.fn_restore_stage(jsonb)'::regprocedure;`),
    ).toBe("t|t|t|t|t");
    expect(
      await database.sql(`SELECT bool_and(NOT has_function_privilege('authenticated',p.oid,'EXECUTE')) FROM pg_proc p
      JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname LIKE 'fn_portable_restore_%';`),
    ).toBe("t");
  });
});
