import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  accountSnapshotSchema,
  categorySnapshotSchema,
  historyEntitySchema,
  scheduleSnapshotSchema,
} from "../../packages/core/src/history.js";
import {
  dateOnlySchema,
  nonnegativeMinorUnitsSchema,
  uuidSchema,
} from "../../packages/core/src/primitives.js";
import { scheduleTimingSchema } from "../../packages/core/src/schedules.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import {
  id,
  budget,
  account,
  category,
  flow,
  schedule,
  history,
  fixture,
} from "./history-fixture.js";

const json = (value: unknown) =>
  `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const accountSnapshot = {
  id: account,
  name: "Synthetic original account",
  type: "checking",
  iconName: null,
};
const categorySnapshot = {
  id: category,
  name: "Synthetic original category",
  type: "expense",
  iconName: null,
  parent: null,
  paletteIndex: 0,
};
const oneTime = {
  kind: "one-time",
  oneTimeDate: "2026-10-01",
  startingPosition: 1,
  endDate: null,
};
const weekly = {
  kind: "weekly",
  startDate: "2026-10-01",
  startingPosition: 1,
  endDate: "2026-12-31",
  intervalEvery: 1,
  weekdays: [1, 7],
};
const monthly = {
  kind: "monthly",
  startDate: "2026-10-01",
  startingPosition: 3,
  endDate: null,
  intervalEvery: 2,
  monthDays: [1, 32],
};
const scheduleSnapshot = {
  id: schedule,
  flowId: flow,
  amount: 100,
  timing: oneTime,
};
const reject = (statement: string, constraint: string) =>
  `DO $assert$ DECLARE rejected_constraint text; BEGIN
    BEGIN ${statement}; EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
      IF rejected_constraint = '${constraint}' THEN RETURN; END IF; RAISE;
    END; RAISE EXCEPTION 'Expected exact history constraint rejection'; END $assert$;`;

describe("complete retained history snapshots and SQL mapping", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  const validate = async (values: unknown[], expression: string) =>
    JSON.parse(
      await database.sql(`SELECT jsonb_agg(${expression} ORDER BY ordinal)
        FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY AS inputs(value, ordinal)`),
    ) as unknown;
  const read = async (changes = "") => {
    const result = await database.sql(`BEGIN; ${fixture} ${changes}
      SELECT eb_private.fn_history_json('${budget}', '${history}'); ROLLBACK;`);
    const raw: unknown = JSON.parse(result.split("\n").at(-2) ?? "");
    const entity = historyEntitySchema.parse(raw);
    expect(entity).toEqual(raw);
    return entity;
  };

  it("matches strict shared UUID, calendar date and safe integer boundaries", async () => {
    const uuids = [
      account,
      ...Array.from({ length: 8 }, (_, index) =>
        account.replace("-4000-", `-${index + 1}000-`),
      ),
      "00000000-0000-0000-0000-000000000000",
      "ffffffff-ffff-ffff-ffff-ffffffffffff",
      "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
      account.replace("-4000-", "-9000-"),
      account.replace("-8000-", "-7000-"),
      account.replaceAll("-", ""),
      account + "\n",
      null,
      true,
      {},
      [],
      1,
    ];
    expect(
      await validate(uuids, "eb_private.fn_json_uuid_valid(value)"),
    ).toEqual(uuids.map((value) => uuidSchema.safeParse(value).success));
    const dates = [
      "0001-01-01",
      "9999-12-31",
      "2000-02-29",
      "2024-02-29",
      "1900-02-29",
      "2026-02-29",
      "0000-01-01",
      "10000-01-01",
      "2026-04-31",
      "2026-13-01",
      "2026-00-01",
      "2026-01-00",
      "2026-1-01",
      "2026-10-01\n",
      "2026-10-01T12:00:00Z",
      "infinity",
      null,
      {},
      [],
      20261001,
    ];
    expect(
      await validate(dates, "eb_private.fn_json_date_valid(value)"),
    ).toEqual(dates.map((value) => dateOnlySchema.safeParse(value).success));
    const integers = [
      0,
      1,
      Number.MAX_SAFE_INTEGER,
      -1,
      0.1,
      Number.MAX_SAFE_INTEGER + 1,
      "1",
      null,
      true,
      {},
      [],
    ];
    expect(
      await validate(
        integers,
        "eb_private.fn_json_integer_valid(value, 0, 9007199254740991)",
      ),
    ).toEqual(
      integers.map(
        (value) => nonnegativeMinorUnitsSchema.safeParse(value).success,
      ),
    );
    expect(
      await database.sql(`SELECT ARRAY[
      eb_private.fn_json_uuid_valid(NULL), eb_private.fn_json_date_valid(NULL),
      eb_private.fn_json_integer_valid(NULL, 0, 1), eb_private.fn_json_integer_valid('1', NULL, 1),
      eb_private.fn_json_integer_valid('1', 0, NULL), eb_private.fn_json_integer_valid('1', 2, 0),
      eb_private.fn_json_object_shape(NULL, ARRAY['id']), eb_private.fn_json_object_shape('{}', NULL),
      eb_private.fn_history_snapshot_valid(NULL, 'account'), eb_private.fn_history_snapshot_valid('{}', NULL)
    ]::text`),
    ).toBe("{f,f,f,f,f,f,f,f,f,f}");
  });

  it("enforces exact account and category shapes including retained ancestry", async () => {
    const accounts = [
      accountSnapshot,
      {
        ...accountSnapshot,
        type: "savings",
        name: "Synthetic café's 🥕",
        iconName: "vault",
      },
      {},
      null,
      [],
      true,
      { ...accountSnapshot, extra: null },
      { ...accountSnapshot, type: null },
      { ...accountSnapshot, type: "credit" },
      { ...accountSnapshot, name: "" },
      { ...accountSnapshot, name: 10 },
      { ...accountSnapshot, iconName: 0 },
      { ...accountSnapshot, iconName: undefined },
      { ...accountSnapshot, id: "invalid" },
    ];
    expect(
      await validate(
        accounts,
        "eb_private.fn_history_snapshot_valid(value, 'account')",
      ),
    ).toEqual(
      accounts.map((value) => accountSnapshotSchema.safeParse(value).success),
    );
    const parent = {
      id: id(21),
      name: "Synthetic original parent",
      iconName: "basket",
    };
    const categories = [
      categorySnapshot,
      { ...categorySnapshot, type: "income", paletteIndex: null, parent },
      {
        ...categorySnapshot,
        type: "transfer",
        paletteIndex: Number.MAX_SAFE_INTEGER,
      },
      { ...categorySnapshot, type: null },
      { ...categorySnapshot, paletteIndex: -1 },
      { ...categorySnapshot, paletteIndex: 0.5 },
      { ...categorySnapshot, parent: {} },
      { ...categorySnapshot, parent: { ...parent, id: category } },
      { ...categorySnapshot, parent: { ...parent, parent: null } },
      { ...categorySnapshot, parent: { ...parent, name: "" } },
    ];
    expect(
      await validate(
        categories,
        "eb_private.fn_history_snapshot_valid(value, 'category')",
      ),
    ).toEqual(
      categories.map(
        (value) => categorySnapshotSchema.safeParse(value).success,
      ),
    );
    expect(
      await database.sql(
        "SELECT eb_private.fn_history_snapshot_valid('{}', 'unknown')",
      ),
    ).toBe("f");
  });

  it("validates every schedule timing variant and persists canonical sorted selections", async () => {
    const timings = [
      oneTime,
      weekly,
      monthly,
      {
        ...oneTime,
        endDate: "2026-10-01",
        startingPosition: Number.MAX_SAFE_INTEGER,
      },
      { ...weekly, endDate: null, intervalEvery: 10000 },
      { ...monthly, endDate: "2027-01-01" },
      { ...oneTime, oneTimeDate: null },
      { ...oneTime, endDate: "2026-09-30" },
      { ...oneTime, startingPosition: 0 },
      { ...oneTime, endDate: "2026-02-29" },
      { ...oneTime, zone: "UTC" },
      { ...oneTime, kind: "yearly" },
      { ...weekly, startDate: "2026-02-29" },
      { ...weekly, endDate: "2025-10-01" },
      { ...weekly, intervalEvery: 0 },
      { ...weekly, intervalEvery: 10001 },
      { ...weekly, intervalEvery: 0.5 },
      { ...weekly, weekdays: [1, 1] },
      { ...weekly, weekdays: [0] },
      { ...weekly, weekdays: [8] },
      { ...weekly, weekdays: [1.5] },
      { ...weekly, weekdays: ["1"] },
      { ...weekly, weekdays: [] },
      { ...weekly, weekdays: Array(8).fill(1) },
      { ...weekly, weekdays: null },
      { ...weekly, weekdays: {} },
      { ...monthly, monthDays: [33] },
      { ...monthly, monthDays: Array(33).fill(1) },
      { ...monthly, monthDays: undefined },
      null,
      {},
      [],
    ];
    expect(
      await validate(
        timings,
        "eb_private.fn_history_snapshot_valid(value, 'timing')",
      ),
    ).toEqual(
      timings.map((value) => scheduleTimingSchema.safeParse(value).success),
    );
    const unsorted = { ...weekly, weekdays: [7, 1] };
    expect(
      await validate(
        [unsorted, scheduleTimingSchema.parse(unsorted)],
        "eb_private.fn_history_snapshot_valid(value, 'timing')",
      ),
    ).toEqual([false, true]);
    const schedules = [
      scheduleSnapshot,
      { ...scheduleSnapshot, timing: weekly, amount: Number.MAX_SAFE_INTEGER },
      { ...scheduleSnapshot, timing: monthly, amount: 0 },
      { ...scheduleSnapshot, amount: -1 },
      { ...scheduleSnapshot, amount: "100" },
      { ...scheduleSnapshot, flowId: null },
      { ...scheduleSnapshot, timing: null },
      { ...scheduleSnapshot, resolvedPositions: [] },
    ];
    expect(
      await validate(
        schedules,
        "eb_private.fn_history_snapshot_valid(value, 'schedule')",
      ),
    ).toEqual(
      schedules.map((value) => scheduleSnapshotSchema.safeParse(value).success),
    );
  });

  it("accepts exact integral JSON selections written with decimal or exponent notation", async () => {
    expect(
      await database.sql(`SELECT ARRAY[
      eb_private.fn_history_snapshot_valid(jsonb_set(${json(weekly)}, '{weekdays}', '[1.0, 7e0]'), 'timing'),
      eb_private.fn_history_snapshot_valid(jsonb_set(${json(monthly)}, '{monthDays}', '[1e0, 32.00]'), 'timing'),
      eb_private.fn_history_snapshot_valid(jsonb_set(${json(weekly)}, '{weekdays}', '[1.5]'), 'timing')
    ]::text`),
    ).toBe("{t,t,f}");
  });

  it("rejects incomplete, extra and mismatched snapshots before storing history", async () => {
    const failures: [string, string][] = [
      ["account_snapshot = '{}'", "ck_history_account_snapshot"],
      ["category_snapshot = '{}'", "ck_history_category_snapshot"],
      ["schedule_snapshot = '{}'", "ck_history_schedule_snapshot"],
      ["transfer_snapshot = 'null'", "ck_history_snapshot_references"],
      [
        `category_snapshot = ${json({ ...categorySnapshot, type: "transfer" })}, transfer_snapshot = 'null'`,
        "ck_history_transfer_snapshot",
      ],
      [
        `account_snapshot = ${json({ ...accountSnapshot, balance: 100 })}`,
        "ck_history_account_snapshot",
      ],
      [
        `account_snapshot = ${json({ ...accountSnapshot, id: id(11) })}`,
        "ck_history_snapshot_references",
      ],
      [
        `category_snapshot = ${json({ ...categorySnapshot, id: id(21) })}`,
        "ck_history_snapshot_references",
      ],
      [
        `schedule_snapshot = ${json({ ...scheduleSnapshot, id: id(41) })}`,
        "ck_history_snapshot_references",
      ],
      [
        `schedule_snapshot = ${json({ ...scheduleSnapshot, flowId: id(31) })}`,
        "ck_history_snapshot_references",
      ],
      [
        `category_snapshot = ${json({ ...categorySnapshot, type: "transfer" })}`,
        "ck_history_snapshot_references",
      ],
      [
        `transfer_snapshot = ${json({ ...accountSnapshot, id: id(11) })}`,
        "ck_history_snapshot_references",
      ],
      [
        `transfer_to_account_id = '${account}'`,
        "ck_history_snapshot_references",
      ],
      [
        `category_snapshot = ${json({ ...categorySnapshot, type: "transfer" })}, transfer_snapshot = ${json(accountSnapshot)}`,
        "ck_history_snapshot_references",
      ],
      ["name = ''", "ck_history_name"],
      ["created_at = 'infinity'", "ck_history_instants"],
      ["updated_at = '-infinity'", "ck_history_instants"],
      ["updated_at = '2026-10-01T12:00:00.000001Z'", "ck_history_instants"],
      ["created_at = '10000-01-01T00:00:00Z'", "ck_history_instants"],
    ];
    const output = await database.sql(`BEGIN; ${fixture}
      CREATE FUNCTION pg_temp.history_rejection(patch text) RETURNS text LANGUAGE plpgsql AS $test$
      DECLARE rejected_constraint text;
      BEGIN
        EXECUTE 'UPDATE public.history SET ' || patch;
        RETURN 'accepted';
      EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        RETURN rejected_constraint;
      END $test$;
      SELECT jsonb_agg(pg_temp.history_rejection(value->>0) ORDER BY ordinal)
        FROM jsonb_array_elements(${json(failures)}) WITH ORDINALITY AS inputs(value, ordinal);
      ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual(
      failures.map(([, constraint]) => constraint),
    );
  });

  it("maps exact safe money, explicit nulls and UTC milliseconds independently of session formatting", async () => {
    const entity =
      await read(`SET LOCAL TIME ZONE 'Pacific/Honolulu'; SET LOCAL DateStyle = 'SQL, DMY';
      UPDATE public.history SET amount = -9007199254740991, budgeted_amount = 9007199254740991,
        paid_date = NULL, description = 'Synthetic retained description', track_actuals = true,
        created_at = '2026-10-01T23:59:59.123+14:00', updated_at = '2026-10-02T00:00:00.456-04:00', version = 2;`);
    expect(entity).toMatchObject({
      id: history,
      budgetId: budget,
      scheduleId: schedule,
      position: 1,
      amount: -Number.MAX_SAFE_INTEGER,
      budgetedAmount: Number.MAX_SAFE_INTEGER,
      dueDate: "2026-10-01",
      payOnDate: "2026-10-01",
      paidDate: null,
      description: "Synthetic retained description",
      transferSnapshot: null,
      transferToAccountId: null,
      createdAt: "2026-10-01T09:59:59.123Z",
      updatedAt: "2026-10-02T04:00:00.456Z",
      accountSnapshot,
      categorySnapshot,
      scheduleSnapshot,
      transactionIds: [],
      trackActuals: true,
      version: 2,
    });
    expect(await read()).toMatchObject({
      amount: -100,
      budgetedAmount: null,
      paidDate: "2026-10-01",
      description: null,
    });
  });

  it("returns authoritative transaction IDs in stable order and no result outside the requested budget", async () => {
    const entity = await read(`INSERT INTO public.transactions
      (id, budget_id, schedule_id, position, date, amount, source, history_id, balance_state) VALUES
      ('${id(82)}', '${budget}', '${schedule}', 1, '2026-10-01', 60, 'manual', '${history}', 'applied'),
      ('${id(81)}', '${budget}', '${schedule}', 1, '2026-10-01', 40, 'manual', '${history}', 'applied'),
      ('${id(83)}', '${budget}', '${schedule}', 2, '2026-10-01', 50, 'manual', NULL, 'inert');`);
    expect(entity.transactionIds).toEqual([id(81), id(82)]);
    const output = await database.sql(`BEGIN; ${fixture}
      SELECT ARRAY[eb_private.fn_history_json('${id(2)}', '${history}') IS NULL,
        eb_private.fn_history_json('${budget}', '${id(51)}') IS NULL,
        eb_private.fn_history_json(NULL, '${history}') IS NULL]::text; ROLLBACK;`);
    expect(output.split("\n").at(-2)).toBe("{t,t,t}");
  });

  it("retains complete transfer snapshots and original ancestry after live entities disappear", async () => {
    const destination = {
      ...accountSnapshot,
      id: id(11),
      type: "savings",
      name: "Synthetic destination",
    };
    const retainedCategory = {
      ...categorySnapshot,
      type: "transfer",
      parent: {
        id: id(21),
        name: "Synthetic original parent",
        iconName: "basket",
      },
    };
    const entity =
      await read(`INSERT INTO public.accounts (id, budget_id, name, type) VALUES ('${id(11)}', '${budget}', 'Synthetic destination', 'savings');
      UPDATE public.history SET category_snapshot = ${json(retainedCategory)}, transfer_snapshot = ${json(destination)}, transfer_to_account_id = '${id(11)}';
      ${reject(`UPDATE public.history SET transfer_to_account_id = '${account}'`, "ck_history_snapshot_references")}
      DELETE FROM public.flows; DELETE FROM public.accounts; DELETE FROM public.categories;
      UPDATE public.history SET status = 'deleted', paid_date = NULL;`);
    expect(entity).toMatchObject({
      status: "deleted",
      paidDate: null,
      scheduleId: schedule,
      flowId: null,
      accountId: null,
      categoryId: null,
      transferToAccountId: null,
      changeId: null,
      accountSnapshot,
      categorySnapshot: retainedCategory,
      transferSnapshot: destination,
      scheduleSnapshot,
    });
  });
});
