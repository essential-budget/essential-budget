import { expect, it, vi } from "vitest";
import {
  platformError,
  scheduleDeletionRequestSchema,
  scheduleTimingRequestSchema,
  type FlowEntity,
  type FlowEditorInput,
  type ScheduleDeletionImpact,
  type SessionContext,
} from "@essential-budget/core";
import type { DataAdapter } from "../src/data-adapter.js";
import { readFlowScheduleImpacts } from "../src/flow-schedule-impacts.js";
import { deferredAuth } from "./browser-auth-fixture.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context: SessionContext = {
  connectionId: id(1),
  instanceId: id(2),
  userId: id(3),
  generation: 1,
  mode: "hosted",
};
const metadata = {
  budgetId: id(4),
  version: 1,
  createdAt: "2026-11-07T00:00:00.000Z",
  updatedAt: "2026-11-07T00:00:00.000Z",
};
const fields: FlowEditorInput = {
  name: "Synthetic flow",
  description: null,
  bankDescription: null,
  accountId: id(30),
  categoryId: id(40),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  schedules: [],
};
const flow: FlowEntity = {
  ...fields,
  ...metadata,
  id: id(5),
  sortOrder: "1",
  schedules: Array.from({ length: 7 }, (_, index) => ({
    ...metadata,
    id: id(10 + index),
    flowId: id(5),
    amount: 1,
    kind: "one-time",
    oneTimeDate: "2026-11-07",
    startDate: null,
    endDate: null,
    startingPosition: 1,
    intervalEvery: null,
    weekdays: [],
    monthDays: [],
    resolvedPositions: [],
    deletedPositions: [],
  })),
};
const impact = (scheduleId: string): ScheduleDeletionImpact => ({
  budgetId: flow.budgetId,
  permission: "owner",
  scopeRevision: 7,
  flow,
  scheduleId,
  affected: {
    occurrenceChanges: 0,
    resolvedOccurrences: 0,
    deletedOccurrences: 0,
    history: 0,
    transactions: 0,
    linkedReceipts: 0,
    receiptPostings: 0,
  },
});

const timing = {
  kind: "one-time",
  oneTimeDate: "2026-11-08",
  endDate: null,
  startingPosition: 1,
} as const;
const targets = {
  removals: flow.schedules.slice(0, 2),
  timings: flow.schedules.slice(2).map((row) => ({
    scheduleId: row.id,
    expectedVersion: row.version,
    timing,
  })),
};
it("bounds all mixed reviews together and retains each exact proposal and target order", async () => {
  const owner = new AbortController();
  const held = flow.schedules.map(() => deferredAuth<ScheduleDeletionImpact>());
  const removal = vi.fn<DataAdapter["readScheduleDeletionImpact"]>(
    (_, request) => {
      const target = scheduleDeletionRequestSchema.parse(request);
      return held[
        flow.schedules.findIndex((row) => row.id === target.scheduleId)
      ]!.promise;
    },
  );
  const timings = vi.fn<DataAdapter["readScheduleTimingImpact"]>(
    async (_, request) => {
      const target = scheduleTimingRequestSchema.parse(request);
      const current =
        await held[
          flow.schedules.findIndex((row) => row.id === target.scheduleId)
        ]!.promise;
      return { ...current, timing: target.timing, change: { kind: "reset" } };
    },
  );
  const pending = readFlowScheduleImpacts(
    { readScheduleDeletionImpact: removal, readScheduleTimingImpact: timings },
    context,
    flow,
    targets,
    owner.signal,
  );
  await vi.waitFor(() =>
    expect(removal.mock.calls.length + timings.mock.calls.length).toBe(3),
  );
  held[2]!.resolve(impact(id(12)));
  held[0]!.resolve(impact(id(10)));
  await Promise.resolve();
  expect(removal.mock.calls.length + timings.mock.calls.length).toBe(3);
  held[1]!.resolve(impact(id(11)));
  await vi.waitFor(() => expect(timings).toHaveBeenCalledTimes(4));
  for (const index of [3, 4, 5]) held[index]!.resolve(impact(id(10 + index)));
  await vi.waitFor(() => expect(timings).toHaveBeenCalledTimes(5));
  held[6]!.resolve(impact(id(16)));
  const result = await pending;
  expect(result.removals.map((row) => row.scheduleId)).toEqual([
    id(10),
    id(11),
  ]);
  expect(result.timings.map((row) => row.scheduleId)).toEqual([
    id(12),
    id(13),
    id(14),
    id(15),
    id(16),
  ]);
  for (const [index, call] of timings.mock.calls.entries())
    expect(call).toEqual([
      context,
      {
        budgetId: flow.budgetId,
        flowId: flow.id,
        scheduleId: id(12 + index),
        timing,
      },
      { signal: owner.signal },
    ]);
});
it("retries transient failures once without repeating successful reads or advancing failed batches", async () => {
  const removal = vi
    .fn<DataAdapter["readScheduleDeletionImpact"]>()
    .mockResolvedValue(impact(id(10)));
  const timings = vi
    .fn<DataAdapter["readScheduleTimingImpact"]>()
    .mockRejectedValueOnce(platformError("retry_later"))
    .mockResolvedValue({
      ...impact(id(12)),
      timing,
      change: { kind: "reset" },
    });
  await readFlowScheduleImpacts(
    { readScheduleDeletionImpact: removal, readScheduleTimingImpact: timings },
    context,
    flow,
    {
      removals: targets.removals.slice(0, 1),
      timings: targets.timings.slice(0, 1),
    },
    new AbortController().signal,
  );
  expect(removal).toHaveBeenCalledTimes(1);
  expect(timings).toHaveBeenCalledTimes(2);
  for (const code of ["retry_later", "denied"] as const) {
    timings.mockReset().mockRejectedValue(platformError(code));
    await expect(
      readFlowScheduleImpacts(
        {
          readScheduleDeletionImpact: removal,
          readScheduleTimingImpact: timings,
        },
        context,
        flow,
        { removals: [], timings: targets.timings },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code });
    expect(timings).toHaveBeenCalledTimes(code === "retry_later" ? 6 : 3);
  }
});
it("cancels before dispatch, while reading either kind and before later batches", async () => {
  for (const kind of ["removal", "timing"] as const) {
    const owner = new AbortController();
    const held = deferredAuth<ScheduleDeletionImpact>();
    const removal = vi
      .fn<DataAdapter["readScheduleDeletionImpact"]>()
      .mockImplementation(async () => {
        owner.abort();
        return held.promise;
      });
    const timings = vi
      .fn<DataAdapter["readScheduleTimingImpact"]>()
      .mockImplementation(async () => {
        owner.abort();
        return { ...(await held.promise), timing, change: { kind: "reset" } };
      });
    const outcome = expect(
      readFlowScheduleImpacts(
        {
          readScheduleDeletionImpact: removal,
          readScheduleTimingImpact: timings,
        },
        context,
        flow,
        {
          removals: kind === "removal" ? targets.removals : [],
          timings: kind === "timing" ? targets.timings : [],
        },
        owner.signal,
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    await outcome;
    held.resolve(impact(id(10)));
    await Promise.resolve();
    expect(removal.mock.calls.length + timings.mock.calls.length).toBe(
      kind === "removal" ? 2 : 3,
    );
  }
  const owner = new AbortController();
  owner.abort();
  const data = {
    readScheduleDeletionImpact: vi.fn(),
    readScheduleTimingImpact: vi.fn(),
  };
  for (const selected of [targets, { removals: [], timings: [] }])
    await expect(
      readFlowScheduleImpacts(data, context, flow, selected, owner.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
  expect(data.readScheduleDeletionImpact).not.toHaveBeenCalled();
  expect(data.readScheduleTimingImpact).not.toHaveBeenCalled();
});
it("returns empty results without issuing reads for an unchanged draft", async () => {
  const data = {
    readScheduleDeletionImpact: vi.fn(),
    readScheduleTimingImpact: vi.fn(),
  };
  await expect(
    readFlowScheduleImpacts(
      data,
      context,
      flow,
      { removals: [], timings: [] },
      new AbortController().signal,
    ),
  ).resolves.toEqual({ removals: [], timings: [] });
  expect(data.readScheduleDeletionImpact).not.toHaveBeenCalled();
  expect(data.readScheduleTimingImpact).not.toHaveBeenCalled();
});
