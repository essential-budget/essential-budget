import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  budgetOccurrencesSchema,
  createBudgetOccurrenceCollection,
  historyDeletionContext,
  historyDeletionIntent,
  platformError,
  type BudgetOccurrences,
  type DataAdapter,
  type OccurrenceWriteIntent,
  type SessionContext,
} from "@essential-budget/platform";
import { useHistoryMutation } from "../src/useHistoryMutation.js";
import { categoryData } from "./report-category-fixture.js";

const mocks = vi.hoisted(() => ({
  present: vi.fn(async () => {}),
  t: (key: string) => key,
}));
vi.mock("@ionic/react", () => ({ useIonToast: () => [mocks.present] }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: mocks.t }) }));
const cleanups: (() => void)[] = [];
beforeEach(() => {
  mocks.present.mockClear();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
  act(() => {
    for (const dispose of cleanups.splice(0)) dispose();
  });
});
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function originalContext(data: BudgetOccurrences) {
  const history = data.history[0]!;
  return historyDeletionContext(data, history.id, {
    budgetId: data.budgetId,
    permission: data.permission,
    scopeRevision: data.scopeRevision,
    history: {
      id: history.id,
      version: history.version,
      flowId: history.flowId,
      scheduleId: history.scheduleId,
      position: history.position,
    },
    totalCount: 0,
    items: [],
  });
}
function completeRead(data: BudgetOccurrences, revision: number) {
  return budgetOccurrencesSchema.parse({
    ...data,
    scopeRevision: revision,
    history: [],
    flows: data.flows.map((row) => ({
      ...row,
      schedules: row.schedules.map((schedule) => ({
        ...schedule,
        ...(schedule.id === data.history[0]!.scheduleId
          ? { removedHistoryPositions: [1] }
          : {}),
      })),
    })),
  });
}
async function fixture() {
  const data = categoryData();
  const context = originalContext(data);
  const session: SessionContext = {
    connectionId: id(101),
    instanceId: id(102),
    userId: id(103),
    generation: 1,
    mode: "hosted",
  };
  const lifetime = new AbortController();
  const saved = new Map<string, OccurrenceWriteIntent>();
  const read = vi.fn<DataAdapter["readBudgetOccurrences"]>(async () => data);
  const write = vi.fn<DataAdapter["mutateHistoryDeletion"]>(
    async (_session, command) => ({
      requestId: command.requestId,
      scopeRevision: command.expectedScopeRevision + 1,
      entities: [],
      deleted: [
        {
          kind: "history",
          id: command.historyId,
          budgetId: command.budgetId,
          version: command.expectedVersion + 1,
        },
      ],
    }),
  );
  const store = createBudgetOccurrenceCollection({
    context: session,
    lifetime: lifetime.signal,
    initial: {
      budgetId: data.budgetId,
      permission: data.permission,
      scopeRevision: data.scopeRevision,
    },
    journal: {
      read: () => [...saved.values()],
      put: (value) => {
        saved.set(value.requestId, structuredClone(value));
      },
      remove: (requestId) => {
        saved.delete(requestId);
      },
    },
    data: { readBudgetOccurrences: read, mutateHistoryDeletion: write },
  });
  cleanups.push(store.dispose);
  await store.refresh();
  read.mockResolvedValue(completeRead(data, 2));
  const onClose = vi.fn(),
    onCommitted = vi.fn(),
    readCurrent = vi.fn(async () => context);
  const hook = renderHook(() =>
    useHistoryMutation({
      store,
      context,
      readCurrent,
      onClose,
      onCommitted,
      prepare: historyDeletionIntent,
      actionLabel: "historyRemove",
      reviewLabel: "historyRemoveReview",
    }),
  );
  return {
    data,
    context,
    lifetime,
    saved,
    read,
    write,
    store,
    onClose,
    onCommitted,
    readCurrent,
    hook,
  };
}

it("confirms the actual receipt once and retains canonical financial reads until reload", async () => {
  const f = await fixture();
  await act(async () => {
    await f.hook.result.current.run();
    await f.store.settled();
  });
  expect(f.write).toHaveBeenCalledTimes(1);
  expect(f.onCommitted).toHaveBeenCalledTimes(1);
  expect(f.write.mock.calls[0]![1]).toMatchObject({
    command: "history.delete",
    historyId: f.context.baseline.history.id,
    expectedScopeRevision: 1,
  });
  expect(f.write.mock.calls[0]![1]).not.toHaveProperty("baseline");
  expect(f.store.getSnapshot().data?.accounts).toEqual(f.data.accounts);
  expect(f.store.getSnapshot().data?.history).toEqual([]);
  expect(f.saved.size).toBe(0);
});
it("retries the unchanged original command after an uncertain reply and a newer complete read", async () => {
  const f = await fixture();
  f.write.mockRejectedValueOnce(platformError("transport_outcome_unknown"));
  await act(async () => {
    await f.hook.result.current.run();
  });
  expect(f.hook.result.current.uncertain).toBe(true);
  expect(f.onCommitted).not.toHaveBeenCalled();
  const command = f.write.mock.calls[0]![1];
  await act(async () => {
    await f.store.refresh();
  });
  expect(f.store.getSnapshot().data?.history).toEqual([]);
  await act(async () => {
    await f.hook.result.current.run();
  });
  expect(f.write.mock.calls[1]![1]).toEqual(command);
  expect(f.onCommitted).toHaveBeenCalledTimes(1);
  expect(f.saved.size).toBe(0);
});
it("requires an explicit reviewed retry after conflict and pins that fresh version only then", async () => {
  const f = await fixture();
  const fresh = structuredClone(f.data);
  fresh.scopeRevision = 2;
  fresh.history[0]!.version = 2;
  fresh.history[0]!.name = "Reviewed recorded event";
  const review = originalContext(fresh);
  f.read.mockResolvedValue(fresh);
  f.readCurrent.mockImplementation(async () => {
    await f.store.refresh();
    return review;
  });
  f.write.mockRejectedValueOnce(platformError("version_conflict"));
  await act(async () => {
    await f.hook.result.current.run();
  });
  await waitFor(() => expect(f.hook.result.current.reviewed).toEqual(review));
  expect(f.hook.result.current.showConflict).toBe(true);
  expect(f.write).toHaveBeenCalledTimes(1);
  await act(async () => {
    await f.hook.result.current.run();
  });
  expect(f.write).toHaveBeenCalledTimes(1);
  f.read.mockResolvedValue(completeRead(fresh, 3));
  await act(async () => {
    await f.hook.result.current.run(review);
    await f.store.settled();
  });
  expect(f.write.mock.calls[1]![1]).toMatchObject({
    expectedVersion: 2,
    expectedScopeRevision: 2,
  });
  expect(f.write.mock.calls[1]![1].requestId).not.toBe(
    f.write.mock.calls[0]![1].requestId,
  );
  expect(f.onCommitted).toHaveBeenCalledTimes(1);
});
it("keeps a failed conflict review visible with an explicit retry", async () => {
  const f = await fixture();
  f.write.mockRejectedValueOnce(platformError("version_conflict"));
  f.readCurrent.mockRejectedValueOnce(platformError("retry_later"));
  await act(async () => {
    await f.hook.result.current.run();
  });
  await waitFor(() =>
    expect(f.hook.result.current.reviewError).toMatchObject({
      code: "retry_later",
    }),
  );
  expect(f.hook.result.current.reviewed).toBeNull();
  expect(f.write).toHaveBeenCalledTimes(1);
  await act(async () => {
    await f.hook.result.current.review();
  });
  expect(f.hook.result.current.reviewed).toEqual(f.context);
  expect(f.hook.result.current.reviewError).toBeNull();
  expect(f.write).toHaveBeenCalledTimes(1);
});
it("suppresses a dismissed request's late UI callback while its durable owner still settles", async () => {
  const f = await fixture();
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = f.write.getMockImplementation()!;
  f.write.mockImplementation(async (...args) => {
    await gate;
    return original(...args);
  });
  let pending: Promise<void>;
  act(() => {
    pending = f.hook.result.current.run();
  });
  await waitFor(() => expect(f.write).toHaveBeenCalledTimes(1));
  f.hook.unmount();
  release();
  await pending!;
  await f.store.settled();
  expect(f.onCommitted).not.toHaveBeenCalled();
  expect(f.store.getSnapshot().data?.history).toEqual([]);
});
it("closes on access loss and blocks later dispatch", async () => {
  const f = await fixture();
  await act(async () => {
    f.lifetime.abort();
  });
  expect(f.onClose).toHaveBeenCalled();
  expect(f.hook.result.current.blocked).toBe(true);
  await act(async () => {
    await f.hook.result.current.run();
  });
  expect(f.write).not.toHaveBeenCalled();
  expect(f.onCommitted).not.toHaveBeenCalled();
});
