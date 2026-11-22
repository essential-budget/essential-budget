import { expect, it } from "vitest";
import {
  initialScheduleForm,
  scheduleFormInput,
  scheduleFormTiming,
  scheduleFormValidation,
  scheduleFormSelection,
} from "../src/schedule-form.js";
import { scheduleEntitySchema } from "../src/flows.js";
import { formatCurrency } from "../src/money.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const metadata = {
  id: id(1),
  budgetId: id(2),
  flowId: id(3),
  version: 4,
  amount: 125,
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  resolvedPositions: [2],
  deletedPositions: [3],
  startingPosition: 1,
};
const once = scheduleEntitySchema.parse({
  ...metadata,
  kind: "one-time",
  oneTimeDate: "2024-02-29",
  startDate: null,
  intervalEvery: null,
  weekdays: [],
  monthDays: [],
  endDate: null,
});
const weekly = scheduleEntitySchema.parse({
  ...metadata,
  kind: "weekly",
  oneTimeDate: null,
  startDate: "2026-11-01",
  intervalEvery: 2,
  weekdays: [7, 1],
  monthDays: [],
  endDate: "2026-12-31",
});
const monthly = scheduleEntitySchema.parse({
  ...metadata,
  kind: "monthly",
  oneTimeDate: null,
  startDate: "2026-01-01",
  intervalEvery: 3,
  weekdays: [],
  monthDays: [32, 1],
  endDate: null,
});
it.each([
  ["USD", "en-US"],
  ["JPY", "en-US"],
  ["BHD", "es-ES"],
])(
  "preserves exact %s/%s amounts, retained identity and explicit one-time dates",
  (currency, locale) => {
    for (const amount of [0, 125, Number.MAX_SAFE_INTEGER]) {
      const draft = initialScheduleForm(
        { ...once, amount },
        "2026-11-06",
        currency!,
        locale!,
        "ignored-local-key",
      );
      expect(draft).toMatchObject({
        key: id(1),
        id: id(1),
        amountText: formatCurrency(amount, currency!, locale!),
        kind: "one-time",
        oneTimeDate: "2024-02-29",
        startingPosition: 1,
        endDate: null,
      });
      expect(scheduleFormInput(draft, currency!, locale!, false)).toEqual({
        id: id(1),
        amount,
        timing: {
          kind: "one-time",
          oneTimeDate: "2024-02-29",
          startingPosition: 1,
          endDate: null,
        },
      });
    }
  },
);
it("creates one explicit zero-amount one-time row without inventing a stored identity", () => {
  const draft = initialScheduleForm(
    null,
    "2026-11-06",
    "USD",
    "en-US",
    "local-row",
  );
  expect(draft).toEqual({
    key: "local-row",
    id: null,
    amountText: "$0.00",
    kind: "one-time",
    oneTimeDate: "2026-11-06",
    startDate: "",
    intervalText: "1",
    weekdays: [],
    monthDays: [],
    endDate: null,
    startingPosition: 1,
  });
  expect(scheduleFormInput(draft, "USD", "en-US", false)).toEqual({
    amount: 0,
    timing: {
      kind: "one-time",
      oneTimeDate: "2026-11-06",
      endDate: null,
      startingPosition: 1,
    },
  });
  expect(() =>
    initialScheduleForm(null, "2025-02-29", "USD", "en-US", "key"),
  ).toThrow();
  expect(() =>
    initialScheduleForm(null, "2026-11-06", "USD", "en-US", ""),
  ).toThrow();
});
it("copies weekly/monthly selections and normalizes complete timing while omitting financial summaries", () => {
  const w = initialScheduleForm(weekly, "2026-11-06", "USD", "en-US", "key");
  const m = initialScheduleForm(monthly, "2026-11-06", "USD", "en-US", "key");
  expect(scheduleFormInput(w, "USD", "en-US", false)).toEqual({
    id: id(1),
    amount: 125,
    timing: {
      kind: "weekly",
      startDate: "2026-11-01",
      intervalEvery: 2,
      weekdays: [1, 7],
      startingPosition: 1,
      endDate: "2026-12-31",
    },
  });
  expect(scheduleFormInput(m, "USD", "en-US", true)).toEqual({
    id: id(1),
    amount: 125,
    timing: {
      kind: "monthly",
      startDate: "2026-01-01",
      intervalEvery: 3,
      monthDays: [1, 32],
      startingPosition: 1,
      endDate: null,
    },
  });
  w.weekdays.push(3);
  m.monthDays.push(10);
  expect(weekly.weekdays).toEqual([1, 7]);
  expect(monthly.monthDays).toEqual([1, 32]);
});
it("requires an explicit one-time date range and keeps recurrence bounds ordered", () => {
  const draft = initialScheduleForm(once, "2026-11-06", "USD", "en-US", "key");
  expect(scheduleFormInput(draft, "USD", "en-US", true)).toBeNull();
  expect(
    scheduleFormInput({ ...draft, endDate: "2024-02-29" }, "USD", "en-US", true)
      ?.timing,
  ).toEqual({
    kind: "one-time",
    oneTimeDate: "2024-02-29",
    endDate: "2024-02-29",
    startingPosition: 1,
  });
  for (const patch of [
    { endDate: "2024-02-28" },
    { endDate: "" },
    { oneTimeDate: "2025-02-29" },
    { oneTimeDate: "2026-11-06T00:00:00Z" },
    { startingPosition: 0 },
    { startingPosition: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(
      scheduleFormInput({ ...draft, ...patch }, "USD", "en-US", false),
    ).toBeNull();
});
it("rejects invalid money and recurrence without coercing incomplete input into a valid schedule", () => {
  const draft = initialScheduleForm(
    weekly,
    "2026-11-06",
    "USD",
    "en-US",
    "key",
  );
  for (const patch of [
    { amountText: "" },
    { amountText: "-0.01" },
    { amountText: "0.001" },
    { amountText: "90071992547409.92" },
    { startDate: "" },
    { endDate: "2026-10-31" },
    { intervalText: "0" },
    { intervalText: "1.5" },
    { intervalText: "10001" },
    { intervalText: "invalid" },
    { weekdays: [] },
    { weekdays: [1, 1] },
    { weekdays: [8] },
    { id: "bad" },
    { key: "" },
  ])
    expect(
      scheduleFormInput({ ...draft, ...patch }, "USD", "en-US", false),
    ).toBeNull();
  const m = initialScheduleForm(monthly, "2026-11-06", "USD", "en-US", "key");
  for (const monthDays of [[], [0], [33], [1, 1]])
    expect(
      scheduleFormInput({ ...m, monthDays }, "USD", "en-US", false),
    ).toBeNull();
  expect(scheduleFormInput(draft, "invalid", "en-US", false)).toBeNull();
});

it("requires recurring starts on the selected day and recurring ends strictly after the start", () => {
  const w = initialScheduleForm(weekly, "2026-11-06", "USD", "en-US", "key");
  expect(
    scheduleFormInput({ ...w, startDate: "2026-11-02" }, "USD", "en-US", false),
  ).toBeNull();
  expect(
    scheduleFormInput({ ...w, endDate: "2026-11-01" }, "USD", "en-US", false),
  ).toBeNull();
  expect(
    scheduleFormInput({ ...w, endDate: null }, "USD", "en-US", false),
  ).not.toBeNull();
  const m = initialScheduleForm(monthly, "2026-11-06", "USD", "en-US", "key");
  expect(
    scheduleFormInput({ ...m, startDate: "2026-01-02" }, "USD", "en-US", false),
  ).toBeNull();
  expect(
    scheduleFormInput({ ...m, endDate: "2026-01-01" }, "USD", "en-US", false),
  ).toBeNull();
  expect(
    scheduleFormInput({ ...m, endDate: "2026-01-02" }, "USD", "en-US", false),
  ).not.toBeNull();
});
it("matches last-day and clamped monthly starts across leap and short months", () => {
  const m = initialScheduleForm(monthly, "2026-11-06", "USD", "en-US", "key");
  for (const startDate of [
    "2024-02-29",
    "2025-02-28",
    "2026-04-30",
    "2026-01-31",
  ])
    for (const day of [31, 32])
      expect(
        scheduleFormInput(
          { ...m, startDate, monthDays: [day] },
          "USD",
          "en-US",
          false,
        )?.timing,
      ).toMatchObject({ startDate, monthDays: [day] });
  expect(
    scheduleFormInput(
      { ...m, startDate: "2024-02-28", monthDays: [31, 32] },
      "USD",
      "en-US",
      false,
    ),
  ).toBeNull();
});

it("moves weekly/monthly selections to the next matching date and clears empty selections", () => {
  const w = initialScheduleForm(weekly, "2026-11-06", "USD", "en-US", "key");
  expect(scheduleFormSelection(w, [6], "2026-11-06")).toMatchObject({
    weekdays: [6],
    monthDays: [],
    startDate: "2026-11-06",
  });
  expect(scheduleFormSelection(w, [1], "2026-11-06").startDate).toBe(
    "2026-11-08",
  );
  expect(scheduleFormSelection(w, [], "2026-11-06")).toMatchObject({
    weekdays: [],
    startDate: "",
    endDate: null,
  });
  const m = initialScheduleForm(monthly, "2026-11-06", "USD", "en-US", "key");
  expect(scheduleFormSelection(m, [31, 32], "2024-02-02")).toMatchObject({
    monthDays: [31, 32],
    weekdays: [],
    startDate: "2024-02-29",
  });
  expect(scheduleFormSelection(m, [1], "2026-01-02").startDate).toBe(
    "2026-02-01",
  );
  for (const days of [[0], [33], [1, 1], [1.5], "1"])
    expect(() => scheduleFormSelection(m, days, "2026-11-06")).toThrow();
  expect(() => scheduleFormSelection(w, [8], "2026-11-06")).toThrow();
  expect(() => scheduleFormSelection(m, [1], "bad-date")).toThrow();
  expect(() =>
    scheduleFormSelection(
      initialScheduleForm(once, "2026-11-06", "USD", "en-US", "key"),
      [1],
      "2026-11-06",
    ),
  ).toThrow();
  expect(w.startDate).toBe("2026-11-01");
});

it("returns field-specific issues from the same validator that gates a normalized save", () => {
  const onceDraft = initialScheduleForm(
    once,
    "2026-11-06",
    "USD",
    "en-US",
    "key",
  );
  const cases = [
    [{ ...onceDraft, key: "" }, false, ["form"]],
    [{ ...onceDraft, amountText: "not money" }, false, ["amount"]],
    [{ ...onceDraft, amountText: "-1.25" }, false, ["amount"]],
    [{ ...onceDraft, startingPosition: 0 }, false, ["startingPosition"]],
    [{ ...onceDraft, oneTimeDate: "2025-02-29" }, false, ["oneTimeDate"]],
    [{ ...onceDraft, endDate: "invalid" }, false, ["endDate"]],
    [{ ...onceDraft, endDate: "2024-02-28" }, false, ["endOrder"]],
    [onceDraft, true, ["endRequired"]],
    [
      { ...onceDraft, amountText: "", startingPosition: 0 },
      true,
      ["endRequired", "amount", "startingPosition"],
    ],
  ] as const;
  for (const [draft, spansPeriod, issues] of cases) {
    expect(scheduleFormValidation(draft, "USD", "en-US", spansPeriod)).toEqual({
      input: null,
      issues,
    });
    expect(scheduleFormInput(draft, "USD", "en-US", spansPeriod)).toBeNull();
  }
  const valid = scheduleFormValidation(onceDraft, "USD", "en-US", false);
  expect(valid.issues).toEqual([]);
  expect(valid.input).toEqual(
    scheduleFormInput(onceDraft, "USD", "en-US", false),
  );
});

it("identifies recurrence fields, deduplicates day issues and preserves selected-start and strict-end rules", () => {
  const draft = initialScheduleForm(
    weekly,
    "2026-11-06",
    "USD",
    "en-US",
    "key",
  );
  for (const [patch, issues] of [
    [{ intervalText: "0" }, ["interval"]],
    [{ intervalText: "10001" }, ["interval"]],
    [{ weekdays: [0, 9, 9] }, ["days"]],
    [{ startDate: "" }, ["startDate"]],
    [{ startDate: "2026-11-02" }, ["startSelection"]],
    [{ endDate: "2026-11-01" }, ["endOrder"]],
    [{ endDate: "2026-10-31" }, ["endOrder"]],
    [
      { intervalText: "", weekdays: [], startingPosition: 0 },
      ["startingPosition", "interval", "days"],
    ],
  ] as const) {
    const input = {
      ...draft,
      ...patch,
      weekdays: [...("weekdays" in patch ? patch.weekdays : draft.weekdays)],
    };
    const before = structuredClone(input);
    expect(scheduleFormValidation(input, "USD", "en-US", false)).toEqual({
      input: null,
      issues,
    });
    expect(input).toEqual(before);
  }
  const month = initialScheduleForm(
    monthly,
    "2026-11-06",
    "USD",
    "en-US",
    "key",
  );
  expect(
    scheduleFormValidation({ ...month, monthDays: [] }, "USD", "en-US", false),
  ).toEqual({ input: null, issues: ["days"] });
  expect(
    scheduleFormValidation(
      { ...month, startDate: "2026-01-02" },
      "USD",
      "en-US",
      false,
    ),
  ).toEqual({ input: null, issues: ["startSelection"] });
  const valid = scheduleFormValidation(
    { ...month, monthDays: [32, 1], endDate: "2026-04-01" },
    "USD",
    "en-US",
    false,
  );
  expect(valid.issues).toEqual([]);
  expect(valid.input?.timing).toMatchObject({
    monthDays: [1, 32],
    endDate: "2026-04-01",
  });
});

it("validates current timing independently of unfinished monetary entry without changing the draft", () => {
  const draft = initialScheduleForm(
    monthly,
    "2026-11-06",
    "USD",
    "en-US",
    "key",
  );
  const before = structuredClone(draft);
  const expected = scheduleFormInput(draft, "USD", "en-US", false)!.timing;
  for (const amountText of [
    "",
    "-",
    "invalid",
    "1.23",
    "999999999999999999999999999",
  ])
    expect(
      scheduleFormTiming({ ...draft, amountText }, "USD", "en-US", false),
    ).toEqual(expected);
  expect(
    scheduleFormTiming({ ...draft, startDate: "" }, "USD", "en-US", false),
  ).toBeNull();
  expect(draft).toEqual(before);
});
