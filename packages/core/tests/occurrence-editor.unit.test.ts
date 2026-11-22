import { describe, expect, it } from "vitest";
import { occurrenceEditorIntent } from "../src/occurrence-editor.js";
import {
  occurrenceCommandSchema,
  occurrenceChangeEntitySchema,
} from "../src/occurrence-changes.js";
import { occurrenceMutationIntent } from "../src/occurrence-intent.js";
import {
  initialTransactionEditor,
  applyTransactionEditorDraft,
} from "../src/transaction-editor.js";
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
const fields = () =>
  occurrenceCommandSchema.options[0].parse({
    command: "occurrence.update",
    requestId,
    budgetId: id(20),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    expectedFlowVersion: 1,
    expectedVersion: null,
    patch: { name: { operation: "set", value: "Explicit name" } },
  });
const added = () =>
  applyTransactionEditorDraft(
    [],
    { kind: "new", operationId: id(901) },
    { date: "2026-01-01", amountText: "0.25", description: "New payment" },
    "USD",
    "en-US",
  );
const change = () =>
  occurrenceChangeEntitySchema.parse({
    ...metadata,
    id: id(70),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    description: "  Unchanged  ",
    name: "Original override",
  });

describe("one retained occurrence editor Save", () => {
  it("returns no intent for no work and preserves the field-only recovery family", () => {
    const data = snapshot();
    data.openTransactions = [payment()];
    const rows = initialTransactionEditor(data.openTransactions);
    expect(
      occurrenceEditorIntent(requestId, data, target, null, rows),
    ).toBeNull();
    expect(
      occurrenceEditorIntent(requestId, data, target, fields(), rows),
    ).toEqual(occurrenceMutationIntent(fields(), null));
    data.changes = [change()];
    const reset = {
      ...fields(),
      command: "occurrence.reset",
      expectedVersion: 1,
    };
    const resetCommand = {
      command: reset.command,
      requestId: reset.requestId,
      budgetId: reset.budgetId,
      flowId: reset.flowId,
      scheduleId: reset.scheduleId,
      position: reset.position,
      expectedFlowVersion: reset.expectedFlowVersion,
      expectedVersion: reset.expectedVersion,
    };
    expect(
      occurrenceEditorIntent(requestId, data, target, resetCommand, rows),
    ).toEqual(occurrenceMutationIntent(resetCommand, change()));
  });
  it("pins exact original context for payment-only Save without normalizing untouched overrides", () => {
    const data = snapshot();
    data.changes = [change()];
    data.accounts.push({ ...data.accounts[0]!, id: id(5) });
    data.categories.push({ ...data.categories[0]!, id: id(6) });
    const intent = occurrenceEditorIntent(
      requestId,
      freeze(data),
      freeze(target),
      null,
      freeze(added()),
    );
    expect(intent).toMatchObject({
      command: "occurrence.save",
      requestId,
      expectedFlowVersion: 1,
      change: null,
      transactions: [
        {
          operation: "create",
          operationId: id(901),
          input: { date: "2026-01-01", amount: 25, description: "New payment" },
        },
      ],
      baseline: {
        flow: data.flows[0],
        change: change(),
        transactions: [],
        accounts: [data.accounts[0]],
        categories: [data.categories[0]],
      },
    });
    if (intent?.command !== "occurrence.save")
      throw new Error("Expected combined Save");
    expect(intent.baseline.flow).not.toBe(data.flows[0]);
    expect(intent.baseline.accounts).toHaveLength(1);
    expect(intent.baseline.categories).toHaveLength(1);
  });
  it("combines fields and explicit create, update and delete operations once", () => {
    const data = snapshot();
    data.openTransactions = [payment(), payment(81)];
    const rows = applyTransactionEditorDraft(
      initialTransactionEditor([data.openTransactions[0]]),
      { kind: "existing", transactionId: id(80) },
      { date: "2026-01-01", amountText: "0.40", description: "" },
      "USD",
      "en-US",
    );
    const intent = occurrenceEditorIntent(requestId, data, target, fields(), [
      ...rows,
      ...added(),
    ]);
    expect(intent).toMatchObject({
      command: "occurrence.save",
      change: {
        operation: "update",
        expectedVersion: null,
        patch: { name: { operation: "set", value: "Explicit name" } },
      },
      transactions: [
        {
          operation: "update",
          operationId: id(80),
          transactionId: id(80),
          expectedVersion: 1,
          patch: { amount: 40 },
        },
        {
          operation: "delete",
          operationId: id(81),
          transactionId: id(81),
          expectedVersion: 1,
        },
        { operation: "create", operationId: id(901), input: { amount: 25 } },
      ],
      baseline: { transactions: data.openTransactions },
    });
  });
  it("combines customization reset and deletion against the same exact original", () => {
    const data = snapshot();
    data.changes = [change()];
    data.openTransactions = [payment()];
    const reset = {
      command: "occurrence.reset",
      requestId,
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: 1,
    };
    expect(
      occurrenceEditorIntent(requestId, data, target, reset, []),
    ).toMatchObject({
      command: "occurrence.save",
      change: { operation: "reset", expectedVersion: 1 },
      transactions: [{ operation: "delete", transactionId: id(80) }],
      baseline: { change: change(), transactions: data.openTransactions },
    });
  });
  it.each([
    { requestId: id(99) },
    { budgetId: id(99) },
    { flowId: id(99) },
    { scheduleId: id(99) },
    { position: 2 },
    { expectedFlowVersion: 2 },
    { expectedVersion: 1 },
  ])("refuses a command detached from the pinned target %j", (patch) => {
    expect(() =>
      occurrenceEditorIntent(
        requestId,
        snapshot(),
        target,
        { ...fields(), ...patch },
        added(),
      ),
    ).toThrow();
  });
  it("refuses malformed or foreign current reference snapshots", () => {
    expect(() =>
      occurrenceEditorIntent(
        requestId,
        snapshot(),
        target,
        null,
        added(),
        null,
      ),
    ).toThrow();
    const other = snapshot();
    other.budgetId = id(99);
    other.accounts = [];
    other.categories = [];
    other.flows = [];
    expect(() =>
      occurrenceEditorIntent(
        requestId,
        snapshot(),
        target,
        null,
        added(),
        other,
      ),
    ).toThrow("invalid_input");
  });
  it("accepts newly selected actual references while preserving original versions and payment context", () => {
    const original = snapshot();
    original.openTransactions = [payment()];
    const current = structuredClone(original);
    current.flows[0]!.version = 2;
    current.openTransactions[0]!.amount = 50;
    current.accounts[0]!.balance = 123;
    current.accounts[0]!.version = 2;
    current.categories[0]!.name = "Current reference";
    current.accounts.push(
      { ...current.accounts[0]!, id: id(5) },
      { ...current.accounts[0]!, id: id(6) },
    );
    current.categories.push({
      ...current.categories[0]!,
      id: id(7),
      type: "transfer",
    });
    const command = {
      ...fields(),
      patch: {
        accountId: { operation: "set", value: id(5) },
        transferToAccountId: { operation: "set", value: id(6) },
        categoryId: { operation: "set", value: id(7) },
      },
    };
    const intent = occurrenceEditorIntent(
      requestId,
      original,
      target,
      command,
      [...initialTransactionEditor(original.openTransactions), ...added()],
      current,
    );
    if (intent?.command !== "occurrence.save")
      throw new Error("Expected combined Save");
    expect(intent.baseline.flow).toEqual(original.flows[0]);
    expect(intent.baseline.transactions).toEqual(original.openTransactions);
    expect(intent.baseline.accounts).toEqual([
      original.accounts[0],
      current.accounts[1],
      current.accounts[2],
    ]);
    expect(intent.baseline.categories).toEqual([
      original.categories[0],
      current.categories[1],
    ]);
  });
  it("retains inherited and overridden references for explicit inheritance and null destinations", () => {
    const original = snapshot();
    original.accounts.push(
      { ...original.accounts[0]!, id: id(5) },
      { ...original.accounts[0]!, id: id(6) },
    );
    original.categories.push({
      ...original.categories[0]!,
      id: id(7),
      type: "transfer",
    });
    original.changes = [
      {
        ...change(),
        accountId: id(5),
        transferToAccountId: id(6),
        categoryId: id(7),
      },
    ];
    const command = {
      ...fields(),
      expectedVersion: 1,
      patch: {
        accountId: { operation: "inherit" },
        transferToAccountId: { operation: "set", value: null },
        categoryId: { operation: "inherit" },
      },
    };
    const intent = occurrenceEditorIntent(
      requestId,
      original,
      target,
      command,
      added(),
    );
    if (intent?.command !== "occurrence.save")
      throw new Error("Expected combined Save");
    expect(intent.baseline.accounts).toEqual(original.accounts);
    expect(intent.baseline.categories).toEqual(original.categories);
    expect(
      occurrenceEditorIntent(
        requestId,
        original,
        target,
        {
          ...command,
          patch: {
            ...command.patch,
            transferToAccountId: { operation: "inherit" },
          },
        },
        added(),
      ),
    ).toMatchObject({ command: "occurrence.save" });
  });
});
