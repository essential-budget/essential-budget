import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { transactionFormBaseline } from "@essential-budget/platform";
import { useTransactionEditor } from "../src/useTransactionEditor.js";
const id = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
function baseline() {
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
  return transactionFormBaseline(
    {
      budgetId: id(20),
      permission: "edit",
      scopeRevision: 1,
      changes: [],
      history: [],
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
          id: id(1),
          name: "Synthetic",
          description: null,
          sortOrder: "1",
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
              kind: "monthly",
              startDate: "2026-01-01",
              endDate: null,
              intervalEvery: 1,
              monthDays: [1],
              startingPosition: 1,
              oneTimeDate: null,
              weekdays: [],
              resolvedPositions: [],
              deletedPositions: [],
            },
          ],
        },
      ],
      openTransactions: [
        {
          ...metadata,
          id: id(80),
          flowId: id(1),
          scheduleId: id(2),
          position: 1,
          date: "2026-01-01",
          amount: 25,
          description: "  Original text  ",
          source: "manual",
          sourceIdentity: null,
          receiptId: null,
          historyId: null,
          balanceState: "applied",
        },
      ],
    },
    {
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      dueDate: "2026-01-01",
    },
  );
}

it("stages typing that has not been rendered yet and keeps edits to separate fields", () => {
  const view = renderHook(() =>
    useTransactionEditor(baseline(), "USD", "en-US", () => "2026-01-01"),
  );
  act(() => view.result.current.edit(view.result.current.rows[0]!));
  const rendered = view.result.current;
  act(() => {
    rendered.change({ description: "Corrected" });
    rendered.change({ amountText: "4.00" });
    expect(rendered.capture()[0]!.value).toMatchObject({
      amount: 400,
      description: "Corrected",
    });
    rendered.stage();
    rendered.change({ amountText: "9.00" });
  });
  expect(view.result.current.inline).toBeNull();
  expect(view.result.current.rows[0]!.value).toMatchObject({
    amount: 400,
    description: "Corrected",
  });
});

it("keeps untouched new drafts clean and header capture independent from local staging", () => {
  const original = baseline();
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => "2026-01-01"),
  );
  act(() => view.result.current.add());
  expect(view.result.current.dirty).toBe(false);
  expect(view.result.current.inline?.draft.date).toBe("2026-01-01");
  expect(view.result.current.capture()).toEqual(view.result.current.rows);
  act(() =>
    view.result.current.change({
      date: "2026-01-02",
      amountText: "0.40",
      description: "New text",
    }),
  );
  expect(view.result.current.dirty).toBe(true);
  const first = view.result.current.capture(),
    second = view.result.current.capture();
  expect(second).toEqual(first);
  expect(first).toHaveLength(2);
  expect(view.result.current.rows).toHaveLength(1);
  const stage = view.result.current.stage;
  act(() => {
    stage();
    stage();
  });
  expect(view.result.current.rows).toEqual(first);
  expect(view.result.current.inline).toBeNull();
  expect(original.transactions[0]!.amount).toBe(25);
});

it("retains invalid open work and its errors until corrected or explicitly canceled", () => {
  const original = baseline();
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => "2026-01-01"),
  );
  act(() => view.result.current.add());
  act(() =>
    view.result.current.change({
      date: "",
      amountText: "0.40",
      description: "",
    }),
  );
  act(() => view.result.current.stage());
  expect(view.result.current.attempted).toBe(true);
  expect(view.result.current.error).not.toBeNull();
  expect(view.result.current.rows).toHaveLength(1);
  expect(view.result.current.inline?.draft.amountText).toBe("0.40");
  view.rerender();
  expect(view.result.current.inline?.draft.amountText).toBe("0.40");
  act(() => view.result.current.cancel());
  expect(view.result.current.error).toBeNull();
  expect(view.result.current.dirty).toBe(false);
});

it("retains untouched original text through staging and explicit deletion", () => {
  const original = baseline();
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => "2026-01-01"),
  );
  act(() => view.result.current.edit(view.result.current.rows[0]!));
  act(() =>
    view.result.current.change({
      ...view.result.current.inline!.draft,
      amountText: "0.40",
    }),
  );
  act(() => view.result.current.stage());
  expect(view.result.current.rows[0]!.value).toEqual({
    date: "2026-01-01",
    amount: 40,
    description: "  Original text  ",
  });
  expect(view.result.current.dirty).toBe(true);
  act(() =>
    view.result.current.remove({ kind: "existing", transactionId: id(80) }),
  );
  expect(view.result.current.rows).toEqual([]);
  expect(view.result.current.dirty).toBe(true);
});

it("keeps overflow drafts open without replacing the last valid staged rows", () => {
  const original = baseline();
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => "2026-01-01"),
  );
  act(() => view.result.current.add());
  act(() =>
    view.result.current.change({
      date: "2026-01-02",
      amountText: "90071992547409.91",
      description: "",
    }),
  );
  act(() => view.result.current.stage());
  expect(view.result.current.rows).toHaveLength(1);
  expect(view.result.current.inline).not.toBeNull();
  expect(view.result.current.error).not.toBeNull();
  act(() =>
    view.result.current.change({
      ...view.result.current.inline!.draft,
      amountText: "0.40",
    }),
  );
  act(() => view.result.current.stage());
  expect(view.result.current.rows).toHaveLength(2);
  expect(view.result.current.error).toBeNull();
});

it("captures the current scoped date for each new draft without changing an open draft across midnight", () => {
  const original = baseline();
  let today = "2026-01-01";
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => today),
  );
  act(() => view.result.current.add());
  expect(view.result.current.inline?.draft.date).toBe("2026-01-01");
  today = "2026-01-02";
  view.rerender();
  expect(view.result.current.inline?.draft.date).toBe("2026-01-01");
  expect(view.result.current.dirty).toBe(false);
  act(() => view.result.current.cancel());
  act(() => view.result.current.add());
  expect(view.result.current.inline?.draft.date).toBe("2026-01-02");
  expect(view.result.current.dirty).toBe(false);
});

it("pins a clean prefill once and captures it with one stable operation identity", () => {
  const original = baseline();
  const prefill = {
    date: "2026-01-03",
    amountText: "$1.25",
    description: "",
  };
  const view = renderHook(
    ({ value }) =>
      useTransactionEditor(original, "USD", "en-US", () => "2026-01-10", value),
    { initialProps: { value: prefill } },
  );
  expect(view.result.current.dirty).toBe(false);
  expect(view.result.current.rows).toHaveLength(1);
  const first = view.result.current.capture();
  expect(first).toHaveLength(2);
  expect(first.find((row) => row.kind === "new")!.value).toEqual({
    date: "2026-01-03",
    amount: 125,
    description: null,
  });
  expect(view.result.current.capture()).toEqual(first);
  view.rerender({ value: { ...prefill, amountText: "$9.99" } });
  expect(view.result.current.inline!.draft.amountText).toBe("$1.25");
  expect(view.result.current.capture()).toEqual(first);
  act(() => view.result.current.stage());
  expect(view.result.current.rows).toEqual(first);
  expect(view.result.current.inline).toBeNull();
  expect(view.result.current.dirty).toBe(true);
});

it("cancels a prefill without staging it and later Add uses a fresh blank draft", () => {
  const original = baseline();
  const prefill = { date: "2026-01-03", amountText: "$1.25", description: "" };
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => "2026-01-10", prefill),
  );
  const first = view.result.current.inline!.target;
  act(() => view.result.current.cancel());
  view.rerender();
  expect(view.result.current.inline).toBeNull();
  expect(view.result.current.rows).toHaveLength(1);
  expect(view.result.current.dirty).toBe(false);
  act(() => view.result.current.add());
  expect(view.result.current.inline!.target).not.toEqual(first);
  expect(view.result.current.inline!.draft).toEqual({
    date: "2026-01-10",
    amountText: "",
    description: "",
  });
});

it("retains edited prefill work and validates zero planned amounts at explicit capture", () => {
  const original = baseline();
  const prefill = { date: "2026-01-03", amountText: "$0.00", description: "" };
  const view = renderHook(() =>
    useTransactionEditor(original, "USD", "en-US", () => "2026-01-10", prefill),
  );
  expect(view.result.current.dirty).toBe(false);
  act(() => view.result.current.stage());
  expect(view.result.current.error).not.toBeNull();
  expect(view.result.current.rows).toHaveLength(1);
  act(() => view.result.current.change({ ...prefill, amountText: "$2.50" }));
  view.rerender();
  expect(view.result.current.dirty).toBe(true);
  expect(view.result.current.inline!.draft.amountText).toBe("$2.50");
  act(() => view.result.current.stage());
  expect(
    view.result.current.rows.find((row) => row.kind === "new")!.value.amount,
  ).toBe(250);
  expect(view.result.current.error).toBeNull();
});
