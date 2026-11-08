import { expect, it, vi } from "vitest";
import {
  platformError,
  scheduleDeletionRequestSchema,
  type FlowEntity,
  type FlowEditorInput,
  type ScheduleDeletionImpact,
  type SessionContext,
} from "@essential-budget/core";
import { readFlowRemovalImpacts } from "../src/flow-removal-impacts.js";
import type { DataAdapter } from "../src/data-adapter.js";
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
it("starts independent reviews concurrently in bounded batches and preserves target order", async () => {
  const owner = new AbortController();
  const held = flow.schedules.map(() => deferredAuth<ScheduleDeletionImpact>());
  const read = vi.fn<DataAdapter["readScheduleDeletionImpact"]>(
    (_, request) => {
      const target = scheduleDeletionRequestSchema.parse(request);
      return held[
        flow.schedules.findIndex((row) => row.id === target.scheduleId)
      ]!.promise;
    },
  );
  const pending = readFlowRemovalImpacts(
    { readScheduleDeletionImpact: read },
    context,
    flow,
    fields,
    owner.signal,
  );
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  held[2]!.resolve(impact(id(12)));
  held[0]!.resolve(impact(id(10)));
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(3);
  held[1]!.resolve(impact(id(11)));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(6));
  for (const index of [3, 4, 5]) held[index]!.resolve(impact(id(10 + index)));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(7));
  held[6]!.resolve(impact(id(16)));
  expect((await pending).map((row) => row.scheduleId)).toEqual(
    flow.schedules.map((row) => row.id),
  );
  for (const [index, call] of read.mock.calls.entries())
    expect(call).toEqual([
      context,
      { budgetId: flow.budgetId, flowId: flow.id, scheduleId: id(10 + index) },
      { signal: owner.signal },
    ]);
});
it("retries only transient admission failure once and stops before later batches on refusal", async () => {
  for (const code of ["retry_later", "denied"] as const) {
    const read = vi
      .fn<DataAdapter["readScheduleDeletionImpact"]>()
      .mockRejectedValue(platformError(code));
    await expect(
      readFlowRemovalImpacts(
        { readScheduleDeletionImpact: read },
        context,
        flow,
        fields,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code });
    expect(read).toHaveBeenCalledTimes(code === "retry_later" ? 6 : 3);
    expect(
      new Set(
        read.mock.calls.map(
          (call) => scheduleDeletionRequestSchema.parse(call[1]).scheduleId,
        ),
      ),
    ).toEqual(new Set([10, 11, 12].map(id)));
  }
});
it("cancels active review reads without starting another batch or publishing late responses", async () => {
  const owner = new AbortController();
  const held = deferredAuth<ScheduleDeletionImpact>();
  const read = vi.fn<DataAdapter["readScheduleDeletionImpact"]>(
    () => held.promise,
  );
  const pending = readFlowRemovalImpacts(
    { readScheduleDeletionImpact: read },
    context,
    flow,
    fields,
    owner.signal,
  );
  const rejected = expect(pending).rejects.toThrow("request_interrupted");
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  owner.abort();
  await rejected;
  held.resolve(impact(id(10)));
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(3);
  expect(read.mock.calls.every((call) => call[2]?.signal?.aborted)).toBe(true);
  await expect(
    readFlowRemovalImpacts(
      { readScheduleDeletionImpact: read },
      context,
      flow,
      fields,
      owner.signal,
    ),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(read).toHaveBeenCalledTimes(3);
});
it("does not read retained children or an empty removal set and still refuses an aborted owner", async () => {
  const read = vi.fn<DataAdapter["readScheduleDeletionImpact"]>(
    async (_, request) =>
      impact(scheduleDeletionRequestSchema.parse(request).scheduleId),
  );
  const retained = {
    ...fields,
    schedules: flow.schedules.slice(1).map((row) => ({
      id: row.id,
      amount: row.amount,
      timing: {
        kind: "one-time" as const,
        oneTimeDate: "2026-11-07",
        endDate: null,
        startingPosition: 1,
      },
    })),
  };
  expect(
    (
      await readFlowRemovalImpacts(
        { readScheduleDeletionImpact: read },
        context,
        flow,
        retained,
        new AbortController().signal,
      )
    ).map((row) => row.scheduleId),
  ).toEqual([id(10)]);
  expect(
    await readFlowRemovalImpacts(
      { readScheduleDeletionImpact: read },
      context,
      { ...flow, schedules: [] },
      fields,
      new AbortController().signal,
    ),
  ).toEqual([]);
  const owner = new AbortController();
  owner.abort();
  await expect(
    readFlowRemovalImpacts(
      { readScheduleDeletionImpact: read },
      context,
      { ...flow, schedules: [] },
      fields,
      owner.signal,
    ),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(read).toHaveBeenCalledTimes(1);
});
