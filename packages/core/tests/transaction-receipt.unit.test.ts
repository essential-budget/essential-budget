import { describe, expect, it } from "vitest";
import { matchesTransactionReceipt } from "../src/transaction-receipt.js";
import {
  transactionMutationResultSchema,
  type TransactionMutationResult,
} from "../src/transactions.js";
import { snapshot, payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const target = {
  requestId: id(800),
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  expectedFlowVersion: 1,
};
const create = {
  ...target,
  command: "transaction.create",
  input: { date: "2026-01-01", amount: 25 },
};
const update = {
  ...target,
  command: "transaction.update",
  transactionId: id(80),
  expectedVersion: 1,
  patch: { amount: 25 },
};
const remove = {
  ...target,
  command: "transaction.delete",
  transactionId: id(80),
  expectedVersion: 1,
};
function result(): TransactionMutationResult {
  const initial = snapshot();
  return transactionMutationResultSchema.parse({
    requestId: target.requestId,
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...initial.flows[0]!, version: 2 } },
      {
        kind: "account",
        entity: { ...initial.accounts[0]!, balance: 975, version: 2 },
      },
      { kind: "transaction", entity: payment() },
    ],
    deleted: [],
  });
}
function changePayment(patch: Record<string, unknown>, source = result()) {
  return {
    ...source,
    entities: source.entities.map((entry) =>
      entry.kind === "transaction"
        ? { ...entry, entity: { ...entry.entity, ...patch } }
        : entry,
    ),
  };
}
function deleted(patch: Record<string, unknown> = {}) {
  const saved = result();
  return {
    ...saved,
    entities: saved.entities.filter((entry) => entry.kind !== "transaction"),
    deleted: [{ kind: "transaction", id: id(80), version: 2, ...patch }],
  };
}
function withoutAccounts(saved: TransactionMutationResult) {
  return {
    ...saved,
    entities: saved.entities.filter((entry) => entry.kind !== "account"),
  };
}
describe("manual transaction receipt correlation", () => {
  it("accepts detached frozen create context and normalized default description", () => {
    const command = freeze(create);
    const saved = freeze(result());
    expect(matchesTransactionReceipt(command, saved)).toBe(true);
    expect(command).toEqual(create);
    expect(saved).toEqual(result());
  });
  it("rejects malformed trust-boundary inputs", () => {
    expect(matchesTransactionReceipt(null, result())).toBe(false);
    expect(matchesTransactionReceipt(create, null)).toBe(false);
    expect(
      matchesTransactionReceipt({ ...create, actorId: id(1) }, result()),
    ).toBe(false);
  });
  it.each([
    { requestId: id(801) },
    { budgetId: id(21) },
    { flowId: id(9) },
    { scheduleId: id(9) },
    { position: 2 },
    { expectedFlowVersion: 2 },
    { expectedFlowVersion: Number.MAX_SAFE_INTEGER },
  ])("rejects another command context %j", (patch) => {
    expect(matchesTransactionReceipt({ ...create, ...patch }, result())).toBe(
      false,
    );
  });
  it.each(["resolvedPositions", "deletedPositions"] as const)(
    "refuses a closed %s target",
    (field) => {
      const saved = result();
      saved.entities = saved.entities.map((entry) =>
        entry.kind === "flow"
          ? {
              ...entry,
              entity: {
                ...entry.entity,
                schedules: entry.entity.schedules.map((schedule) => ({
                  ...schedule,
                  [field]: [1],
                })),
              },
            }
          : entry,
      );
      expect(matchesTransactionReceipt(create, saved)).toBe(false);
    },
  );
  it("does not confuse a second schedule on the same flow with the payment target", () => {
    const saved = result();
    saved.entities = saved.entities.map((entry) =>
      entry.kind === "flow"
        ? {
            ...entry,
            entity: {
              ...entry.entity,
              schedules: [
                ...entry.entity.schedules,
                { ...entry.entity.schedules[0]!, id: id(9) },
              ],
            },
          }
        : entry,
    );
    expect(
      matchesTransactionReceipt({ ...create, scheduleId: id(9) }, saved),
    ).toBe(false);
  });
  it.each([
    { source: "receipt" },
    { source: "bank-reconciled" },
    { sourceIdentity: id(90) },
    { receiptId: id(90) },
    { historyId: id(90) },
    { balanceState: "inert" },
    { balanceState: "deferred" },
  ])("rejects protected or unposted payment fields %j", (patch) => {
    expect(matchesTransactionReceipt(create, changePayment(patch))).toBe(false);
  });
  it.each([
    { version: 2 },
    { updatedAt: "2026-01-02T12:00:00.000Z" },
    { date: "2026-01-02" },
    { amount: 26 },
    { description: "Synthetic unexpected" },
  ])("rejects a changed create result %j", (patch) => {
    expect(matchesTransactionReceipt(create, changePayment(patch))).toBe(false);
  });
  it("requires a create upsert and positive posting but permits effective override accounts", () => {
    expect(matchesTransactionReceipt(create, deleted())).toBe(false);
    expect(matchesTransactionReceipt(create, withoutAccounts(result()))).toBe(
      false,
    );
    const saved = result();
    const account = saved.entities.find(
      (entry) => entry.kind === "account",
    )!.entity;
    saved.entities = [
      ...saved.entities.filter((entry) => entry.kind !== "account"),
      {
        kind: "account",
        entity: { ...account, id: id(9), balance: 700, version: 99 },
      },
      {
        kind: "account",
        entity: { ...account, id: id(10), balance: -700, version: 42 },
      },
    ];
    expect(matchesTransactionReceipt(create, saved)).toBe(true);
  });
  it("permits a zero create only without account updates", () => {
    const command = { ...create, input: { ...create.input, amount: 0 } };
    const saved = changePayment({ amount: 0 });
    expect(matchesTransactionReceipt(command, saved)).toBe(false);
    expect(
      matchesTransactionReceipt(command, {
        ...saved,
        entities: saved.entities.filter((entry) => entry.kind !== "account"),
      }),
    ).toBe(true);
  });
  it("correlates explicit description, date and amount updates including null, empty and zero", () => {
    for (const patch of [
      { date: "2026-02-01" },
      { description: null },
      { description: "" },
      { description: "Synthetic edited", amount: 0 },
      { amount: Number.MAX_SAFE_INTEGER },
      { date: "2026-02-01", amount: 30, description: "Synthetic combined" },
    ]) {
      const saved = changePayment(
        { version: 2, ...patch },
        withoutAccounts(result()),
      );
      expect(matchesTransactionReceipt({ ...update, patch }, saved)).toBe(true);
    }
    expect(
      matchesTransactionReceipt(update, changePayment({ version: 2 })),
    ).toBe(true);
  });
  it.each([
    { id: id(81) },
    { version: 1 },
    { date: "2026-01-02" },
    { amount: 26 },
    { description: "Synthetic changed" },
  ])("rejects mismatched updated payment %j", (patch) => {
    const command = {
      ...update,
      patch: { date: "2026-01-01", amount: 25, description: null },
    };
    expect(
      matchesTransactionReceipt(
        command,
        changePayment({ version: 2, ...patch }),
      ),
    ).toBe(false);
  });
  it("rejects postings on metadata-only updates and safe version overflow", () => {
    expect(
      matchesTransactionReceipt(
        { ...update, patch: { description: null } },
        changePayment({ version: 2 }),
      ),
    ).toBe(false);
    for (const command of [update, remove])
      expect(
        matchesTransactionReceipt(
          { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
          result(),
        ),
      ).toBe(false);
  });
  it("accepts the final safe committed versions without rounding", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const saved = result();
    saved.entities = saved.entities.map((entry) =>
      entry.kind === "flow"
        ? { ...entry, entity: { ...entry.entity, version: maximum } }
        : entry,
    );
    expect(
      matchesTransactionReceipt(
        { ...create, expectedFlowVersion: maximum - 1 },
        saved,
      ),
    ).toBe(true);
    expect(
      matchesTransactionReceipt(
        {
          ...update,
          expectedFlowVersion: maximum - 1,
          expectedVersion: maximum - 1,
        },
        changePayment({ version: maximum }, saved),
      ),
    ).toBe(true);
    expect(
      matchesTransactionReceipt(
        {
          ...remove,
          expectedFlowVersion: maximum - 1,
          expectedVersion: maximum - 1,
        },
        {
          ...saved,
          entities: saved.entities.filter(
            (entry) => entry.kind !== "transaction",
          ),
          deleted: [{ kind: "transaction", id: id(80), version: maximum }],
        },
      ),
    ).toBe(true);
  });
  it("requires the exact deletion tombstone, allowing zero or authoritative account effects", () => {
    expect(matchesTransactionReceipt(remove, deleted())).toBe(true);
    const zero = deleted();
    zero.entities = zero.entities.filter((entry) => entry.kind !== "account");
    expect(matchesTransactionReceipt(remove, zero)).toBe(true);
    expect(matchesTransactionReceipt(remove, result())).toBe(false);
    expect(matchesTransactionReceipt(remove, deleted({ id: id(81) }))).toBe(
      false,
    );
    expect(matchesTransactionReceipt(remove, deleted({ version: 3 }))).toBe(
      false,
    );
  });
});
