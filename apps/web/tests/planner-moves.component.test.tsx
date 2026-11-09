import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createBudgetOccurrenceCollection,
  budgetOccurrencesSchema,
  occurrenceMoveResultSchema,
  type SessionContext,
  platformError,
  preparePlannerMove,
  plannerMoveOccurrences,
  plannerOccurrenceId,
} from "@essential-budget/platform";
import { usePlannerMoves } from "../src/planner/usePlannerMoves.js";

const present = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@ionic/react", () => ({ useIonToast: () => [present] }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
const cleanups: (() => void)[] = [];
beforeEach(() => {
  present.mockClear();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});
const id = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
function movementFixture() {
  const context: SessionContext = {
    connectionId: id(10),
    instanceId: id(11),
    userId: id(12),
    generation: 1,
    mode: "hosted",
  };
  const metadata = {
    budgetId: id(20),
    version: 1,
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
  };
  const labels = {
    name: "Synthetic",
    description: null,
    sortOrder: "1",
    iconName: null,
  };
  const initial = budgetOccurrencesSchema.parse({
    budgetId: id(20),
    permission: "owner",
    scopeRevision: 4,
    accounts: [
      {
        ...metadata,
        ...labels,
        id: id(3),
        type: "checking",
        balance: 1000,
        bankAccountId: null,
        lastModifiedBy: null,
      },
    ],
    categories: [
      { ...metadata, ...labels, id: id(4), type: "expense", parentId: null },
    ],
    flows: [
      {
        ...metadata,
        name: labels.name,
        description: labels.description,
        sortOrder: labels.sortOrder,
        id: id(1),
        accountId: id(3),
        categoryId: id(4),
        transferToAccountId: null,
        autoPay: false,
        showProgress: true,
        spansPeriod: false,
        bankDescription: null,
        schedules: [
          {
            ...metadata,
            id: id(2),
            flowId: id(1),
            amount: 100,
            kind: "one-time",
            oneTimeDate: "2026-01-01",
            startDate: null,
            endDate: null,
            intervalEvery: null,
            monthDays: [],
            weekdays: [],
            startingPosition: 1,
            resolvedPositions: [],
            deletedPositions: [],
          },
        ],
      },
    ],
    changes: [],
    history: [],
    openTransactions: [],
  });
  const target = {
    eventId: `${id(2)}:1`,
    payOnDate: "2026-02-10",
    afterId: null,
  };
  const intent = preparePlannerMove(initial, target, id(900), "en-US")!;
  const parent = {
    ...initial.flows[0]!,
    version: 2,
    updatedAt: "2026-01-02T12:00:00.000Z",
  };
  const change = {
    ...metadata,
    id: id(70),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    payOnDate: target.payOnDate,
    sortOrder: "1",
    createdAt: "2026-01-02T12:00:00.000Z",
    updatedAt: "2026-01-02T12:00:00.000Z",
  };
  const receipt = occurrenceMoveResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: 5,
    entities: [
      { kind: "flow", entity: parent },
      { kind: "occurrence-change", entity: change },
    ],
    deleted: [],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 5,
    flows: [parent],
    changes: [change],
  });
  return { initial, intent, receipt, committed, context };
}
async function fixture() {
  const values = movementFixture();
  const read = vi.fn(async () => values.initial);
  const store = createBudgetOccurrenceCollection({
    context: values.context,
    lifetime: new AbortController().signal,
    initial: {
      budgetId: values.initial.budgetId,
      permission: "owner",
      scopeRevision: 4,
    },
    journal: { read: () => [], put: () => {}, remove: () => {} },
    data: { readBudgetOccurrences: read },
  });
  cleanups.push(store.dispose);
  await store.refresh();
  const moved = vi.fn();
  const mutate = vi.spyOn(store, "mutate").mockResolvedValue(values.receipt);
  const hook = renderHook(() =>
    usePlannerMoves(store, values.initial, "en-US", moved),
  );
  cleanups.push(hook.unmount);
  return {
    ...values,
    store,
    read,
    moved,
    mutate,
    ...hook,
    target: values.intent.planner!.target,
  };
}
it("does not turn a confirmed write into uncertainty when acknowledgment reading fails", async () => {
  const f = await fixture();
  f.read.mockRejectedValue(platformError("retry_later"));
  let saved = false;
  await act(async () => {
    saved = await f.result.current.move(f.target);
  });
  expect(saved).toBe(true);
  expect(f.mutate).toHaveBeenCalledOnce();
  expect(f.moved).toHaveBeenCalledWith(f.target);
  expect(f.result.current.review).toBeNull();
  expect(f.store.getSnapshot().error?.code).toBe("retry_later");
});
it("keeps the gesture's original read and requires explicit review after newer data", async () => {
  const f = await fixture();
  const newer = { ...f.initial, scopeRevision: 5 };
  f.read.mockResolvedValue(newer);
  await act(async () => {
    await f.store.refresh();
  });
  const captured = f.result.current.move;
  await act(async () => {
    expect(await captured(f.target)).toBe(false);
  });
  expect(f.mutate).not.toHaveBeenCalled();
  expect(f.result.current.review).toMatchObject({
    original: null,
    target: f.target,
    conflict: true,
    context: { target: f.target },
  });
  await act(async () => {
    expect(await f.result.current.move(f.target, newer)).toBe(true);
  });
  expect(f.mutate).toHaveBeenCalledWith(
    expect.objectContaining({ expectedScopeRevision: 5 }),
  );
  expect(f.result.current.review).toBeNull();
});
it("waits for an in-flight read without replacing the captured original", async () => {
  const f = await fixture();
  let finish!: (value: typeof f.initial) => void;
  f.read.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const reading = f.store.refresh();
  const moving = f.result.current.move(f.target);
  expect(f.mutate).not.toHaveBeenCalled();
  f.read.mockResolvedValue(f.initial);
  await act(async () => {
    finish(f.initial);
    await reading;
    expect(await moving).toBe(true);
  });
  expect(f.mutate).toHaveBeenCalledWith(
    expect.objectContaining({ expectedScopeRevision: 4 }),
  );
});
it("reviews an originally unchanged target when its complete scope has changed", async () => {
  const f = await fixture();
  const target = { ...f.target, payOnDate: "2026-01-01" };
  const ids = plannerMoveOccurrences(f.initial, target, "en-US").map(
    plannerOccurrenceId,
  );
  target.afterId = ids[ids.indexOf(target.eventId) - 1] ?? null;
  expect(
    preparePlannerMove(f.initial, target, crypto.randomUUID(), "en-US"),
  ).toBeNull();
  f.read.mockResolvedValue({ ...f.initial, scopeRevision: 5 });
  await act(async () => {
    await f.store.refresh();
  });
  await act(async () => {
    expect(await f.result.current.move(target)).toBe(false);
  });
  expect(f.mutate).not.toHaveBeenCalled();
  expect(f.moved).not.toHaveBeenCalled();
  expect(f.result.current.review).toMatchObject({ target, conflict: true });
});
it("retains original semantic context when an unchanged recovered request conflicts", async () => {
  const f = await fixture();
  const get = vi.spyOn(f.store, "getPendingIntent").mockReturnValue(f.intent);
  const retry = vi
    .spyOn(f.store, "retry")
    .mockRejectedValue(platformError("version_conflict"));
  await act(async () => {
    await f.result.current.retry(f.intent.requestId);
  });
  expect(get).toHaveBeenCalledWith(f.intent.requestId);
  expect(retry).toHaveBeenCalledExactlyOnceWith(f.intent.requestId);
  expect(f.mutate).not.toHaveBeenCalled();
  expect(f.result.current.review).toMatchObject({
    target: f.intent.planner!.target,
    context: f.intent.planner,
    conflict: true,
  });
});
it("suppresses late selection and follow-up reads after the view unmounts", async () => {
  const f = await fixture();
  let finish!: () => void;
  f.mutate.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(f.receipt);
      }),
  );
  const moving = f.result.current.move(f.target);
  f.unmount();
  finish();
  expect(await moving).toBe(false);
  expect(f.moved).not.toHaveBeenCalled();
  expect(f.read).toHaveBeenCalledTimes(1);
});
it("rechecks current write authority before a captured gesture dispatches", async () => {
  const f = await fixture();
  f.read.mockResolvedValue({ ...f.initial, permission: "view" });
  await act(async () => {
    await f.store.refresh();
  });
  await act(async () => {
    expect(await f.result.current.move(f.target)).toBe(false);
  });
  expect(f.mutate).not.toHaveBeenCalled();
  expect(f.moved).not.toHaveBeenCalled();
  expect(f.result.current.review).toBeNull();
});

it("focuses the current event date after replaying an older successful move", async () => {
  const f = await fixture();
  const newer = {
    ...f.committed,
    scopeRevision: 6,
    changes: f.committed.changes.map((row) => ({
      ...row,
      payOnDate: "2026-03-01",
      version: 2,
    })),
  };
  f.read.mockResolvedValue(newer);
  await act(async () => {
    await f.store.refresh();
  });
  vi.spyOn(f.store, "getPendingIntent").mockReturnValue(f.intent);
  vi.spyOn(f.store, "retry").mockResolvedValue(f.receipt);
  await act(async () => {
    await f.result.current.retry(f.intent.requestId);
  });
  expect(f.moved).toHaveBeenCalledExactlyOnceWith({
    ...f.target,
    payOnDate: "2026-03-01",
  });
  expect(f.store.getSnapshot().data).toEqual(newer);
});
it("reports a recovered raw move conflict when no Planner display context exists", async () => {
  const f = await fixture();
  const raw = { ...f.intent };
  delete raw.planner;
  vi.spyOn(f.store, "getPendingIntent").mockReturnValue(raw);
  vi.spyOn(f.store, "retry").mockRejectedValue(
    platformError("version_conflict"),
  );
  await act(async () => {
    await f.result.current.retry(f.intent.requestId);
  });
  expect(f.result.current.review).toBeNull();
  expect(present).toHaveBeenCalledOnce();
  expect(f.mutate).not.toHaveBeenCalled();
});
it("does not dispatch a waiting gesture after its view unmounts", async () => {
  const f = await fixture();
  let finish!: (value: typeof f.initial) => void;
  f.read.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const reading = f.store.refresh();
  const moving = f.result.current.move(f.target);
  f.unmount();
  finish(f.initial);
  await reading;
  expect(await moving).toBe(false);
  expect(f.mutate).not.toHaveBeenCalled();
  expect(f.moved).not.toHaveBeenCalled();
});
