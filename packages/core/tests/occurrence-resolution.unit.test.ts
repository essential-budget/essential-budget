import { describe, expect, it } from "vitest";
import {
  occurrenceResolutionContext,
  occurrenceResolutionIntent,
  occurrenceTransactionPrefill,
} from "../src/occurrence-resolution.js";
import { occurrenceChangeEntitySchema } from "../src/occurrence-changes.js";
import { resolutionIntentCommand } from "../src/resolution-intent.js";
import { pendingTransactionForm } from "../src/transaction-form.js";
import { snapshot, payment, metadata } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const target = {
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  dueDate: "2026-01-01",
};
const requestId = id(900);
const changed = () => {
  const data = snapshot();
  data.changes.push(
    occurrenceChangeEntitySchema.parse({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      name: "Pinned original name",
      amount: 525,
      payOnDate: "2026-01-03",
      paidDate: "2026-01-02",
      status: "pending",
    }),
  );
  return data;
};
const transfer = () => {
  const data = snapshot();
  data.categories[0]!.type = "transfer";
  data.accounts.push({ ...data.accounts[0]!, id: id(5) });
  data.flows[0]!.transferToAccountId = id(5);
  data.flows[0]!.spansPeriod = true;
  return data;
};

describe("pinned resolution action context", () => {
  it("detaches original payment context without treating financial eligibility as authority", () => {
    const data = snapshot();
    data.openTransactions = [payment(), payment(81, { position: 2 })];
    const before = structuredClone(data);
    const result = occurrenceResolutionContext(freeze(data), target);
    expect(result).toMatchObject({
      name: "Synthetic current",
      originalsEditable: true,
      confirmEmpty: false,
      keepsPaymentBalance: true,
    });
    expect(data.permission).toBe("view");
    expect(result.baseline.transactions).toEqual([payment()]);
    expect(result.baseline.transactions[0]).not.toBe(data.openTransactions[0]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.baseline.transactions[0])).toBe(true);
    expect(data).toEqual(before);
  });

  it("pins the overridden name and keeps an empty dated event outside the prompt", () => {
    expect(occurrenceResolutionContext(changed(), target)).toMatchObject({
      name: "Pinned original name",
      confirmEmpty: false,
      keepsPaymentBalance: false,
    });
  });

  it.each(["expense", "income"] as const)(
    "prompts for an empty %s range and stops prompting after a recorded payment",
    (type) => {
      const data = snapshot();
      data.flows[0]!.spansPeriod = true;
      data.categories[0]!.type = type;
      expect(occurrenceResolutionContext(data, target).confirmEmpty).toBe(true);
      data.openTransactions = [payment()];
      expect(occurrenceResolutionContext(data, target)).toMatchObject({
        confirmEmpty: false,
        keepsPaymentBalance: true,
      });
    },
  );

  it("keeps transfers on their actual resolution path without a missing transaction destination", () => {
    const data = transfer();
    expect(occurrenceResolutionContext(data, target)).toMatchObject({
      originalsEditable: true,
      confirmEmpty: false,
    });
    expect(
      occurrenceTransactionPrefill(data, target, "USD", "en-US"),
    ).toBeNull();
    expect(
      occurrenceResolutionIntent(requestId, "resolve", data, target).command,
    ).toBe("occurrence.resolve");
  });

  it.each([
    { source: "bank-reconciled" as const, sourceIdentity: id(91) },
    {
      source: "receipt" as const,
      receiptId: id(90),
      balanceState: "deferred" as const,
    },
    { balanceState: "inert" as const },
    { version: Number.MAX_SAFE_INTEGER },
  ])("refuses to discard or archive a protected original %j", (patch) => {
    const data = snapshot();
    data.openTransactions = [payment(), payment(81, patch)];
    expect(occurrenceResolutionContext(data, target).originalsEditable).toBe(
      false,
    );
    for (const action of ["resolve", "skip"])
      expect(() =>
        occurrenceResolutionIntent(requestId, action, data, target),
      ).toThrow();
  });

  it("refuses a parent version that cannot safely advance", () => {
    const data = snapshot();
    data.flows[0]!.version = Number.MAX_SAFE_INTEGER;
    expect(occurrenceResolutionContext(data, target).originalsEditable).toBe(
      false,
    );
    expect(() =>
      occurrenceResolutionIntent(requestId, "resolve", data, target),
    ).toThrow();
  });

  it.each(["resolvedPositions", "deletedPositions"] as const)(
    "refuses an original that has moved into %s",
    (field) => {
      const data = snapshot();
      data.flows[0]!.schedules[0]![field] = [1];
      expect(() => occurrenceResolutionContext(data, target)).toThrow();
    },
  );

  it.each([
    { ...target, budgetId: id(21) },
    { ...target, flowId: id(6) },
    { ...target, scheduleId: id(6) },
    { ...target, position: 2 },
    { ...target, dueDate: "2026-01-02" },
  ])("refuses a missing or retimed selected identity %j", (selected) => {
    expect(() => occurrenceResolutionContext(snapshot(), selected)).toThrow();
  });
});

describe("original resolution intent", () => {
  it("uses the exact current parent and selected payment set without financial payload fields", () => {
    const data = changed();
    data.flows[0]!.version = 4;
    data.openTransactions = [payment(), payment(81, { position: 2 })];
    const intent = occurrenceResolutionIntent(
      requestId,
      "resolve",
      freeze(data),
      target,
    );
    expect(resolutionIntentCommand(intent)).toEqual({
      command: "occurrence.resolve",
      requestId,
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 4,
      paidDate: "2026-01-02",
    });
    expect(intent.baseline).toEqual({
      history: null,
      transactions: [payment()],
    });
  });

  it("keeps an absent or explicitly cleared paid date null", () => {
    for (const data of [snapshot(), changed()]) {
      if (data.changes[0]) data.changes[0].paidDate = null;
      expect(
        occurrenceResolutionIntent(requestId, "resolve", data, target),
      ).toMatchObject({
        command: "occurrence.resolve",
        paidDate: null,
      });
    }
  });

  it("skip omits paid-date input while retaining every original payment", () => {
    const data = changed();
    data.openTransactions = [payment(), payment(81)];
    const intent = occurrenceResolutionIntent(requestId, "skip", data, target);
    expect(resolutionIntentCommand(intent)).toEqual({
      command: "occurrence.skip",
      requestId,
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
    });
    expect(intent.baseline.transactions).toEqual(data.openTransactions);
  });

  it.each([undefined, null, "undo", 1])(
    "refuses an unsupported action %j",
    (action) => {
      expect(() =>
        occurrenceResolutionIntent(requestId, action, snapshot(), target),
      ).toThrow();
    },
  );

  it("refuses an invalid request identity", () => {
    expect(() =>
      occurrenceResolutionIntent("invalid", "resolve", snapshot(), target),
    ).toThrow();
  });
});

describe("transaction prefill from the pinned resolve prompt", () => {
  it("uses the inherited event amount and pay date without creating a payment", () => {
    const data = snapshot();
    expect(
      occurrenceTransactionPrefill(freeze(data), target, "USD", "en-US"),
    ).toEqual({
      date: "2026-01-01",
      amountText: "$1.00",
      description: "",
    });
    expect(data.openTransactions).toEqual([]);
  });

  it("uses overridden values and the explicit Spanish currency format", () => {
    expect(
      occurrenceTransactionPrefill(changed(), target, "EUR", "es-ES"),
    ).toEqual({
      date: "2026-01-03",
      amountText: "5,25\u00a0€",
      description: "",
    });
  });

  it("preserves zero prefill without turning it into a valid positive payment", () => {
    const data = changed();
    data.changes[0]!.amount = 0;
    const draft = occurrenceTransactionPrefill(data, target, "USD", "en-US");
    expect(draft?.amountText).toBe("$0.00");
    expect(pendingTransactionForm(draft, true, "USD", "en-US")).toEqual({
      status: "invalid",
    });
  });

  it("refuses an unsupported currency at the prefill boundary", () => {
    expect(() =>
      occurrenceTransactionPrefill(snapshot(), target, "invalid", "en-US"),
    ).toThrow();
  });
});
