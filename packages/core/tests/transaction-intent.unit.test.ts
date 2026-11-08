import { describe, expect, it } from "vitest";
import {
  transactionMutationIntentSchema,
  transactionMutationIntent,
  transactionIntentCommand,
  matchesTransactionIntent,
} from "../src/transaction-intent.js";
import {
  transactionCommandSchema,
  transactionMutationResultSchema,
} from "../src/transactions.js";
import { payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";
import {
  create,
  update,
  remove,
  result,
  changePayment,
  deleted,
} from "./transaction-receipt-fixture.js";

const posting = { accountId: id(3), transferToAccountId: null };
const baseline = () => ({ transaction: payment(), posting: { ...posting } });
function accounts(ids: number[], input: unknown) {
  const saved = transactionMutationResultSchema.parse(input);
  const account = result().entities.find(
    (entry) => entry.kind === "account",
  )!.entity;
  return {
    ...saved,
    entities: [
      ...saved.entities.filter((entry) => entry.kind !== "account"),
      ...ids.map((number) => ({
        kind: "account" as const,
        entity: { ...account, id: id(number), balance: 700, version: 99 },
      })),
    ],
  };
}
describe("durable manual payment intent", () => {
  it.each([create, update, remove])(
    "extracts the strict public $command without original context",
    (command) => {
      const original = {
        ...baseline(),
        transaction:
          command.command === "transaction.create" ? null : payment(),
      };
      const intent = transactionMutationIntent(
        freeze(command),
        freeze(original),
      );
      expect(transactionIntentCommand(freeze(intent))).toEqual(
        transactionCommandSchema.parse(command),
      );
      expect(transactionCommandSchema.safeParse(intent).success).toBe(false);
      expect(
        transactionMutationIntentSchema.parse(
          JSON.parse(JSON.stringify(intent)),
        ),
      ).toEqual(intent);
    },
  );
  it("detaches original payment and posting context without mutating frozen input", () => {
    const original = freeze(baseline());
    const intent = transactionMutationIntent(update, original);
    if (intent.command !== "transaction.update")
      throw new Error("Synthetic update intent");
    intent.baseline.transaction.description = "Synthetic changed copy";
    intent.baseline.posting.accountId = id(9);
    expect(original.transaction.description).toBeNull();
    expect(original.posting.accountId).toBe(id(3));
  });
  it.each([
    { id: id(81) },
    { version: 2 },
    { budgetId: id(21) },
    { flowId: id(9) },
    { flowId: null },
    { scheduleId: id(9) },
    { position: 2 },
    { source: "receipt" },
    { source: "bank-reconciled" },
    { sourceIdentity: id(90) },
    { receiptId: id(90) },
    { historyId: id(90) },
    { balanceState: "deferred" },
    { balanceState: "inert" },
  ])("rejects mismatched or protected original payment %j", (patch) => {
    expect(() =>
      transactionMutationIntent(update, {
        ...baseline(),
        transaction: { ...payment(), ...patch },
      }),
    ).toThrow();
  });
  it("requires the correct original-row shape and distinct complete posting context", () => {
    for (const original of [
      null,
      {},
      { ...baseline(), transaction: null },
      { ...baseline(), posting: null },
      { ...baseline(), posting: { accountId: id(3) } },
      {
        ...baseline(),
        posting: { accountId: id(3), transferToAccountId: id(3) },
      },
      { ...baseline(), extra: true },
    ])
      expect(() => transactionMutationIntent(update, original)).toThrow();
    expect(() => transactionMutationIntent(create, baseline())).toThrow();
    expect(() =>
      transactionIntentCommand({ ...update, baseline: null }),
    ).toThrow();
  });
  it.each([create, update, remove])(
    "rejects unsafe parent increments for $command",
    (command) => {
      expect(() =>
        transactionMutationIntent(
          { ...command, expectedFlowVersion: Number.MAX_SAFE_INTEGER },
          {
            ...baseline(),
            transaction:
              command.command === "transaction.create" ? null : payment(),
          },
        ),
      ).toThrow();
    },
  );
  it.each([update, remove])(
    "rejects unsafe original payment increments for $command",
    (command) => {
      expect(() =>
        transactionMutationIntent(
          { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
          {
            ...baseline(),
            transaction: { ...payment(), version: Number.MAX_SAFE_INTEGER },
          },
        ),
      ).toThrow();
    },
  );
  it("rejects malformed intent and an uncorrelated receipt", () => {
    expect(matchesTransactionIntent(null, result())).toBe(false);
    expect(
      matchesTransactionIntent(
        transactionMutationIntent(create, { transaction: null, posting }),
        { ...result(), requestId: id(900) },
      ),
    ).toBe(false);
  });
  it("requires the exact override source for a positive create", () => {
    const intent = transactionMutationIntent(create, {
      transaction: null,
      posting: { accountId: id(9), transferToAccountId: null },
    });
    expect(matchesTransactionIntent(intent, result())).toBe(false);
    expect(matchesTransactionIntent(intent, accounts([9], result()))).toBe(
      true,
    );
    expect(matchesTransactionIntent(intent, accounts([9, 10], result()))).toBe(
      false,
    );
  });
  it("requires both effective transfer accounts independent of order and current balances", () => {
    const intent = transactionMutationIntent(create, {
      transaction: null,
      posting: { accountId: id(9), transferToAccountId: id(10) },
    });
    expect(matchesTransactionIntent(intent, accounts([9, 10], result()))).toBe(
      true,
    );
    expect(matchesTransactionIntent(intent, accounts([10, 9], result()))).toBe(
      true,
    );
    expect(matchesTransactionIntent(intent, accounts([9], result()))).toBe(
      false,
    );
    expect(matchesTransactionIntent(intent, accounts([9, 11], result()))).toBe(
      false,
    );
  });
  it("keeps a zero create free of account updates", () => {
    const intent = transactionMutationIntent(
      { ...create, input: { ...create.input, amount: 0 } },
      { transaction: null, posting },
    );
    const saved = changePayment({ amount: 0 });
    expect(matchesTransactionIntent(intent, accounts([], saved))).toBe(true);
    expect(matchesTransactionIntent(intent, saved)).toBe(false);
  });
  it.each([
    { date: "2026-02-01" },
    { description: "Synthetic edit" },
    { description: null },
    { description: "" },
    { amount: 25 },
    { amount: undefined, description: null },
  ])("retains original unedited fields without posting for %j", (patch) => {
    const intent = transactionMutationIntent({ ...update, patch }, baseline());
    const saved = accounts(
      [],
      changePayment({
        version: 2,
        ...Object.fromEntries(
          Object.entries(patch).filter(([, value]) => value !== undefined),
        ),
      }),
    );
    expect(matchesTransactionIntent(intent, saved)).toBe(true);
  });
  it.each([
    { createdAt: "2026-01-02T12:00:00.000Z" },
    { date: "2026-01-02" },
    { amount: 26 },
    { description: "Synthetic hidden edit" },
  ])("rejects unrequested original-value changes %j", (patch) => {
    const intent = transactionMutationIntent(
      {
        ...update,
        patch: { date: undefined, description: undefined, amount: 25 },
      },
      baseline(),
    );
    const saved = accounts([], changePayment({ version: 2, ...patch }));
    expect(matchesTransactionIntent(intent, saved)).toBe(false);
  });
  it("rejects an unrequested amount change on a date-only edit", () => {
    const intent = transactionMutationIntent(
      { ...update, patch: { date: "2026-02-01" } },
      baseline(),
    );
    expect(
      matchesTransactionIntent(
        intent,
        accounts(
          [],
          changePayment({ version: 2, date: "2026-02-01", amount: 26 }),
        ),
      ),
    ).toBe(false);
  });
  it.each([0, 40, Number.MAX_SAFE_INTEGER])(
    "requires the original accounts for changed amount %s",
    (amount) => {
      const intent = transactionMutationIntent(
        { ...update, patch: { amount } },
        baseline(),
      );
      const saved = changePayment({ version: 2, amount });
      expect(matchesTransactionIntent(intent, saved)).toBe(true);
      expect(matchesTransactionIntent(intent, accounts([], saved))).toBe(false);
      expect(matchesTransactionIntent(intent, accounts([9], saved))).toBe(
        false,
      );
    },
  );
  it("rejects account effects for an explicitly unchanged amount", () => {
    const intent = transactionMutationIntent(update, baseline());
    expect(
      matchesTransactionIntent(intent, changePayment({ version: 2 })),
    ).toBe(false);
    expect(
      matchesTransactionIntent(
        intent,
        accounts([], changePayment({ version: 2 })),
      ),
    ).toBe(true);
  });
  it("retains the original deletion context after serialization and payment removal", () => {
    const intent = transactionMutationIntent(remove, baseline());
    const recovered: unknown = JSON.parse(JSON.stringify(intent));
    expect(matchesTransactionIntent(recovered, deleted())).toBe(true);
    expect(matchesTransactionIntent(recovered, accounts([], deleted()))).toBe(
      false,
    );
    expect(matchesTransactionIntent(recovered, accounts([9], deleted()))).toBe(
      false,
    );
    expect(matchesTransactionIntent(recovered, deleted({ id: id(81) }))).toBe(
      false,
    );
  });
  it("preserves explicit clearing and zero amounts from a nonempty original", () => {
    const original = {
      ...baseline(),
      transaction: {
        ...payment(),
        amount: 0,
        description: "Synthetic original text",
      },
    };
    for (const description of [null, ""]) {
      const command = { ...update, patch: { amount: 0, description } };
      const intent = transactionMutationIntent(command, original);
      expect(
        matchesTransactionIntent(
          intent,
          accounts([], changePayment({ version: 2, amount: 0, description })),
        ),
      ).toBe(true);
      expect(
        matchesTransactionIntent(
          intent,
          accounts(
            [],
            changePayment({
              version: 2,
              amount: 0,
              description: original.transaction.description,
            }),
          ),
        ),
      ).toBe(false);
    }
    const positive = transactionMutationIntent(
      { ...update, patch: { amount: 25 } },
      original,
    );
    expect(
      matchesTransactionIntent(
        positive,
        changePayment({
          version: 2,
          description: original.transaction.description,
        }),
      ),
    ).toBe(true);
  });
  it("retains exact final safe original versions through serialization", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const command = {
      ...update,
      expectedFlowVersion: maximum - 1,
      expectedVersion: maximum - 1,
      patch: { amount: 0 },
    };
    const intent = transactionMutationIntent(command, {
      ...baseline(),
      transaction: { ...payment(), version: maximum - 1, amount: maximum },
    });
    const saved = transactionMutationResultSchema.parse(
      changePayment({ version: maximum, amount: 0 }),
    );
    saved.entities = saved.entities.map((entry) =>
      entry.kind === "flow"
        ? { ...entry, entity: { ...entry.entity, version: maximum } }
        : entry,
    );
    expect(
      matchesTransactionIntent(JSON.parse(JSON.stringify(intent)), saved),
    ).toBe(true);
  });
  it("deletes a zero original amount without account effects", () => {
    const intent = transactionMutationIntent(remove, {
      ...baseline(),
      transaction: { ...payment(), amount: 0 },
    });
    expect(matchesTransactionIntent(intent, accounts([], deleted()))).toBe(
      true,
    );
    expect(matchesTransactionIntent(intent, deleted())).toBe(false);
  });
});
