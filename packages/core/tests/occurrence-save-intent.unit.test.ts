import { describe, expect, it } from "vitest";
import {
  occurrenceSaveIntent,
  occurrenceSaveIntentSchema,
  occurrenceSaveIntentCommand,
  matchesOccurrenceSaveIntent,
} from "../src/occurrence-save-intent.js";
import {
  occurrenceSaveCommandSchema,
  type OccurrenceSaveResult,
} from "../src/occurrence-save.js";
import { occurrenceChangeEntitySchema } from "../src/occurrence-changes.js";
import type { OccurrenceChangeEntity } from "../src/occurrence-changes.js";
import { metadata, payment } from "./budget-occurrences-fixture.js";
import {
  command,
  create,
  update,
  remove,
  result,
  changeEntity,
} from "./occurrence-save-receipt-fixture.js";
import { saveBaseline, saveIntent } from "./occurrence-save-intent-fixture.js";
import { freeze, id } from "./fixtures.js";

const change = () =>
  occurrenceChangeEntitySchema.parse({
    ...metadata,
    id: id(70),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    description: null,
    name: "Original customization",
  });
const postingAccounts = (saved: OccurrenceSaveResult, ids: number[]) => {
  const account = result().entities.find(
    (row) => row.kind === "account",
  )!.entity;
  return {
    ...saved,
    entities: [
      ...saved.entities.filter((row) => row.kind !== "account"),
      ...ids.map((number) => ({
        kind: "account" as const,
        entity: {
          ...account,
          id: id(number),
          balance: number * 100,
          version: 99,
        },
      })),
    ],
  };
};
const references = () => {
  const baseline = saveBaseline();
  for (const number of [5, 6, 7])
    baseline.accounts.push({ ...baseline.accounts[0]!, id: id(number) });
  baseline.categories.push(
    { ...baseline.categories[0]!, id: id(8), type: "income" },
    { ...baseline.categories[0]!, id: id(9), type: "transfer" },
  );
  return baseline;
};
const parse = (baseline: unknown, requested: unknown = command) =>
  occurrenceSaveIntentSchema.safeParse({
    ...occurrenceSaveCommandSchema.parse(requested),
    baseline,
  }).success;
const withoutChange = (saved = result()) => ({
  ...saved,
  entities: saved.entities.filter((row) => row.kind !== "occurrence-change"),
});
const customized = (entity: OccurrenceChangeEntity) => ({
  ...withoutChange(),
  entities: [
    ...withoutChange().entities,
    { kind: "occurrence-change" as const, entity },
  ],
});

describe("durable original combined Save intent", () => {
  it("detaches frozen original context and sends only the exact public command", () => {
    const baseline = freeze(saveBaseline()),
      requested = freeze(command);
    const intent = occurrenceSaveIntent(requested, baseline);
    expect(intent.baseline).toEqual(baseline);
    expect(intent.baseline).not.toBe(baseline);
    expect(occurrenceSaveIntentCommand(intent)).toEqual(command);
    expect(matchesOccurrenceSaveIntent(freeze(intent), freeze(result()))).toBe(
      true,
    );
    expect(baseline).toEqual(saveBaseline());
    expect(requested).toEqual(command);
  });
  it("refuses malformed durable context and mismatched public replies", () => {
    expect(matchesOccurrenceSaveIntent(null, result())).toBe(false);
    expect(matchesOccurrenceSaveIntent(saveIntent(), null)).toBe(false);
    expect(() =>
      occurrenceSaveIntentCommand({ ...saveIntent(), extra: true }),
    ).toThrow();
    expect(() =>
      occurrenceSaveIntent(command, { ...saveBaseline(), extra: true }),
    ).toThrow();
  });
  it.each([{ id: id(99) }, { budgetId: id(99) }, { version: 2 }])(
    "binds the original parent %j",
    (patch) => {
      const baseline = saveBaseline();
      baseline.flow = { ...baseline.flow, ...patch };
      expect(parse(baseline)).toBe(false);
    },
  );
  it("refuses a nonincrementable parent and absent or closed original schedule", () => {
    const baseline = saveBaseline();
    baseline.flow.version = Number.MAX_SAFE_INTEGER;
    expect(
      parse(baseline, {
        ...command,
        expectedFlowVersion: Number.MAX_SAFE_INTEGER,
      }),
    ).toBe(false);
    for (const field of ["resolvedPositions", "deletedPositions"] as const) {
      const original = saveBaseline();
      original.flow.schedules[0]![field] = [1];
      expect(parse(original)).toBe(false);
    }
    expect(parse(saveBaseline(), { ...command, scheduleId: id(99) })).toBe(
      false,
    );
  });
  it("binds exact original customization identity context and version", () => {
    const baseline = saveBaseline();
    baseline.change = change();
    const requested = {
      ...command,
      change: {
        operation: "update",
        expectedVersion: 1,
        patch: { name: { operation: "set", value: "Synthetic event" } },
      },
    };
    expect(parse(baseline, requested)).toBe(true);
    expect(parse(baseline)).toBe(false);
    for (const patch of [
      { budgetId: id(99) },
      { flowId: id(99) },
      { scheduleId: id(99) },
      { position: 2 },
      { name: undefined },
    ])
      expect(
        parse(
          { ...baseline, change: { ...baseline.change, ...patch } },
          requested,
        ),
      ).toBe(false);
    expect(
      parse(
        {
          ...baseline,
          change: { ...baseline.change, version: Number.MAX_SAFE_INTEGER },
        },
        {
          ...requested,
          change: {
            ...requested.change,
            expectedVersion: Number.MAX_SAFE_INTEGER,
          },
        },
      ),
    ).toBe(false);
    expect(
      parse(saveBaseline(), {
        ...command,
        change: { operation: "reset", expectedVersion: 1 },
      }),
    ).toBe(false);
  });
  it.each(["transactions", "accounts", "categories"] as const)(
    "refuses repeated or foreign original %s",
    (family) => {
      const baseline = saveBaseline();
      expect(
        parse({
          ...baseline,
          [family]: [...baseline[family], baseline[family][0]],
        }),
      ).toBe(false);
      expect(
        parse({
          ...baseline,
          [family]: baseline[family].map((row) => ({
            ...row,
            budgetId: id(99),
          })),
        }),
      ).toBe(false);
    },
  );
  it.each([
    { flowId: id(99) },
    { scheduleId: id(99) },
    { position: 2 },
    { historyId: id(99) },
  ])("refuses detached original payments %j", (patch) => {
    const baseline = saveBaseline();
    expect(
      parse({
        ...baseline,
        transactions: baseline.transactions.map((row) => ({
          ...row,
          ...patch,
        })),
      }),
    ).toBe(false);
  });
  it("requires every explicitly changed payment and its original version", () => {
    const baseline = saveBaseline();
    baseline.transactions.shift();
    expect(parse(baseline)).toBe(false);
    expect(
      parse(saveBaseline(), {
        ...command,
        transactions: [create, { ...update, expectedVersion: 2 }, remove],
      }),
    ).toBe(false);
  });
  it.each([
    { source: "receipt" },
    { source: "bank-reconciled" },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { balanceState: "inert" },
    { balanceState: "deferred" },
    { version: Number.MAX_SAFE_INTEGER },
  ])("refuses direct protected or exhausted original edits %j", (patch) => {
    const baseline = saveBaseline();
    const requested = {
      ...command,
      transactions: [
        create,
        { ...update, expectedVersion: "version" in patch ? patch.version : 1 },
        remove,
      ],
    };
    expect(
      parse(
        {
          ...baseline,
          transactions: baseline.transactions.map((row) =>
            row.id === update.transactionId ? { ...row, ...patch } : row,
          ),
        },
        requested,
      ),
    ).toBe(false);
  });
  it("requires original and resulting account/category references", () => {
    for (const family of ["accounts", "categories"] as const)
      expect(parse({ ...saveBaseline(), [family]: [] })).toBe(false);
    for (const field of ["accountId", "categoryId"] as const)
      expect(
        parse(saveBaseline(), {
          ...command,
          change: {
            operation: "update",
            expectedVersion: null,
            patch: { [field]: { operation: "set", value: id(99) } },
          },
        }),
      ).toBe(false);
  });
  it.each([null, id(3), id(99)])(
    "refuses an invalid transfer destination %j",
    (destination) => {
      expect(
        parse(references(), {
          ...command,
          change: {
            operation: "update",
            expectedVersion: null,
            patch: {
              categoryId: { operation: "set", value: id(9) },
              transferToAccountId: { operation: "set", value: destination },
            },
          },
        }),
      ).toBe(false);
    },
  );
  it("refuses a transfer destination for a nontransfer category", () => {
    expect(
      parse(references(), {
        ...command,
        change: {
          operation: "update",
          expectedVersion: null,
          patch: { transferToAccountId: { operation: "set", value: id(5) } },
        },
      }),
    ).toBe(false);
  });
  it.each([
    { source: "receipt" },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { balanceState: "inert" },
    { balanceState: "deferred" },
  ])(
    "retains protected inspection rows but forbids moving their context %j",
    (patch) => {
      const baseline = references();
      const protectedBaseline = {
        ...baseline,
        transactions: [...baseline.transactions, { ...payment(90), ...patch }],
      };
      expect(parse(protectedBaseline)).toBe(true);
      expect(
        matchesOccurrenceSaveIntent(
          occurrenceSaveIntent(command, protectedBaseline),
          result(),
        ),
      ).toBe(true);
      expect(
        parse(protectedBaseline, {
          ...command,
          change: {
            operation: "update",
            expectedVersion: null,
            patch: { accountId: { operation: "set", value: id(5) } },
          },
        }),
      ).toBe(false);
    },
  );
  it("allows a context move for untouched manual rows at their last version", () => {
    const baseline = references();
    baseline.transactions.push(
      payment(90, { version: Number.MAX_SAFE_INTEGER }),
    );
    const requested = {
      ...command,
      change: {
        operation: "update",
        expectedVersion: null,
        patch: { accountId: { operation: "set", value: id(5) } },
      },
    };
    expect(parse(baseline, requested)).toBe(true);
  });
  it("refuses unsafe final active totals while allowing a repair from an oversized original aggregate", () => {
    const baseline = saveBaseline();
    baseline.transactions[0]!.amount = Number.MAX_SAFE_INTEGER;
    baseline.transactions[1]!.amount = Number.MAX_SAFE_INTEGER;
    const requested = {
      ...command,
      transactions: [
        { ...create, input: { ...create.input, amount: 0 } },
        { ...update, patch: { amount: Number.MAX_SAFE_INTEGER } },
        remove,
      ],
    };
    expect(parse(baseline, requested)).toBe(true);
    expect(
      parse(baseline, {
        ...requested,
        transactions: [
          create,
          { ...update, patch: { amount: Number.MAX_SAFE_INTEGER } },
          remove,
        ],
      }),
    ).toBe(false);
    expect(parse(baseline, { ...command, transactions: [] })).toBe(true);
  });
});

describe("original combined Save receipt values and net posting membership", () => {
  it("refuses changes to unmodified parent fields", () => {
    expect(
      matchesOccurrenceSaveIntent(
        saveIntent(),
        changeEntity("flow", id(1), { name: "Unexpected parent" }),
      ),
    ).toBe(false);
  });
  it("refuses generated identities that reuse an untouched original payment", () => {
    const baseline = saveBaseline();
    baseline.transactions.push(payment(80));
    expect(
      matchesOccurrenceSaveIntent(
        occurrenceSaveIntent(command, baseline),
        result(),
      ),
    ).toBe(false);
  });
  it.each([
    { createdAt: "2025-12-01T12:00:00.000Z" },
    { date: "2026-01-03" },
    { description: "" },
  ])("preserves original unedited payment values %j", (patch) => {
    expect(
      matchesOccurrenceSaveIntent(
        saveIntent(),
        changeEntity("transaction", id(81), patch),
      ),
    ).toBe(false);
  });
  it.each([null, "", "  Original whitespace  "])(
    "preserves untouched description %j exactly",
    (description) => {
      const baseline = saveBaseline();
      baseline.transactions[0]!.description = description;
      const saved = changeEntity("transaction", id(81), { description });
      expect(
        matchesOccurrenceSaveIntent(
          occurrenceSaveIntent(command, baseline),
          saved,
        ),
      ).toBe(true);
    },
  );
  it("accepts explicit clearing and metadata-only updates without account rows", () => {
    const requested = {
      ...command,
      change: null,
      transactions: [{ ...update, patch: { description: null } }],
    };
    const saved = result();
    saved.created = [];
    saved.deleted = [];
    saved.entities = saved.entities.filter(
      (row) =>
        row.kind === "flow" ||
        (row.kind === "transaction" && row.entity.id === id(81)),
    );
    for (const row of saved.entities)
      if (row.kind === "transaction") {
        row.entity.amount = 50;
        row.entity.description = null;
      }
    expect(
      matchesOccurrenceSaveIntent(
        occurrenceSaveIntent(requested, saveBaseline()),
        saved,
      ),
    ).toBe(true);
    expect(
      matchesOccurrenceSaveIntent(
        occurrenceSaveIntent(requested, saveBaseline()),
        changeEntity("transaction", id(81), { amount: 51 }, saved),
      ),
    ).toBe(false);
  });
  it("requires no account rows for a final net-zero mixed save", () => {
    const baseline = saveBaseline();
    baseline.transactions[0]!.amount = 55;
    const intent = occurrenceSaveIntent(command, baseline);
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(result(), [])),
    ).toBe(true);
    expect(matchesOccurrenceSaveIntent(intent, result())).toBe(false);
  });
  it("matches exact account identities without predicting current balances or versions", () => {
    expect(
      matchesOccurrenceSaveIntent(saveIntent(), postingAccounts(result(), [3])),
    ).toBe(true);
    expect(
      matchesOccurrenceSaveIntent(saveIntent(), postingAccounts(result(), [5])),
    ).toBe(false);
    expect(
      matchesOccurrenceSaveIntent(saveIntent(), postingAccounts(result(), [])),
    ).toBe(false);
    expect(
      matchesOccurrenceSaveIntent(
        saveIntent(),
        postingAccounts(result(), [3, 5]),
      ),
    ).toBe(false);
  });
  it("requires original customization fields and creation timestamp", () => {
    const baseline = saveBaseline();
    baseline.change = change();
    const requested = {
      ...command,
      change: {
        operation: "update",
        expectedVersion: 1,
        patch: { name: { operation: "set", value: "Synthetic event" } },
      },
    };
    const saved = result();
    for (const row of saved.entities)
      if (row.kind === "occurrence-change") {
        row.entity.version = 2;
        row.entity.description = null;
      }
    const intent = occurrenceSaveIntent(requested, baseline);
    expect(matchesOccurrenceSaveIntent(intent, saved)).toBe(true);
    expect(
      matchesOccurrenceSaveIntent(
        intent,
        changeEntity(
          "occurrence-change",
          id(70),
          { description: "Unexpected" },
          saved,
        ),
      ),
    ).toBe(false);
    expect(
      matchesOccurrenceSaveIntent(
        intent,
        changeEntity(
          "occurrence-change",
          id(70),
          { createdAt: "2025-12-01T12:00:00.000Z" },
          saved,
        ),
      ),
    ).toBe(false);
    expect(
      matchesOccurrenceSaveIntent(
        saveIntent(),
        changeEntity("occurrence-change", id(70), {
          updatedAt: "2026-01-02T12:00:00.000Z",
        }),
      ),
    ).toBe(false);
  });
  it("resets exact original customization identity and inherited posting defaults", () => {
    const baseline = references();
    baseline.change = { ...change(), accountId: id(5), categoryId: id(8) };
    const requested = {
      ...command,
      change: { operation: "reset", expectedVersion: 1 },
      transactions: [],
    };
    const saved = result();
    saved.created = [];
    saved.entities = saved.entities.filter((row) => row.kind === "flow");
    saved.deleted = [{ kind: "occurrence-change", id: id(70), version: 2 }];
    const actual = postingAccounts(saved, [3, 5]);
    const intent = occurrenceSaveIntent(requested, baseline);
    expect(matchesOccurrenceSaveIntent(intent, actual)).toBe(true);
    expect(
      matchesOccurrenceSaveIntent(intent, {
        ...actual,
        deleted: [{ kind: "occurrence-change", id: id(71), version: 2 }],
      }),
    ).toBe(false);
  });
  it("allows a payment-only save without a change transition", () => {
    const intent = occurrenceSaveIntent(
      { ...command, change: null },
      saveBaseline(),
    );
    expect(matchesOccurrenceSaveIntent(intent, withoutChange())).toBe(true);
  });
  it("uses income direction for the original and resulting posting", () => {
    const baseline = references();
    baseline.change = { ...change(), categoryId: id(8) };
    const intent = occurrenceSaveIntent({ ...command, change: null }, baseline);
    expect(
      matchesOccurrenceSaveIntent(
        intent,
        postingAccounts(withoutChange(), [3]),
      ),
    ).toBe(true);
  });
  it("allows switching an expense to income in one Save", () => {
    const intent = occurrenceSaveIntent(
      {
        ...command,
        change: {
          operation: "update",
          expectedVersion: null,
          patch: {
            categoryId: { operation: "set", value: id(8) },
          },
        },
      },
      references(),
    );
    const entity = occurrenceChangeEntitySchema.parse({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      categoryId: id(8),
    });
    expect(
      matchesOccurrenceSaveIntent(
        intent,
        postingAccounts(customized(entity), [3]),
      ),
    ).toBe(true);
  });
  it("matches all four accounts for a transfer moved to another pair", () => {
    const baseline = references();
    baseline.change = {
      ...change(),
      categoryId: id(9),
      transferToAccountId: id(5),
    };
    const intent = occurrenceSaveIntent(
      {
        ...command,
        change: {
          operation: "update",
          expectedVersion: 1,
          patch: {
            accountId: { operation: "set", value: id(6) },
            transferToAccountId: { operation: "set", value: id(7) },
          },
        },
      },
      baseline,
    );
    const saved = customized({
      ...baseline.change,
      accountId: id(6),
      transferToAccountId: id(7),
      version: 2,
    });
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [3, 5, 6, 7])),
    ).toBe(true);
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [3, 6, 7])),
    ).toBe(false);
  });
  it("omits an unchanged transfer source whose final effects cancel", () => {
    const baseline = references();
    baseline.transactions[0]!.amount = 55;
    baseline.change = {
      ...change(),
      categoryId: id(9),
      transferToAccountId: id(5),
    };
    const intent = occurrenceSaveIntent(
      {
        ...command,
        change: {
          operation: "update",
          expectedVersion: 1,
          patch: {
            transferToAccountId: { operation: "set", value: id(6) },
          },
        },
      },
      baseline,
    );
    const saved = customized({
      ...baseline.change,
      transferToAccountId: id(6),
      version: 2,
    });
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [5, 6])),
    ).toBe(true);
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [3, 5, 6])),
    ).toBe(false);
  });
  it("inherits source and category while preserving an explicitly cleared destination", () => {
    const baseline = references();
    baseline.change = {
      ...change(),
      accountId: id(6),
      categoryId: id(9),
      transferToAccountId: id(5),
    };
    const intent = occurrenceSaveIntent(
      {
        ...command,
        change: {
          operation: "update",
          expectedVersion: 1,
          patch: {
            accountId: { operation: "inherit" },
            categoryId: { operation: "inherit" },
            transferToAccountId: { operation: "set", value: null },
          },
        },
      },
      baseline,
    );
    const saved = customized({
      ...change(),
      transferToAccountId: null,
      version: 2,
    });
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [3, 5, 6])),
    ).toBe(true);
  });
  it("inherits both ends of a transfer from the original parent", () => {
    const baseline = references();
    baseline.flow.categoryId = id(9);
    baseline.flow.transferToAccountId = id(5);
    baseline.change = {
      ...change(),
      accountId: id(6),
      transferToAccountId: id(7),
    };
    const intent = occurrenceSaveIntent(
      {
        ...command,
        change: {
          operation: "update",
          expectedVersion: 1,
          patch: {
            accountId: { operation: "inherit" },
            transferToAccountId: { operation: "inherit" },
          },
        },
      },
      baseline,
    );
    const saved = customized({ ...change(), version: 2 });
    saved.entities = saved.entities.map((row) =>
      row.kind === "flow"
        ? { ...row, entity: { ...baseline.flow, version: 2 } }
        : row,
    );
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [3, 5, 6, 7])),
    ).toBe(true);
  });
  it.each([0, 25])(
    "creates a first payment of %i with exactly its nonzero posting",
    (amount) => {
      const baseline = saveBaseline();
      baseline.transactions = [];
      const intent = occurrenceSaveIntent(
        {
          ...command,
          change: null,
          transactions: [{ ...create, input: { ...create.input, amount } }],
        },
        baseline,
      );
      const saved = result();
      saved.deleted = [];
      saved.entities = saved.entities.filter(
        (row) =>
          row.kind === "flow" ||
          (row.kind === "transaction" && row.entity.id === id(80)),
      );
      for (const row of saved.entities)
        if (row.kind === "transaction") row.entity.amount = amount;
      expect(
        matchesOccurrenceSaveIntent(
          intent,
          postingAccounts(saved, amount === 0 ? [] : [3]),
        ),
      ).toBe(true);
    },
  );
  it("accepts the last safe parent version", () => {
    const baseline = saveBaseline();
    baseline.flow.version = Number.MAX_SAFE_INTEGER - 1;
    const intent = occurrenceSaveIntent(
      { ...command, expectedFlowVersion: baseline.flow.version },
      baseline,
    );
    expect(
      matchesOccurrenceSaveIntent(
        intent,
        changeEntity("flow", id(1), { version: Number.MAX_SAFE_INTEGER }),
      ),
    ).toBe(true);
  });
  it("matches a repaired oversized original aggregate without unsafe intermediate arithmetic", () => {
    const baseline = saveBaseline();
    baseline.transactions[0]!.amount = Number.MAX_SAFE_INTEGER;
    baseline.transactions[1]!.amount = Number.MAX_SAFE_INTEGER;
    const intent = occurrenceSaveIntent(
      {
        ...command,
        transactions: [
          { ...create, input: { ...create.input, amount: 0 } },
          { ...update, patch: { amount: Number.MAX_SAFE_INTEGER } },
          remove,
        ],
      },
      baseline,
    );
    const saved = result();
    for (const row of saved.entities)
      if (row.kind === "transaction")
        row.entity.amount =
          row.entity.id === id(80) ? 0 : Number.MAX_SAFE_INTEGER;
    expect(
      matchesOccurrenceSaveIntent(intent, postingAccounts(saved, [3])),
    ).toBe(true);
  });
  it("counts deferred amounts toward the final bound while excluding inert amounts", () => {
    const baseline = saveBaseline();
    baseline.transactions.push(
      payment(90, {
        amount: Number.MAX_SAFE_INTEGER,
        balanceState: "deferred",
      }),
    );
    expect(parse(baseline)).toBe(false);
    baseline.transactions[2]!.balanceState = "inert";
    expect(
      matchesOccurrenceSaveIntent(
        occurrenceSaveIntent(command, baseline),
        result(),
      ),
    ).toBe(true);
  });
  it("allows a field-only Save to leave legacy oversized totals unchanged", () => {
    const baseline = saveBaseline();
    baseline.transactions[0]!.amount = Number.MAX_SAFE_INTEGER;
    baseline.transactions[1]!.amount = Number.MAX_SAFE_INTEGER;
    const intent = occurrenceSaveIntent(
      { ...command, transactions: [] },
      baseline,
    );
    const saved = result();
    saved.created = [];
    saved.deleted = [];
    saved.entities = saved.entities.filter(
      (row) => row.kind === "flow" || row.kind === "occurrence-change",
    );
    expect(matchesOccurrenceSaveIntent(intent, saved)).toBe(true);
  });
});
