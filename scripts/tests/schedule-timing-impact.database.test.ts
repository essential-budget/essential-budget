import {
  classifyScheduleTimingChange,
  lastPositionOnOrBefore,
  type ScheduleTiming,
} from "../../packages/core/src/schedules.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scheduleTimingImpactSchema } from "../../packages/core/src/schedule-timing-impact.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";
import { references } from "./flow-deletion-fixture.js";
const timing = {
  kind: "monthly",
  startDate: "2026-10-01",
  endDate: null,
  startingPosition: 1,
  intervalEvery: 1,
  monthDays: [1],
} satisfies ScheduleTiming;
const request = {
  budgetId: budget,
  flowId: id(50),
  scheduleId: id(60),
  timing,
};
const empty = {
  occurrenceChanges: 0,
  resolvedOccurrences: 0,
  deletedOccurrences: 0,
  history: 0,
  transactions: 0,
  linkedReceipts: 0,
  receiptPostings: 0,
};
const affected = {
  ...empty,
  occurrenceChanges: 1,
  transactions: 1,
  linkedReceipts: 1,
  receiptPostings: 1,
};
describe("current schedule timing impact", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    const candidate = await DisposableDatabase.create();
    try {
      await candidate.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await candidate.sql(migrationTransaction(manifest, "hosted", sources));
      database = candidate;
    } catch (error) {
      await candidate.dispose();
      throw error;
    }
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const rows =
    fixture + seed + schedules + dependencies + relations + references;
  async function read(actor = 1, setup = "", target: unknown = request) {
    const output = await database.sql(
      `BEGIN;${rows}${setup}${claims(actor)}SELECT public.fn_schedule_timing_read(${json(target)});ROLLBACK;`,
    );
    return scheduleTimingImpactSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    actor: number | null = 1,
    setup = "",
    target: unknown = request,
  ) {
    const code = message === "EB_INVALID_INPUT" ? "22023" : "42501";
    await database.sql(`BEGIN;${rows}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_schedule_timing_read(${json(target)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected schedule impact rejection';END $assert$;ROLLBACK;`);
  }
  it.each([1, 2, 4])(
    "writer %s receives only the target schedule's current dependencies",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        permission: actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        flow: { id: id(50), version: 1 },
        scheduleId: id(60),
        timing,
        change: { kind: "reset" },
        affected,
      });
      expect(result.flow.schedules.map((schedule) => schedule.id)).toEqual(
        [60, 66, 67, 68].map(id),
      );
    },
  );
  it.each([
    { number: 66, state: "resolvedOccurrences" },
    { number: 67, state: "deletedOccurrences" },
  ])(
    "counts $state history only for selected schedule $number",
    async ({ number, state }) => {
      expect(
        (await read(1, "", { ...request, scheduleId: id(number) })).affected,
      ).toEqual({ ...empty, [state]: 1, history: 1 });
    },
  );
  it("does not double-count history reached by both its live link and marker", async () => {
    expect(
      (await read(1, "", { ...request, scheduleId: id(66) })).affected.history,
    ).toBe(1);
  });
  it("includes marker history after both live links are detached", async () => {
    expect(
      (
        await read(
          1,
          `UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(280)}';`,
          { ...request, scheduleId: id(66) },
        )
      ).affected,
    ).toEqual({ ...empty, resolvedOccurrences: 1, history: 1 });
  });
  it("includes history connected only through the target occurrence change", async () => {
    const setup = `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,change_id)
      SELECT '${id(282)}','${budget}',NULL,'${id(68)}',NULL,1,'resolved','2026-10-04','2026-10-04','Synthetic change-only history',-4,
      account_snapshot,category_snapshot,'{"id":"${id(68)}","flowId":"${id(50)}","amount":14,"timing":{"kind":"one-time","oneTimeDate":"2026-10-04","startingPosition":1,"endDate":null}}','${id(71)}'
      FROM public.history WHERE id='${id(90)}';SET CONSTRAINTS ALL IMMEDIATE;`;
    expect(
      (await read(1, setup, { ...request, scheduleId: id(68) })).affected,
    ).toEqual({ ...empty, occurrenceChanges: 1, history: 1 });
    expect((await read(1, setup)).affected).toEqual(affected);
  });
  it("counts fully detached history by its stable schedule identity", async () => {
    const setup = `DELETE FROM public.schedule_positions WHERE schedule_id='${id(66)}';
      UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL,change_id=NULL WHERE id='${id(280)}';`;
    expect(
      (await read(1, setup, { ...request, scheduleId: id(66) })).affected,
    ).toEqual({ ...empty, history: 1 });
  });
  it("counts fully detached payments and receipts by their stable schedule identity", async () => {
    const setup = `UPDATE public.transactions SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(80)}';
      UPDATE public.receipts SET live_schedule_id=NULL WHERE id='${id(230)}';
      UPDATE public.receipt_postings SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(231)}';
      SET CONSTRAINTS ALL IMMEDIATE;`;
    expect((await read(1, setup)).affected).toEqual(affected);
  });
  it("reports an unused schedule without counting its neighboring schedules or flow mappings", async () => {
    const result = await read(
      1,
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(76)}','${budget}','${id(50)}',0,'one-time','2026-11-08');`,
      { ...request, scheduleId: id(76) },
    );
    expect(result.affected).toEqual(empty);
    expect(result.flow.schedules).toHaveLength(5);
  });
  it("returns current flow and schedule versions and scope revision", async () => {
    const result = await read(
      1,
      `UPDATE public.flows SET version=3 WHERE id='${id(50)}';UPDATE public.schedules SET version=4 WHERE id='${id(60)}';UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';`,
    );
    expect(result.flow.version).toBe(3);
    expect(
      result.flow.schedules.find((row) => row.id === id(60))?.version,
    ).toBe(4);
    expect(result.scopeRevision).toBe(7);
  });
  it.each(
    [
      { ...request, scheduleId: id(61) },
      { ...request, flowId: id(51) },
      { ...request, flowId: id(999) },
      { ...request, scheduleId: id(999) },
      { ...request, budgetId: id(999) },
    ].map((target) => ({ target })),
  )("refuses missing or mismatched targets $target", async ({ target }) => {
    await refuses("EB_DENIED", 1, "", target);
  });
  it("does not leak a schedule from another budget even when the reader owns both", async () => {
    const setup = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(42)}','${id(21)}','Synthetic foreign','expense');INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(57)}','${id(21)}','${id(34)}','${id(42)}','Synthetic foreign');INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(79)}','${id(21)}','${id(57)}',10,'one-time','2026-10-01');`;
    await refuses("EB_DENIED", 1, setup, { ...request, scheduleId: id(79) });
    await refuses("EB_DENIED", 1, setup, {
      ...request,
      flowId: id(57),
      scheduleId: id(79),
    });
  });
  it("preserves viewer, unrelated administrator, membership and session boundaries", async () => {
    await refuses("EB_DENIED", 6);
    await refuses("EB_DENIED", 5);
    await refuses("EB_MEMBERSHIP_REQUIRED", 3);
    await refuses("EB_UNAUTHENTICATED", null);
    await refuses(
      "EB_DENIED",
      2,
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      2,
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_UNAUTHENTICATED",
      2,
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
    );
  });
  it.each(
    [
      null,
      [],
      {},
      { ...request, flowId: "invalid" },
      { ...request, scheduleId: "invalid" },
      { ...request, budgetId: 7 },
      { ...request, userId: id(1) },
      { ...request, limit: 0 },
      { ...request, timing: null },
      { ...request, timing: { ...timing, monthDays: [1, 1] } },
      { ...request, timing: { ...timing, endDate: "2026-09-30" } },
      {
        ...request,
        timing: { ...timing, startingPosition: Number.MAX_SAFE_INTEGER + 1 },
      },
    ].map((target) => ({ target })),
  )(
    "refuses malformed or client identity input $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("leaves financial, reference, revision and delivery rows unchanged", async () => {
    const tables = [
      "accounts",
      "flows",
      "schedules",
      "schedule_positions",
      "occurrence_changes",
      "history",
      "transactions",
      "receipts",
      "receipt_postings",
      "product_mappings",
      "receipt_sync_rules",
      "source_identities",
      "bank_transactions",
      "import_batches",
      "scope_revisions",
      "scope_changes",
      "mutation_receipts",
      "change_delivery",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry)::text) FROM public.${table} entry)`).join(",")})`;
    const output = await database.sql(
      `BEGIN;${rows}SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}SELECT public.fn_schedule_timing_read(${json(request)});RESET ROLE;SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`,
    );
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toBe(true);
  });
  it("exposes only a stable authenticated read with a hardened search path", async () => {
    const output = await database.sql(
      `SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_schedule_timing_read(jsonb)','EXECUTE'),'anon',has_function_privilege('anon','public.fn_schedule_timing_read(jsonb)','EXECUTE'),'service',has_function_privilege('service_role','public.fn_schedule_timing_read(jsonb)','EXECUTE'),'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig) FROM pg_proc p WHERE p.oid='public.fn_schedule_timing_read(jsonb)'::regprocedure;`,
    );
    expect(JSON.parse(output)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
    });
  });
  it("counts only positions beyond an inclusive truncation, including detached records", async () => {
    const extra = `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days)
      VALUES ('${id(76)}','${budget}','${id(50)}',10,'monthly','2026-01-01',1,'{1}');
      ${[1, 3, 5]
        .map(
          (position) => `
        INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(600 + position)}','${budget}','${id(50)}','${id(76)}',${position},'{"amount":5}');
        INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${id(800 + position)}','${budget}',NULL,'${id(76)}',NULL,${position},'2026-01-01',10,'manual','applied');
        INSERT INTO public.receipts(id,budget_id,currency,schedule_id,position) VALUES ('${id(700 + position)}','${budget}','JPY','${id(76)}',${position});
        INSERT INTO public.receipt_postings(id,budget_id,receipt_id,schedule_id,position,transaction_id,amount,state) VALUES ('${id(900 + position)}','${budget}','${id(700 + position)}','${id(76)}',${position},'${id(800 + position)}',10,'applied');
      `,
        )
        .join("\n")}
      ${[2, 4, 6]
        .map(
          (position) => `
        INSERT INTO public.history(id,budget_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
          SELECT '${id(1000 + position)}','${budget}','${id(76)}',${position},'${position === 4 ? "deleted" : "resolved"}','2026-01-01','2026-01-01','Synthetic frozen event',-10,
          account_snapshot,category_snapshot,'{"id":"${id(76)}","flowId":"${id(50)}","amount":10,"timing":{"kind":"monthly","startDate":"2026-01-01","startingPosition":1,"intervalEvery":1,"monthDays":[1],"endDate":null}}' FROM public.history WHERE id='${id(90)}';
      `,
        )
        .join("\n")}
      INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES
        ('${budget}','${id(76)}',2,'resolved','${id(1002)}'),('${budget}','${id(76)}',4,'deleted','${id(1004)}'); SET CONSTRAINTS ALL IMMEDIATE;`;
    const next = { ...timing, startDate: "2026-01-01", endDate: "2026-03-01" };
    const result = await read(1, extra, {
      ...request,
      scheduleId: id(76),
      timing: next,
    });
    expect(result.change).toEqual({
      kind: "truncate",
      cutoff: "2026-03-01",
      lastKeptPosition: 3,
    });
    expect(result.affected).toEqual({
      occurrenceChanges: 1,
      resolvedOccurrences: 0,
      deletedOccurrences: 1,
      history: 2,
      transactions: 1,
      linkedReceipts: 1,
      receiptPostings: 1,
    });
    const first = await read(1, extra, {
      ...request,
      scheduleId: id(76),
      timing: { ...next, endDate: "2026-01-01" },
    });
    expect(first.affected).toEqual({
      occurrenceChanges: 2,
      resolvedOccurrences: 1,
      deletedOccurrences: 1,
      history: 3,
      transactions: 2,
      linkedReceipts: 2,
      receiptPostings: 2,
    });
    for (const endDate of [null, "2026-12-01", "2026-06-01"]) {
      const unchanged = await read(
        1,
        extra +
          `UPDATE public.schedules SET end_date='2026-06-01' WHERE id='${id(76)}';`,
        { ...request, scheduleId: id(76), timing: { ...next, endDate } },
      );
      expect(unchanged.change).toEqual({ kind: "unchanged" });
      expect(unchanged.affected).toEqual(empty);
    }
  });
  it("normalizes selections and classifies changed starting positions before every end shortcut", async () => {
    const setup = `UPDATE public.schedules SET kind='monthly',one_time_date=NULL,start_date='2026-10-01',interval_every=1,month_days='{1,32}',end_date='2026-12-31' WHERE id='${id(60)}';`;
    for (const endDate of [null, "2026-12-31", "2027-12-31", "2026-10-31"]) {
      const proposed = {
        ...timing,
        monthDays: [32, 1],
        startingPosition: 2,
        endDate,
      };
      const result = await read(1, setup, { ...request, timing: proposed });
      expect(result.timing).toEqual({ ...proposed, monthDays: [1, 32] });
      expect(result.change).toEqual({ kind: "reset" });
      expect(result.affected).toEqual(affected);
    }
  });
  it("matches bounded SQL cutoffs and classification to pure calendar fixtures", async () => {
    const cases: ScheduleTiming[] = [
      {
        kind: "one-time",
        oneTimeDate: "2024-02-29",
        startingPosition: 7,
        endDate: null,
      },
      {
        ...timing,
        startDate: "2024-01-15",
        monthDays: [32, 1, 15, 31],
        startingPosition: 4,
        intervalEvery: 2,
      },
      { ...timing, startDate: "2024-01-31", monthDays: [1], intervalEvery: 3 },
      {
        kind: "weekly",
        startDate: "2024-01-06",
        weekdays: [2],
        intervalEvery: 3,
        startingPosition: 4,
        endDate: null,
      },
      {
        kind: "weekly",
        startDate: "0001-01-01",
        weekdays: [1, 2, 7],
        intervalEvery: 1,
        startingPosition: 1,
        endDate: null,
      },
      {
        kind: "weekly",
        startDate: "9999-12-29",
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        intervalEvery: 1,
        startingPosition: 1,
        endDate: null,
      },
      {
        ...timing,
        startDate: "9999-01-01",
        intervalEvery: 10000,
        monthDays: [1, 32],
      },
      {
        ...timing,
        startDate: "0001-01-01",
        monthDays: Array.from({ length: 32 }, (_, i) => i + 1),
      },
      {
        ...timing,
        startDate: "0001-01-01",
        startingPosition: Number.MAX_SAFE_INTEGER,
        intervalEvery: 10000,
      },
    ];
    const cutoffs = [
      "0001-01-01",
      "2024-01-01",
      "2024-01-15",
      "2024-01-31",
      "2024-02-28",
      "2024-02-29",
      "2024-04-01",
      "9999-12-31",
    ];
    const comparisons = cases.flatMap((old) =>
      cutoffs
        .filter(
          (cutoff) =>
            old.startingPosition !== Number.MAX_SAFE_INTEGER ||
            cutoff === "0001-01-01",
        )
        .map((cutoff) => ({
          old,
          cutoff,
          expected: lastPositionOnOrBefore(old, cutoff),
        })),
    );
    const actual = JSON.parse(
      await database.sql(
        `SELECT jsonb_agg(eb_private.fn_last_schedule_position(v->'old',(v->>'cutoff')::date) ORDER BY ordinal) FROM jsonb_array_elements(${json(comparisons)}) WITH ORDINALITY rows(v,ordinal)`,
      ),
    );
    expect(actual).toEqual(comparisons.map((v) => v.expected));
    const changes = cases
      .filter((old) => old.startingPosition !== Number.MAX_SAFE_INTEGER)
      .flatMap((old) => {
        const start = old.kind === "one-time" ? old.oneTimeDate : old.startDate;
        return cutoffs
          .filter((cutoff) => cutoff >= start)
          .flatMap((endDate) => [
            { old, next: { ...old, endDate } },
            { old: { ...old, endDate }, next: old },
            {
              old,
              next: {
                ...old,
                endDate,
                startingPosition: old.startingPosition + 1,
              },
            },
          ]);
      });
    const classified = JSON.parse(
      await database.sql(
        `SELECT jsonb_agg(eb_private.fn_schedule_timing_change(v->'old',v->'next') ORDER BY ordinal) FROM jsonb_array_elements(${json(changes)}) WITH ORDINALITY rows(v,ordinal)`,
      ),
    );
    expect(classified).toEqual(
      changes.map(({ old, next }) => classifyScheduleTimingChange(old, next)),
    );
  });
  it("rejects unsafe position overflow and malformed private helper input", async () => {
    const overflow = { ...timing, startingPosition: Number.MAX_SAFE_INTEGER };
    await database.sql(
      `DO $test$ BEGIN BEGIN PERFORM eb_private.fn_last_schedule_position(${json(overflow)},DATE '2026-11-01');EXCEPTION WHEN numeric_value_out_of_range THEN IF SQLERRM='EB_AMOUNT_OVERFLOW' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Position overflow accepted';END $test$;`,
    );
    for (const input of [
      null,
      {},
      { ...timing, monthDays: [1, 1] },
      { ...timing, intervalEvery: 0 },
    ]) {
      await database.sql(
        `DO $test$ BEGIN BEGIN PERFORM eb_private.fn_last_schedule_position(${json(input)},DATE '2026-11-01');EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Invalid timing accepted';END $test$;`,
      );
    }
    for (const cutoff of [
      "NULL::date",
      "DATE '0001-01-01 BC'",
      "DATE '10000-01-01'",
    ]) {
      await database.sql(
        `DO $test$ BEGIN BEGIN PERFORM eb_private.fn_last_schedule_position(${json(timing)},${cutoff});EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Invalid cutoff accepted';END $test$;`,
      );
    }
  });
  it("does not mask an unexpected occurrence-lookup failure", async () => {
    await database.sql(`BEGIN;CREATE OR REPLACE FUNCTION eb_private.fn_schedule_occurrence_date(input jsonb,occurrence_position jsonb) RETURNS date LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $body$ BEGIN RAISE EXCEPTION 'SYNTHETIC_LOOKUP_FAILURE' USING ERRCODE='22023';END $body$;
      DO $test$ BEGIN BEGIN PERFORM eb_private.fn_last_schedule_position(${json(timing)},DATE '2026-11-01');EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='SYNTHETIC_LOOKUP_FAILURE' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Unexpected lookup failure swallowed';END $test$;ROLLBACK;`);
  });
  it("keeps bounded classification helpers private and calendar settings independent", async () => {
    for (const helper of [
      "eb_private.fn_last_schedule_position(jsonb,date)",
      "eb_private.fn_schedule_timing_change(jsonb,jsonb)",
    ]) {
      for (const role of ["anon", "authenticated", "service_role"])
        expect(
          await database.sql(
            `SELECT has_function_privilege('${role}','${helper}','EXECUTE')`,
          ),
        ).toBe("f");
    }
    for (const zone of ["UTC", "America/New_York", "Pacific/Apia"]) {
      const old = {
        ...timing,
        startDate: "2011-12-01",
        monthDays: [30, 31, 32],
      };
      const output = await database.sql(
        `BEGIN;SET LOCAL TIME ZONE '${zone}';SET LOCAL datestyle='SQL, DMY';SELECT eb_private.fn_schedule_timing_change(${json(old)},${json({ ...old, endDate: "2011-12-30" })});ROLLBACK;`,
      );
      expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual({
        kind: "truncate",
        cutoff: "2011-12-30",
        lastKeptPosition: 1,
      });
    }
  });
});
