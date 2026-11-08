import { expect, it } from "vitest";
import { initialScheduleForm } from "../src/schedule-form.js";
import { scheduleFormPreview } from "../src/schedule-preview.js";
const initial = initialScheduleForm(
  null,
  "2024-02-29",
  "USD",
  "en-US",
  "draft",
);
it("rejects incomplete drafts and previews exact one-time and finite date-range amounts", () => {
  expect(
    scheduleFormPreview(
      { ...initial, amountText: "invalid" },
      "USD",
      "en-US",
      false,
    ),
  ).toBeNull();
  expect(scheduleFormPreview(initial, "USD", "en-US", true)).toBeNull();
  expect(
    scheduleFormPreview(
      { ...initial, amountText: "1.25", endDate: "2024-03-02" },
      "USD",
      "en-US",
      true,
    ),
  ).toMatchObject({ amount: 125, count: 1, annual: false });
});
it("uses the shared recurrence count through leap days and inclusive end bounds without changing the draft", () => {
  const monthly = {
    ...initial,
    kind: "monthly" as const,
    monthDays: [32],
    startDate: "2024-02-29",
    endDate: "2024-04-30",
  };
  const before = structuredClone(monthly);
  expect(scheduleFormPreview(monthly, "USD", "en-US", false)).toMatchObject({
    count: 3,
    annual: false,
  });
  expect(monthly).toEqual(before);
  const weekly = {
    ...initial,
    kind: "weekly" as const,
    weekdays: [5],
    startDate: "2024-02-29",
    intervalText: "2",
    endDate: "2024-03-14",
  };
  expect(scheduleFormPreview(weekly, "USD", "en-US", false)).toMatchObject({
    count: 2,
    annual: false,
  });
});
it("distinguishes annual estimates from finite totals and preserves the bounded preview refusal", () => {
  expect(
    scheduleFormPreview(
      {
        ...initial,
        kind: "weekly",
        weekdays: [5, 6],
        startDate: "2024-02-29",
        intervalText: "2",
      },
      "USD",
      "en-US",
      false,
    ),
  ).toMatchObject({ count: 52, annual: true });
  expect(
    scheduleFormPreview(
      {
        ...initial,
        kind: "monthly",
        monthDays: [32],
        startDate: "2024-02-29",
        intervalText: "2",
      },
      "USD",
      "en-US",
      false,
    ),
  ).toMatchObject({ count: 6, annual: true });
  expect(
    scheduleFormPreview(
      {
        ...initial,
        kind: "weekly",
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        startDate: "0001-01-01",
        endDate: "9999-12-31",
      },
      "USD",
      "en-US",
      false,
    ),
  ).toMatchObject({ count: null, annual: false });
});
