import { describe, expect, it } from "vitest";
import {
  jobCadenceSchema,
  jobScheduleSchema,
  jobScheduleReadSchema,
  jobScheduleUpdateSchema,
  jobScheduleResultSchema,
} from "../src/job-schedules.js";

const id = "00000000-0000-4000-8000-000000000001";
const now = "2026-10-18T00:00:00.000Z";
const schedule = {
  id,
  scope: { kind: "personal", id },
  jobKind: "search.reindex",
  cadence: { kind: "daily", hour: 9 },
  timezone: "UTC",
  missedPolicy: "run-once",
  enabled: true,
  nextRunAt: now,
  lastRunAt: null,
  createdAt: now,
  updatedAt: now,
  version: 1,
};

describe("scoped job scheduling contracts", () => {
  it("accepts each cadence and explicit missed-run policy without implying execution", () => {
    for (const cadence of [
      { kind: "interval", intervalSeconds: 1 },
      { kind: "interval", intervalSeconds: Number.MAX_SAFE_INTEGER },
      { kind: "daily", hour: 0 },
      { kind: "daily", hour: 23 },
      { kind: "weekly", hour: 9, weekday: 1 },
      { kind: "weekly", hour: 9, weekday: 7 },
    ]) {
      expect(jobCadenceSchema.parse(cadence)).toEqual(cadence);
      expect(
        jobScheduleSchema.parse({
          ...schedule,
          cadence,
          timezone: "America/New_York",
          missedPolicy: "skip",
          lastRunAt: now,
        }).cadence,
      ).toEqual(cadence);
    }
    expect(jobScheduleSchema.parse(schedule)).toEqual(schedule);
    expect(jobScheduleReadSchema.parse({ scheduleId: id })).toEqual({
      scheduleId: id,
    });
    expect(jobScheduleResultSchema.parse({ requestId: id, schedule })).toEqual({
      requestId: id,
      schedule,
    });
  });

  it("refuses mixed cadence fields, unsafe intervals and invalid timezones", () => {
    for (const cadence of [
      { kind: "interval", intervalSeconds: 0 },
      { kind: "interval", intervalSeconds: 1.5 },
      { kind: "interval", intervalSeconds: Number.MAX_SAFE_INTEGER + 1 },
      { kind: "interval", intervalSeconds: 60, hour: 9 },
      { kind: "daily", hour: 24 },
      { kind: "daily", hour: -1 },
      { kind: "daily", hour: 9, weekday: 1 },
      { kind: "weekly", hour: 9, weekday: 0 },
      { kind: "weekly", hour: 9, weekday: 8 },
      { kind: "weekly", hour: 9 },
      { kind: "cron", expression: "* * * * *" },
    ])
      expect(jobCadenceSchema.safeParse(cadence).success).toBe(false);
    for (const patch of [
      { timezone: "" },
      { timezone: "Synthetic/Invalid" },
      { missedPolicy: "run-all" },
      { parameters: {} },
      { actorId: id },
      { leaseToken: id },
    ])
      expect(
        jobScheduleSchema.safeParse({ ...schedule, ...patch }).success,
      ).toBe(false);
  });

  it("allows nonempty versioned updates and forbids parameters and authority selectors", () => {
    const request = { requestId: id, scheduleId: id, expectedVersion: 1 };
    for (const patch of [
      { enabled: false },
      { cadence: { kind: "weekly", hour: 0, weekday: 7 } },
      { timezone: "UTC" },
      { missedPolicy: "skip" },
      { enabled: undefined, timezone: "UTC" },
    ])
      expect(
        jobScheduleUpdateSchema.parse({ ...request, patch }).patch,
      ).toEqual(patch);
    for (const patch of [
      {},
      { enabled: undefined },
      { enabled: null },
      { jobKind: "arbitrary" },
      { parameters: {} },
      { timezone: "Synthetic/Invalid" },
    ])
      expect(
        jobScheduleUpdateSchema.safeParse({ ...request, patch }).success,
      ).toBe(false);
    for (const input of [
      { ...request, expectedVersion: 0, patch: { enabled: false } },
      { ...request, actorId: id, patch: { enabled: false } },
      { ...request, scope: schedule.scope, patch: { enabled: false } },
    ])
      expect(jobScheduleUpdateSchema.safeParse(input).success).toBe(false);
    expect(
      jobScheduleReadSchema.safeParse({ scheduleId: "invalid" }).success,
    ).toBe(false);
    expect(
      jobScheduleResultSchema.safeParse({ requestId: id, schedule, token: id })
        .success,
    ).toBe(false);
  });
});
