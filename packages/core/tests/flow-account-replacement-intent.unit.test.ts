import { describe, expect, it } from "vitest";
import {
  flowAccountReplacementIntent,
  flowAccountReplacementIntentSchema,
  flowAccountReplacementIntentCommand,
  matchesFlowAccountReplacementIntent,
  matchesFlowAccountReplacementOriginal,
} from "../src/flow-account-replacement-intent.js";
import {
  flowAccountReplacementCommandSchema,
  matchesFlowAccountReplacementReceipt,
} from "../src/flow-account-replacement.js";
import { accountReplacementFixture } from "./flow-account-intent-fixture.js";
import { metadata, payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const fixture = accountReplacementFixture;
const prepare = () => {
  const { command, initial } = fixture();
  return flowAccountReplacementIntent(command, initial);
};

describe("original bulk account replacement intent", () => {
  it("pins only complete affected parents, open contributions and required references without mutating inputs", () => {
    const { command, initial, result } = fixture();
    initial.changes.push({
      ...initial.changes[0]!,
      id: id(83),
      position: 2,
      accountId: id(3),
    });
    initial.accounts.push({ ...initial.accounts[0]!, id: id(12) });
    initial.categories.push({ ...initial.categories[0]!, id: id(13) });
    const before = structuredClone(initial);
    const intent = flowAccountReplacementIntent(
      freeze(command),
      freeze(initial),
    );
    expect(intent.baseline.flows.map((row) => row.id)).toEqual([
      id(1),
      id(6),
      id(9),
    ]);
    expect(intent.baseline.changes.map((row) => row.id)).toEqual([id(82)]);
    expect(intent.baseline.transactions.map((row) => row.id)).toEqual([
      id(80),
      id(81),
    ]);
    expect(intent.baseline.accounts.map((row) => row.id)).toEqual([
      id(3),
      id(5),
      id(11),
    ]);
    expect(intent.baseline.categories.map((row) => row.id)).toEqual([
      id(4),
      id(8),
    ]);
    expect(intent.baseline.flows[0]!.schedules[0]!.resolvedPositions).toEqual([
      2,
    ]);
    expect(intent.baseline).not.toHaveProperty("history");
    expect(intent.baseline.flows[0]).not.toBe(initial.flows[0]);
    expect(flowAccountReplacementIntentCommand(freeze(intent))).toEqual(
      command,
    );
    expect(flowAccountReplacementCommandSchema.safeParse(intent).success).toBe(
      false,
    );
    expect(matchesFlowAccountReplacementIntent(intent, result)).toBe(true);
    expect(
      matchesFlowAccountReplacementIntent(
        JSON.parse(JSON.stringify(intent)),
        result,
      ),
    ).toBe(true);
    expect(initial).toEqual(before);
  });
  it("accepts reordered complete reads and receipts, ignores unrelated references, and never substitutes a new original", () => {
    const { command, initial, result } = fixture();
    const intent = flowAccountReplacementIntent(command, initial);
    initial.permission = "owner";
    for (const rows of [
      initial.flows,
      initial.accounts,
      initial.categories,
      initial.openTransactions,
      initial.changes,
    ])
      rows.reverse();
    result.entities.reverse();
    expect(matchesFlowAccountReplacementOriginal(intent, initial)).toBe(true);
    expect(matchesFlowAccountReplacementIntent(intent, result)).toBe(true);
    initial.accounts.push({ ...initial.accounts[0]!, id: id(12) });
    expect(matchesFlowAccountReplacementOriginal(intent, initial)).toBe(true);
    initial.scopeRevision++;
    expect(matchesFlowAccountReplacementOriginal(intent, initial)).toBe(false);
    expect(intent.expectedScopeRevision).toBe(7);
  });
  it.each([false, true])(
    "accepts a durable empty batch with missing source=%s",
    (missing) => {
      const { command, initial } = fixture();
      initial.flows = [];
      initial.changes = [];
      initial.openTransactions = [];
      initial.history = [];
      if (missing) command.oldAccountId = id(44);
      const intent = flowAccountReplacementIntent(command, initial);
      expect(intent.baseline.flows).toEqual([]);
      expect(intent.baseline.categories).toEqual([]);
      expect(
        matchesFlowAccountReplacementIntent(intent, {
          requestId: id(99),
          scopeRevision: 8,
          updatedCount: 0,
          entities: [],
          deleted: [],
        }),
      ).toBe(true);
      expect(matchesFlowAccountReplacementOriginal(intent, initial)).toBe(true);
    },
  );
  it("rejects malformed commands, snapshots, denied permission, wrong budget and unavailable destination", () => {
    const { command, initial } = fixture();
    expect(() => flowAccountReplacementIntent(null, initial)).toThrow();
    expect(() => flowAccountReplacementIntent(command, null)).toThrow();
    expect(() =>
      flowAccountReplacementIntent(command, { ...initial, permission: "view" }),
    ).toThrow("denied");
    expect(() =>
      flowAccountReplacementIntent({ ...command, budgetId: id(21) }, initial),
    ).toThrow("invalid_input");
    expect(() =>
      flowAccountReplacementIntent(
        { ...command, newAccountId: id(44) },
        initial,
      ),
    ).toThrow();
    expect(matchesFlowAccountReplacementIntent(null, fixture().result)).toBe(
      false,
    );
    expect(matchesFlowAccountReplacementIntent(prepare(), null)).toBe(false);
    expect(matchesFlowAccountReplacementOriginal(null, initial)).toBe(false);
    expect(matchesFlowAccountReplacementOriginal(prepare(), null)).toBe(false);
  });
  it.each(["flow", "account", "override", "payment", "new-flow", "permission"])(
    "requires a fresh review after changed %s",
    (kind) => {
      const { command, initial } = fixture();
      const intent = flowAccountReplacementIntent(command, initial);
      if (kind === "flow") initial.flows[0]!.name = "Synthetic changed";
      if (kind === "account") initial.accounts[0]!.balance++;
      if (kind === "override") initial.changes[0]!.name = "Synthetic changed";
      if (kind === "payment") initial.openTransactions[0]!.amount++;
      if (kind === "new-flow")
        initial.flows.push({ ...initial.flows[2]!, id: id(12) });
      if (kind === "permission") initial.permission = "view";
      expect(matchesFlowAccountReplacementOriginal(intent, initial)).toBe(
        false,
      );
    },
  );
  it.each([
    "scope",
    "missing-source",
    "missing-destination",
    "duplicate-flow",
    "duplicate-account",
    "foreign-category",
    "duplicate-position",
    "duplicate-schedule",
    "wrong-parent",
    "missing-schedule",
    "resolved",
    "deleted",
    "outside-timing",
    "undefined",
    "unaffected-flow",
    "flow-version",
    "account-version",
    "missing-category",
    "missing-other",
    "base-collision",
    "open-collision",
  ])("rejects invalid original %s context", (kind) => {
    const intent = prepare(),
      b = intent.baseline;
    if (kind === "scope") b.scopeRevision++;
    if (kind === "missing-source")
      b.accounts = b.accounts.filter((row) => row.id !== id(3));
    if (kind === "missing-destination")
      b.accounts = b.accounts.filter((row) => row.id !== id(5));
    if (kind === "duplicate-flow") b.flows.push(b.flows[0]!);
    if (kind === "duplicate-account") b.accounts.push(b.accounts[0]!);
    if (kind === "foreign-category") b.categories[0]!.budgetId = id(21);
    if (kind === "duplicate-position")
      b.changes.push({ ...b.changes[0]!, id: id(83) });
    if (kind === "duplicate-schedule")
      b.flows[2]!.schedules = [{ ...b.flows[0]!.schedules[0]!, flowId: id(9) }];
    if (kind === "wrong-parent") b.transactions[0]!.flowId = id(9);
    if (kind === "missing-schedule") b.changes[0]!.scheduleId = id(45);
    if (kind === "resolved") b.changes[0]!.position = 2;
    if (kind === "deleted") b.flows[0]!.schedules[0]!.deletedPositions = [1];
    if (kind === "outside-timing")
      b.changes[0]!.position = Number.MAX_SAFE_INTEGER;
    if (kind === "undefined") b.changes[0]!.name = undefined;
    if (kind === "unaffected-flow") b.flows[2]!.accountId = id(11);
    if (kind === "flow-version") b.flows[0]!.version = Number.MAX_SAFE_INTEGER;
    if (kind === "account-version")
      b.accounts[0]!.version = Number.MAX_SAFE_INTEGER;
    if (kind === "missing-category")
      b.categories = b.categories.filter((row) => row.id !== id(4));
    if (kind === "missing-other")
      b.accounts = b.accounts.filter((row) => row.id !== id(11));
    if (kind === "base-collision") b.flows[1]!.accountId = id(5);
    if (kind === "open-collision")
      b.changes.push({
        ...b.changes[0]!,
        id: id(83),
        flowId: id(6),
        scheduleId: id(7),
        accountId: id(5),
      });
    expect(flowAccountReplacementIntentSchema.safeParse(intent).success).toBe(
      false,
    );
  });
  it.each([
    "bank",
    "receipt",
    "source-link",
    "receipt-link",
    "inert",
    "deferred",
  ])(
    "refuses a moved %s payment but permits its unchanged explicit context",
    (kind) => {
      const { command, initial } = fixture();
      const row = initial.openTransactions[0]!;
      if (kind === "bank") row.source = "bank-reconciled";
      if (kind === "receipt") row.source = "receipt";
      if (kind === "source-link") row.sourceIdentity = id(70);
      if (kind === "receipt-link") row.receiptId = id(70);
      if (kind === "inert") row.balanceState = "inert";
      if (kind === "deferred") row.balanceState = "deferred";
      expect(() => flowAccountReplacementIntent(command, initial)).toThrow();
      initial.changes[0]!.accountId = id(3);
      expect(
        flowAccountReplacementIntent(command, initial).baseline.transactions[0],
      ).toEqual(row);
    },
  );
  it("preserves explicit cleared transfers and category overrides with unchanged protected payments", () => {
    const { command, initial } = fixture();
    initial.changes.push({
      ...metadata,
      id: id(83),
      flowId: id(6),
      scheduleId: id(7),
      position: 1,
      categoryId: id(4),
      transferToAccountId: null,
    });
    initial.openTransactions[1]!.source = "bank-reconciled";
    const intent = flowAccountReplacementIntent(command, initial);
    expect(intent.baseline.changes[1]!.transferToAccountId).toBeNull();
    expect(intent.baseline.flows[1]!.transferToAccountId).toBe(id(3));
  });
  it("cancels opposing contributions across occurrences and permits exhausted unchanged accounts and payment versions", () => {
    const { command, initial, result } = fixture();
    initial.openTransactions[1]!.amount = 25;
    for (const row of initial.accounts) row.version = Number.MAX_SAFE_INTEGER;
    for (const row of initial.openTransactions)
      row.version = Number.MAX_SAFE_INTEGER;
    result.entities = result.entities.filter((row) => row.kind !== "account");
    const intent = flowAccountReplacementIntent(command, initial);
    expect(matchesFlowAccountReplacementIntent(intent, result)).toBe(true);
    expect(matchesFlowAccountReplacementIntent(intent, fixture().result)).toBe(
      false,
    );
  });
  it("uses exact net membership for income and outgoing transfers without trusting account balances or versions", () => {
    for (const type of ["income", "transfer"] as const) {
      const { command, initial, result } = fixture();
      initial.categories[0]!.type = type;
      if (type === "transfer") {
        for (const flow of initial.flows.filter(
          (row) => row.accountId === id(3),
        ))
          flow.transferToAccountId = id(11);
        for (const row of result.entities)
          if (row.kind === "flow" && row.entity.accountId === id(5))
            row.entity.transferToAccountId = id(11);
      }
      for (const row of result.entities)
        if (row.kind === "account") {
          row.entity.balance = 123;
          row.entity.version = 77;
        }
      expect(
        matchesFlowAccountReplacementIntent(
          flowAccountReplacementIntent(command, initial),
          result,
        ),
      ).toBe(true);
    }
  });
  it("checks moved per-occurrence totals but allows larger exact intermediate batch deltas", () => {
    const { command, initial, result } = fixture();
    initial.openTransactions = [
      payment(80, { amount: Number.MAX_SAFE_INTEGER }),
      payment(81, { amount: 1 }),
    ];
    expect(() => flowAccountReplacementIntent(command, initial)).toThrow();
    initial.changes[0]!.accountId = id(3);
    expect(
      flowAccountReplacementIntent(command, initial).baseline.transactions,
    ).toHaveLength(2);
    delete initial.changes[0]!.accountId;
    initial.openTransactions[1]!.position = 3;
    initial.openTransactions[1]!.amount = Number.MAX_SAFE_INTEGER;
    expect(
      matchesFlowAccountReplacementIntent(
        flowAccountReplacementIntent(command, initial),
        result,
      ),
    ).toBe(true);
  });
  it.each([
    "request",
    "revision",
    "missing-flow",
    "extra-flow",
    "wrong-flow",
    "version",
    "name",
    "schedule",
    "created",
    "old-transfer",
    "missing-accounts",
    "wrong-accounts",
  ])("rejects a mismatched %s receipt against the pinned originals", (kind) => {
    const { result } = fixture();
    const row = result.entities[0]!;
    if (row.kind !== "flow") throw new Error("Synthetic parent required");
    if (kind === "request") result.requestId = id(98);
    if (kind === "revision") result.scopeRevision++;
    if (kind === "missing-flow") {
      result.entities.shift();
      result.updatedCount--;
    }
    if (kind === "extra-flow") {
      result.entities.push({
        kind: "flow",
        entity: { ...row.entity, id: id(15), schedules: [] },
      });
      result.updatedCount++;
    }
    if (kind === "wrong-flow") {
      row.entity.id = id(15);
      row.entity.schedules = [];
    }
    if (kind === "version") row.entity.version++;
    if (kind === "name") row.entity.name = "Synthetic unexpected";
    if (kind === "schedule") row.entity.schedules[0]!.amount++;
    if (kind === "created") row.entity.createdAt = "2025-01-01T00:00:00.000Z";
    if (kind === "old-transfer") row.entity.transferToAccountId = id(3);
    if (kind === "missing-accounts")
      result.entities = result.entities.filter(
        (entry) => entry.kind !== "account",
      );
    if (kind === "wrong-accounts") result.entities[4]!.entity.id = id(11);
    expect(matchesFlowAccountReplacementIntent(prepare(), result)).toBe(false);
    if (
      [
        "wrong-flow",
        "name",
        "schedule",
        "version",
        "created",
        "missing-accounts",
      ].includes(kind)
    )
      expect(
        matchesFlowAccountReplacementReceipt(fixture().command, result),
      ).toBe(true);
  });
  it("refuses an invalid original open category even when the base is valid", () => {
    const intent = prepare();
    intent.baseline.changes[0]!.categoryId = id(44);
    expect(flowAccountReplacementIntentSchema.safeParse(intent).success).toBe(
      false,
    );
  });
  it("preserves explicit source and transfer overrides so even protected contributions can remain unchanged", () => {
    const { command, initial, result } = fixture();
    initial.changes[0]!.accountId = id(3);
    initial.changes.push({
      ...metadata,
      id: id(83),
      flowId: id(6),
      scheduleId: id(7),
      position: 1,
      transferToAccountId: id(3),
    });
    for (const row of initial.openTransactions) row.source = "bank-reconciled";
    for (const row of initial.accounts) row.version = Number.MAX_SAFE_INTEGER;
    result.entities = result.entities.filter((row) => row.kind !== "account");
    expect(
      matchesFlowAccountReplacementIntent(
        flowAccountReplacementIntent(command, initial),
        result,
      ),
    ).toBe(true);
  });
  it("rejects a new open override collision even without payment rows", () => {
    const { command, initial } = fixture();
    initial.openTransactions = [];
    initial.changes.push({
      ...metadata,
      id: id(83),
      flowId: id(6),
      scheduleId: id(7),
      position: 1,
      accountId: id(5),
    });
    expect(() => flowAccountReplacementIntent(command, initial)).toThrow();
  });
});
