import { describe, expect, it } from "vitest";
import {
  transactionFormBaseline,
  transactionFormEditable,
  initialTransactionForm,
  transactionFormInput,
  transactionFormDirty,
  pendingTransactionForm,
} from "../src/transaction-form.js";
import { snapshot, payment, metadata } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const target = {
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  dueDate: "2026-01-01",
};
const value = {
  date: "2026-01-01",
  amount: 1250,
  description: "Synthetic purchase",
};
const initial = () => initialTransactionForm(value, "USD", "en-US");
const read = (input: unknown) => transactionFormInput(input, "USD", "en-US");
const pending = (input: unknown, creating = true) =>
  pendingTransactionForm(input, creating, "USD", "en-US");

describe("pinned transaction form context", () => {
  it("detaches one target's actual payments and retains protected inspection rows", () => {
    const data = snapshot();
    const flow = data.flows[0]!;
    flow.schedules.push({ ...flow.schedules[0]!, id: id(6) });
    data.flows.push({
      ...flow,
      id: id(7),
      schedules: [{ ...flow.schedules[0]!, id: id(8), flowId: id(7) }],
    });
    data.openTransactions = [
      payment(),
      payment(81, {
        receiptId: id(90),
        source: "receipt",
        balanceState: "deferred",
      }),
      payment(82, { position: 2 }),
      payment(83, { scheduleId: id(6) }),
      payment(84, { flowId: id(7), scheduleId: id(8) }),
    ];
    const baseline = transactionFormBaseline(
      freeze(structuredClone(data)),
      target,
    );
    expect(baseline.transactions).toEqual(data.openTransactions.slice(0, 2));
    expect(baseline.transactions[0]).not.toBe(data.openTransactions[0]);
    expect(baseline.occurrence.scopeRevision).toBe(7);
    expect(baseline.posting).toEqual({
      accountId: id(3),
      transferToAccountId: null,
    });
    expect(baseline.category.id).toBe(id(4));
    for (const row of [
      baseline,
      baseline.transactions,
      ...baseline.transactions,
      baseline.posting,
      baseline.category,
      baseline.occurrence,
    ])
      expect(Object.isFrozen(row)).toBe(true);
    data.openTransactions[0]!.amount = 100;
    data.flows[0]!.accountId = id(9);
    expect(baseline.transactions[0]!.amount).toBe(25);
    expect(baseline.posting.accountId).toBe(id(3));
  });
  it("preserves inherited transfer accounts and explicit source/category/null overrides", () => {
    const data = snapshot();
    data.accounts.push({ ...data.accounts[0]!, id: id(9) });
    data.categories[0]!.type = "transfer";
    data.flows[0]!.transferToAccountId = id(9);
    expect(transactionFormBaseline(data, target).posting).toEqual({
      accountId: id(3),
      transferToAccountId: id(9),
    });
    data.categories.push({
      ...data.categories[0]!,
      id: id(10),
      type: "expense",
    });
    data.changes.push({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      accountId: id(9),
      categoryId: id(10),
      transferToAccountId: null,
    });
    const baseline = transactionFormBaseline(data, target);
    expect(baseline.posting).toEqual({
      accountId: id(9),
      transferToAccountId: null,
    });
    expect(baseline.category.type).toBe("expense");
    data.changes[0]!.categoryId = id(4);
    data.changes[0]!.transferToAccountId = id(3);
    expect(transactionFormBaseline(data, target).posting).toEqual({
      accountId: id(9),
      transferToAccountId: id(3),
    });
  });
  it.each([
    "missing category",
    "missing source",
    "missing destination",
    "null destination",
    "same account",
    "nontransfer destination",
  ])("refuses %s context", (mode) => {
    const data = snapshot();
    if (mode === "missing category") data.categories = [];
    else if (mode === "missing source") data.accounts = [];
    else {
      data.categories[0]!.type =
        mode === "nontransfer destination" ? "expense" : "transfer";
      data.flows[0]!.transferToAccountId =
        mode === "null destination"
          ? null
          : mode === "same account"
            ? id(3)
            : id(9);
    }
    expect(() => transactionFormBaseline(data, target)).toThrow();
  });
  it("refuses foreign budgets, unknown targets and dates outside the selected occurrence", () => {
    for (const patch of [
      { budgetId: id(99) },
      { flowId: id(99) },
      { scheduleId: id(99) },
      { position: 2 },
      { dueDate: "invalid" },
    ])
      expect(() =>
        transactionFormBaseline(snapshot(), { ...target, ...patch }),
      ).toThrow();
  });
  it.each([
    { source: "receipt" },
    { source: "bank-reconciled" },
    { sourceIdentity: id(9) },
    { receiptId: id(9) },
    { historyId: id(9) },
    { flowId: null },
    { balanceState: "deferred" },
    { balanceState: "inert" },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER },
  ])("refuses editing a protected or malformed original %j", (patch) => {
    expect(transactionFormEditable({ ...payment(), ...patch })).toBe(false);
  });
  it("allows a valid open applied manual payment without inventing authority", () => {
    expect(transactionFormEditable(payment())).toBe(true);
    expect(
      transactionFormEditable(
        payment(80, { amount: 0, version: Number.MAX_SAFE_INTEGER - 1 }),
      ),
    ).toBe(true);
    expect(transactionFormEditable(null)).toBe(false);
  });
});

describe("retained transaction drafts", () => {
  it("starts blank or formats an explicit date-only prefill", () => {
    expect(initialTransactionForm(null, "USD", "en-US")).toEqual({
      date: "",
      amountText: "",
      description: "",
    });
    expect(initial()).toEqual({
      date: "2026-01-01",
      amountText: "$12.50",
      description: "Synthetic purchase",
    });
    expect(
      initialTransactionForm(
        { ...value, description: null, amount: 0 },
        "USD",
        "en-US",
      ),
    ).toEqual({ date: "2026-01-01", amountText: "$0.00", description: "" });
    expect(initialTransactionForm(payment(), "USD", "en-US")).toEqual({
      date: "2026-01-01",
      amountText: "$0.25",
      description: "",
    });
    expect(() =>
      initialTransactionForm({ ...value, unexpected: true }, "USD", "en-US"),
    ).toThrow();
    expect(() =>
      initialTransactionForm({ ...value, amount: -1 }, "USD", "en-US"),
    ).toThrow();
  });
  it.each([
    ["USD", "en-US", 1250],
    ["EUR", "es-ES", 1250],
    ["JPY", "ja-JP", 1250],
    ["KWD", "ar-KW", 1250],
    ["USD", "en-US", Number.MAX_SAFE_INTEGER],
  ] as const)(
    "round-trips %s / %s at safe minor-unit precision",
    (currency, locale, amount) => {
      const expected = { ...value, amount };
      expect(
        transactionFormInput(
          initialTransactionForm(expected, currency, locale),
          currency,
          locale,
        ),
      ).toEqual(expected);
    },
  );
  it.each([
    null,
    { date: "2026-01-01" },
    { ...initial(), unexpected: true },
    { ...initial(), date: "2026-02-30" },
    { ...initial(), date: "2026-01-01T12:00:00Z" },
    { ...initial(), amountText: "" },
    { ...initial(), amountText: "$0.00" },
    { ...initial(), amountText: "-$0.01" },
    { ...initial(), amountText: "12.345" },
    { ...initial(), amountText: "90071992547409.92" },
    { ...initial(), description: "x".repeat(1001) },
    { ...initial(), description: "invalid\0value" },
    { ...initial(), description: "invalid\ud800value" },
  ])("keeps invalid fields uncommitted", (draft) => {
    expect(read(draft)).toBeNull();
    expect(pending(draft, false)).toEqual({ status: "invalid" });
  });
  it("normalizes optional descriptions and accepts a positive single minor unit", () => {
    expect(
      read({ ...initial(), amountText: "$0.01", description: "  " }),
    ).toEqual({ ...value, amount: 1, description: null });
    expect(
      read({ ...initial(), description: "  Updated  " })?.description,
    ).toBe("Updated");
    expect(
      read({ ...initial(), description: "💰".repeat(1000) })?.description,
    ).toHaveLength(2000);
  });
  it("keeps untouched prefill clean and notices each edited field", () => {
    const original = freeze(initial());
    expect(transactionFormDirty(original, { ...original })).toBe(false);
    for (const patch of [
      { date: "2026-01-02" },
      { amountText: "$12.51" },
      { description: "Changed" },
    ])
      expect(transactionFormDirty(original, { ...original, ...patch })).toBe(
        true,
      );
  });
  it("classifies blank, incomplete and valid open work without mutating it", () => {
    expect(
      pending({ date: "2026-01-01", amountText: "  ", description: "  " }),
    ).toEqual({ status: "blank" });
    expect(
      pending({ ...initial(), amountText: "", description: "Unfinished" }),
    ).toEqual({ status: "invalid" });
    const draft = freeze(initial());
    expect(pending(draft)).toEqual({ status: "valid", value });
    expect(pending(draft, false)).toEqual({ status: "valid", value });
    expect(draft).toEqual(initial());
  });
});
