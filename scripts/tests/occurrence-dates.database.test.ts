import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  generateScheduleDueDates,
  scheduleTimingSchema,
  type ScheduleTiming,
} from "../../packages/core/src/schedules.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { flowMutationResultSchema } from "../../packages/core/src/flows.js";
import { historyEntitySchema } from "../../packages/core/src/history.js";
const once = {
  kind: "one-time",
  oneTimeDate: "2024-02-29",
  endDate: null,
  startingPosition: 7,
} as const;
const weekly = {
  kind: "weekly",
  startDate: "2026-01-05",
  endDate: null,
  startingPosition: 4,
  intervalEvery: 2,
  weekdays: [2, 6],
} as const;
const monthly = {
  kind: "monthly",
  startDate: "2024-01-01",
  endDate: null,
  startingPosition: 1,
  intervalEvery: 1,
  monthDays: [31, 32],
} as const;
const query = (timing: unknown, position: unknown) =>
  `eb_private.fn_schedule_occurrence_date(${json(timing)},${json(position)})`;
const reject = (timing: unknown, position: unknown, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM ${query(timing, position)}; EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact occurrence-date rejection'; END $assert$;`;

describe("authoritative stable occurrence dates", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const date = async (timing: unknown, position: unknown) =>
    z
      .string()
      .parse(
        JSON.parse(
          await database.sql(
            `SELECT to_jsonb(eb_private.fn_date_only_text(${query(timing, position)}))`,
          ),
        ),
      );
  const dates = async (timing: unknown, positions: number[]) =>
    z
      .array(z.string())
      .parse(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_agg(eb_private.fn_date_only_text(eb_private.fn_schedule_occurrence_date(${json(timing)},to_jsonb(position))) ORDER BY position) FROM unnest(ARRAY[${positions.join(",")}]::bigint[]) position`,
          ),
        ),
      );
  it("requires the one-time starting position and keeps leap-day and range semantics", async () => {
    expect(await date(once, 7)).toBe("2024-02-29");
    expect(await date({ ...once, endDate: "2024-03-03" }, 7)).toBe(
      "2024-02-29",
    );
    for (const position of [1, 6, 8, Number.MAX_SAFE_INTEGER])
      await database.sql(reject(once, position, "EB_OCCURRENCE_NOT_FOUND"));
  });
  it("retains weekly Sunday numbering, inclusive end dates and the first eligible interval anchor", async () => {
    expect(await dates(weekly, [4, 5, 6, 7])).toEqual([
      "2026-01-05",
      "2026-01-09",
      "2026-01-19",
      "2026-01-23",
    ]);
    const delayed = { ...weekly, startDate: "2026-01-10", weekdays: [2] };
    expect(await dates(delayed, [4, 5])).toEqual(["2026-01-12", "2026-01-26"]);
    expect(await date({ ...delayed, endDate: "2026-01-26" }, 5)).toBe(
      "2026-01-26",
    );
    await database.sql(
      reject(
        { ...delayed, endDate: "2026-01-25" },
        5,
        "EB_OCCURRENCE_NOT_FOUND",
      ),
    );
    expect(
      await dates(
        { ...weekly, startDate: "2026-03-01", weekdays: [1], intervalEvery: 1 },
        [4, 5, 6],
      ),
    ).toEqual(["2026-03-01", "2026-03-08", "2026-03-15"]);
  });
  it("keeps distinct clamped monthly positions and the first active month anchor", async () => {
    expect(await dates(monthly, [1, 2, 3, 4, 5, 6])).toEqual([
      "2024-01-31",
      "2024-01-31",
      "2024-02-29",
      "2024-02-29",
      "2024-03-31",
      "2024-03-31",
    ]);
    expect(
      await dates(
        {
          ...monthly,
          startDate: "2026-01-31",
          monthDays: [1],
          intervalEvery: 3,
        },
        [1, 2],
      ),
    ).toEqual(["2026-02-01", "2026-05-01"]);
    expect(
      await dates(
        {
          ...monthly,
          startDate: "2024-01-15",
          monthDays: [1, 15, 32],
          intervalEvery: 2,
        },
        [1, 2, 3, 4, 5],
      ),
    ).toEqual([
      "2024-01-15",
      "2024-01-31",
      "2024-03-01",
      "2024-03-15",
      "2024-03-31",
    ]);
    await database.sql(
      reject(
        { ...monthly, endDate: "2024-02-28" },
        3,
        "EB_OCCURRENCE_NOT_FOUND",
      ),
    );
  });
  it("normalizes integral JSON and unsorted selections identically to the shared timing schema", async () => {
    const input = { ...weekly, weekdays: [6, 2] };
    const normalized = JSON.parse(
      await database.sql(
        `SELECT eb_private.fn_schedule_timing_input(${json(input).replace('"intervalEvery":2', '"intervalEvery":2.0').replace('"startingPosition":4', '"startingPosition":4.0')})`,
      ),
    );
    expect(normalized).toEqual(scheduleTimingSchema.parse(input));
    expect(await date({ ...monthly, monthDays: [32, 1] }, 1)).toBe(
      "2024-01-01",
    );
    expect(
      await database.sql(
        `SELECT eb_private.fn_date_only_text(${query(once, 7).replace("'7'::jsonb", "'7.0'::jsonb")})`,
      ),
    ).toBe("2024-02-29");
  });
  it("rejects invalid money-independent timing, ambiguous selections and hostile positions before arithmetic", async () => {
    for (const input of [
      null,
      {},
      1,
      { ...once, oneTimeDate: "2023-02-29" },
      { ...once, oneTimeDate: "0000-01-01" },
      { ...once, endDate: "2024-02-28" },
      { ...once, weekdays: [1] },
      { ...weekly, weekdays: [] },
      { ...weekly, weekdays: [1, 1] },
      { ...weekly, weekdays: [8] },
      { ...weekly, weekdays: [1.5] },
      { ...weekly, weekdays: [null] },
      { ...weekly, weekdays: "1" },
      { ...monthly, monthDays: [33] },
      { ...monthly, monthDays: [0] },
      { ...monthly, intervalEvery: 10001 },
      { ...monthly, intervalEvery: 0 },
      { ...monthly, startingPosition: 0 },
      { ...monthly, startDate: "2024-02-30" },
    ])
      await database.sql(reject(input, 1, "EB_INVALID_INPUT"));
    for (const position of [
      null,
      "7",
      false,
      0,
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      {},
    ])
      await database.sql(reject(once, position, "EB_INVALID_INPUT"));
    await database.sql(reject(weekly, 3, "EB_OCCURRENCE_NOT_FOUND"));
  });
  it("supports both calendar edges and rejects positions beyond the supported year range", async () => {
    expect(
      await dates(
        {
          ...weekly,
          startDate: "0001-01-01",
          intervalEvery: 1,
          weekdays: [1, 2],
          startingPosition: 1,
        },
        [1, 2],
      ),
    ).toEqual(["0001-01-01", "0001-01-07"]);
    const lastWeek = {
      ...weekly,
      startDate: "9999-12-29",
      intervalEvery: 1,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      startingPosition: 1,
    };
    expect(await dates(lastWeek, [1, 2, 3])).toEqual([
      "9999-12-29",
      "9999-12-30",
      "9999-12-31",
    ]);
    await database.sql(reject(lastWeek, 4, "EB_OCCURRENCE_NOT_FOUND"));
    const lastMonth = { ...monthly, startDate: "9999-12-01" };
    expect(await dates(lastMonth, [1, 2])).toEqual([
      "9999-12-31",
      "9999-12-31",
    ]);
    await database.sql(reject(lastMonth, 3, "EB_OCCURRENCE_NOT_FOUND"));
    await database.sql(
      reject(
        { ...monthly, startDate: "9999-01-01", intervalEvery: 10000 },
        3,
        "EB_OCCURRENCE_NOT_FOUND",
      ),
    );
  });
  it("keeps safe-limit positions exact and rejects huge offsets without enumeration", async () => {
    expect(
      await date(
        { ...once, startingPosition: Number.MAX_SAFE_INTEGER },
        Number.MAX_SAFE_INTEGER,
      ),
    ).toBe("2024-02-29");
    expect(
      await date(
        { ...weekly, startingPosition: Number.MAX_SAFE_INTEGER - 1 },
        Number.MAX_SAFE_INTEGER,
      ),
    ).toBe("2026-01-09");
    expect(
      await date(
        { ...monthly, startingPosition: Number.MAX_SAFE_INTEGER - 1 },
        Number.MAX_SAFE_INTEGER,
      ),
    ).toBe("2024-01-31");
    for (const input of [
      weekly,
      monthly,
      { ...weekly, intervalEvery: 10000 },
      { ...monthly, intervalEvery: 10000 },
    ])
      await database.sql(
        `SET statement_timeout='1s'; ${reject(input, Number.MAX_SAFE_INTEGER, "EB_OCCURRENCE_NOT_FOUND")} RESET statement_timeout;`,
      );
  });
  it("matches independently iterated shared projections across seeded calendar selections", async () => {
    const cases: ScheduleTiming[] = [];
    // Fixed arithmetic selection seed; SQL uses direct position indexing while the
    // existing shared oracle iterates calendar periods and preserves duplicate dates.
    let seed = 20261017;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    for (let n = 0; n < 24; n++) {
      const startDate = `2024-${String(1 + (next() % 12)).padStart(2, "0")}-${String(1 + (next() % 28)).padStart(2, "0")}`;
      if (n % 2 === 0)
        cases.push(
          scheduleTimingSchema.parse({
            ...weekly,
            startDate,
            intervalEvery: 1 + (next() % 5),
            startingPosition: 1 + (next() % 13),
            weekdays: [
              ...new Set([
                1 + (next() % 7),
                1 + (next() % 7),
                1 + (next() % 7),
              ]),
            ],
          }),
        );
      else
        cases.push(
          scheduleTimingSchema.parse({
            ...monthly,
            startDate,
            intervalEvery: 1 + (next() % 5),
            startingPosition: 1 + (next() % 13),
            monthDays: [
              ...new Set([1 + (next() % 32), 1 + (next() % 32), 31, 32]),
            ],
          }),
        );
    }
    const comparisons = cases.flatMap((timing, caseId) =>
      generateScheduleDueDates(timing, "2027-12-31").map((expected, index) => ({
        caseId,
        timing,
        position: timing.startingPosition + index,
        expected,
      })),
    );
    expect(comparisons.length).toBeGreaterThan(1000);
    const actual = z
      .array(
        z.strictObject({
          caseId: z.number(),
          position: z.number(),
          date: z.string(),
        }),
      )
      .parse(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_agg(jsonb_build_object('caseId',v->'caseId','position',v->'position','date',eb_private.fn_date_only_text(eb_private.fn_schedule_occurrence_date(v->'timing',v->'position'))) ORDER BY (v->>'caseId')::integer,(v->>'position')::bigint) FROM jsonb_array_elements(${json(comparisons)}) v`,
          ),
        ),
      );
    expect(actual).toEqual(
      comparisons.map((v) => ({
        caseId: v.caseId,
        position: v.position,
        date: v.expected,
      })),
    );
  });
  it("is independent of session time zones and date formatting", async () => {
    for (const zone of [
      "UTC",
      "Pacific/Auckland",
      "America/New_York",
      "Pacific/Apia",
    ]) {
      const actual = await database.sql(
        `BEGIN; SET LOCAL TIME ZONE '${zone}'; SET LOCAL datestyle='SQL, DMY'; SELECT jsonb_build_array(eb_private.fn_date_only_text(${query({ ...monthly, startDate: "2011-12-01", monthDays: [30] }, 1)}),eb_private.fn_date_only_text(${query({ ...weekly, startDate: "2024-03-10", intervalEvery: 1, weekdays: [1] }, 5)})); ROLLBACK;`,
      );
      expect(JSON.parse(actual.split("\n").at(-2) ?? "")).toEqual([
        "2011-12-30",
        "2024-03-17",
      ]);
    }
  });
  it("preserves skipped-zone dates through complete mappers and unchanged used-schedule updates", async () => {
    const dateOnly = "2011-12-30",
      account = id(30),
      category = id(40),
      flow = id(50),
      schedule = id(60),
      historyId = id(70);
    const timing = {
      kind: "one-time",
      oneTimeDate: dateOnly,
      endDate: dateOnly,
      startingPosition: 1,
    };
    const weeklyTiming = {
      kind: "weekly",
      startDate: dateOnly,
      endDate: dateOnly,
      startingPosition: 1,
      intervalEvery: 1,
      weekdays: [6],
    };
    const monthlyTiming = {
      kind: "monthly",
      startDate: dateOnly,
      endDate: dateOnly,
      startingPosition: 1,
      intervalEvery: 1,
      monthDays: [30],
    };
    const setup = `${fixture}
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${account}','${budget}','Synthetic account','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${category}','${budget}','Synthetic category','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${flow}','${budget}','${account}','${category}','Synthetic flow');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date,end_date) VALUES ('${schedule}','${budget}','${flow}',123,'one-time','${dateOnly}','${dateOnly}');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,end_date,interval_every,weekdays,month_days) VALUES
        ('${id(61)}','${budget}','${flow}',321,'weekly','${dateOnly}','${dateOnly}',1,'{6}','{}'),
        ('${id(62)}','${budget}','${flow}',456,'monthly','${dateOnly}','${dateOnly}',1,'{}','{30}');
      INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,paid_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
        VALUES ('${historyId}','${budget}','${flow}','${schedule}','${schedule}',1,'resolved','${dateOnly}','${dateOnly}','${dateOnly}','Synthetic history',-123,
        ${json({ id: account, name: "Synthetic account", type: "checking", iconName: null })},${json({ id: category, name: "Synthetic category", type: "expense", iconName: null, parent: null, paletteIndex: null })},${json({ id: schedule, flowId: flow, amount: 123, timing })});`;
    const request = {
      command: "flow.update",
      requestId: id(700),
      budgetId: budget,
      flowId: flow,
      expectedVersion: 1,
      patch: {
        name: "Synthetic safe rename",
        schedules: [
          { id: schedule, amount: 123, timing },
          { id: id(61), amount: 321, timing: weeklyTiming },
          { id: id(62), amount: 456, timing: monthlyTiming },
        ],
      },
    };
    const output =
      await database.sql(`BEGIN; ${setup} SET LOCAL TIME ZONE 'Pacific/Apia'; SET LOCAL datestyle='SQL, DMY'; ${claims()}
      SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(request)})::text,true); RESET ROLE;
      SELECT jsonb_build_object('flow',current_setting('synthetic.result')::jsonb,'history',eb_private.fn_history_json('${budget}','${historyId}'),
        'rawDateMatches',(SELECT one_time_date=DATE '2011-12-30' FROM public.schedules WHERE id='${schedule}'),
        'nativeLookupMatches',${query(timing, 1)}=DATE '2011-12-30','nullDate',eb_private.fn_date_only_text(NULL::date)); ROLLBACK;`);
    const actual = z
      .strictObject({
        flow: flowMutationResultSchema,
        history: historyEntitySchema,
        rawDateMatches: z.boolean(),
        nativeLookupMatches: z.boolean(),
        nullDate: z.null(),
      })
      .parse(JSON.parse(output.split("\n").at(-2) ?? ""));
    expect(actual.rawDateMatches).toBe(true);
    expect(actual.nativeLookupMatches).toBe(true);
    expect(actual.nullDate).toBeNull();
    expect(actual.flow.entities[0]?.entity.schedules[0]).toMatchObject({
      oneTimeDate: dateOnly,
      endDate: dateOnly,
      version: 1,
    });
    expect(
      actual.flow.entities[0]?.entity.schedules.map((child) => ({
        date: child.oneTimeDate ?? child.startDate,
        endDate: child.endDate,
        version: child.version,
      })),
    ).toEqual(
      Array.from({ length: 3 }, () => ({
        date: dateOnly,
        endDate: dateOnly,
        version: 1,
      })),
    );
    expect(actual.history).toMatchObject({
      dueDate: dateOnly,
      payOnDate: dateOnly,
      paidDate: dateOnly,
    });
  });
  it("keeps all calendar helpers private for every application principal", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_date_only_text(date)','EXECUTE') OR has_function_privilege('${role}','eb_private.fn_schedule_timing_input(jsonb)','EXECUTE') OR has_function_privilege('${role}','eb_private.fn_schedule_occurrence_date(jsonb,jsonb)','EXECUTE')`,
        ),
      ).toBe("f");
  });
});
