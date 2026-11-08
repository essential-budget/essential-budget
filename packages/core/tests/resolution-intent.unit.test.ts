import { describe, expect, it } from "vitest";
import {
  resolutionMutationIntent,
  resolutionMutationIntentSchema,
  resolutionIntentCommand,
  matchesResolutionIntent,
} from "../src/resolution-intent.js";
import {
  resolutionCommandSchema,
  resolutionMutationResultSchema,
  type ResolutionCommand,
} from "../src/resolutions.js";
import { payment, snapshot } from "./budget-occurrences-fixture.js";
import { resolutionFixture } from "./resolution-receipt-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture(
  action: ResolutionCommand["command"] = "occurrence.resolve",
  withPayments = true,
) {
  const data = resolutionFixture(action);
  const transactions = withPayments
    ? [payment(70), payment(71, { amount: 0, description: "Synthetic note" })]
    : [];
  const baseline = {
    history: action === "occurrence.unresolve" ? data.archived : null,
    transactions: transactions.map((row) => ({
      ...row,
      historyId: action === "occurrence.unresolve" ? data.archived.id : null,
    })),
  };
  data.archived.transactionIds = transactions.map((row) => row.id);
  if (withPayments) {
    data.result.entities = data.result.entities.filter(
      (row) => row.kind !== "account",
    );
    data.result.entities.push(
      ...transactions.map((row) => ({
        kind: "transaction" as const,
        entity: {
          ...row,
          version: row.version + 1,
          updatedAt: "2026-01-02T12:00:00.000Z",
          historyId:
            action === "occurrence.unresolve" ? null : data.archived.id,
        },
      })),
    );
  }
  return { ...data, baseline };
}
function rejects(data: ReturnType<typeof fixture>) {
  const intent = resolutionMutationIntent(data.command, data.baseline);
  expect(resolutionMutationResultSchema.safeParse(data.result).success).toBe(
    true,
  );
  expect(matchesResolutionIntent(intent, data.result)).toBe(false);
}

describe("durable resolution intent", () => {
  it.each([
    "occurrence.resolve",
    "occurrence.skip",
    "occurrence.unresolve",
  ] as const)("detaches and round-trips exact %s context", (action) => {
    const data = freeze(fixture(action));
    const before = JSON.stringify(data);
    const intent = resolutionMutationIntent(data.command, data.baseline);
    expect(intent.baseline).toEqual(data.baseline);
    expect(intent.baseline).not.toBe(data.baseline);
    expect(intent.baseline.transactions[0]).not.toBe(
      data.baseline.transactions[0],
    );
    expect(resolutionIntentCommand(intent)).toEqual(data.command);
    expect(resolutionIntentCommand(intent)).not.toHaveProperty("baseline");
    expect(resolutionCommandSchema.safeParse(intent).success).toBe(false);
    const recovered: unknown = JSON.parse(JSON.stringify(intent));
    expect(matchesResolutionIntent(recovered, data.result)).toBe(true);
    expect(
      matchesResolutionIntent(recovered, {
        ...data.result,
        entities: [...data.result.entities].reverse(),
      }),
    ).toBe(true);
    expect(JSON.stringify(data)).toBe(before);
  });

  it("refuses malformed commands, extra context and absent history", () => {
    const data = fixture();
    for (const command of [{}, { ...data.command, extra: true }])
      expect(() => resolutionMutationIntent(command, data.baseline)).toThrow();
    for (const baseline of [
      null,
      { ...data.baseline, extra: true },
      { ...data.baseline, transactions: undefined },
      { ...data.baseline, history: data.archived },
    ])
      expect(() => resolutionMutationIntent(data.command, baseline)).toThrow();
    const undo = fixture("occurrence.unresolve");
    expect(() =>
      resolutionMutationIntent(undo.command, {
        ...undo.baseline,
        history: null,
      }),
    ).toThrow();
    expect(matchesResolutionIntent(null, data.result)).toBe(false);
    expect(() => resolutionIntentCommand({})).toThrow();
    expect(
      resolutionMutationIntentSchema.safeParse({
        ...resolutionMutationIntent(data.command, data.baseline),
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("refuses exhausted versions and accepts the last safe increment", () => {
    const data = fixture("occurrence.unresolve");
    if (data.command.command !== "occurrence.unresolve")
      throw new Error("fixture");
    expect(() =>
      resolutionMutationIntent(
        { ...data.command, expectedFlowVersion: Number.MAX_SAFE_INTEGER },
        data.baseline,
      ),
    ).toThrow();
    data.command.expectedVersion = Number.MAX_SAFE_INTEGER;
    data.archived.version = Number.MAX_SAFE_INTEGER;
    expect(() =>
      resolutionMutationIntent(data.command, data.baseline),
    ).toThrow();
    data.command.expectedVersion--;
    data.archived.version--;
    data.result.deleted[0]!.version = Number.MAX_SAFE_INTEGER;
    data.command.expectedFlowVersion = Number.MAX_SAFE_INTEGER - 1;
    data.flow.version = Number.MAX_SAFE_INTEGER;
    data.baseline.transactions[0]!.version = Number.MAX_SAFE_INTEGER;
    expect(() =>
      resolutionMutationIntent(data.command, data.baseline),
    ).toThrow();
    data.baseline.transactions[0]!.version--;
    data.result.entities.find(
      (row) => row.kind === "transaction",
    )!.entity.version = Number.MAX_SAFE_INTEGER;
    expect(
      matchesResolutionIntent(
        resolutionMutationIntent(data.command, data.baseline),
        data.result,
      ),
    ).toBe(true);
  });

  it.each([
    { id: id(99) },
    { version: 2 },
    { budgetId: id(99) },
    { flowId: null },
    {
      scheduleId: id(99),
      scheduleSnapshot: { ...fixture().archived.scheduleSnapshot, id: id(99) },
    },
    { position: 2 },
  ])("requires original history target/version: %j", (patch) => {
    const data = fixture("occurrence.unresolve", false);
    expect(() =>
      resolutionMutationIntent(data.command, {
        ...data.baseline,
        history: { ...data.archived, ...patch },
      }),
    ).toThrow();
  });

  it.each([
    { budgetId: id(99) },
    { flowId: null },
    { scheduleId: id(99) },
    { position: 2 },
    { historyId: id(99) },
    { source: "receipt" },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { balanceState: "inert" },
  ])("refuses foreign or protected original payment context: %j", (patch) => {
    const data = fixture();
    expect(() =>
      resolutionMutationIntent(data.command, {
        ...data.baseline,
        transactions: [{ ...data.baseline.transactions[0], ...patch }],
      }),
    ).toThrow();
  });

  it("requires unique payments and exact original archived membership", () => {
    const data = fixture("occurrence.unresolve");
    for (const transactions of [
      [],
      [data.baseline.transactions[0], data.baseline.transactions[0]],
      [
        data.baseline.transactions[0],
        { ...data.baseline.transactions[1], id: id(99) },
      ],
    ])
      expect(() =>
        resolutionMutationIntent(data.command, {
          ...data.baseline,
          transactions,
        }),
      ).toThrow();
    expect(
      matchesResolutionIntent(
        resolutionMutationIntent(data.command, {
          ...data.baseline,
          transactions: [...data.baseline.transactions].reverse(),
        }),
        data.result,
      ),
    ).toBe(true);
  });

  it("retains original undo context after a later read omits history and payments", () => {
    const data = fixture("occurrence.unresolve");
    const persisted = JSON.stringify(
      resolutionMutationIntent(data.command, data.baseline),
    );
    const latest = snapshot();
    latest.flows[0]!.version = 3;
    expect(latest.history).toEqual([]);
    expect(latest.openTransactions).toEqual([]);
    expect(matchesResolutionIntent(JSON.parse(persisted), data.result)).toBe(
      true,
    );
    expect(
      matchesResolutionIntent(JSON.parse(persisted), {
        ...data.result,
        requestId: id(99),
      }),
    ).toBe(false);
    expect(matchesResolutionIntent(JSON.parse(persisted), {})).toBe(false);
  });

  it("refuses missing, substituted and newly invented payment rows", () => {
    const data = fixture("occurrence.unresolve");
    const before = structuredClone(data.result.entities);
    data.result.entities = before.filter((row) => row.kind !== "transaction");
    rejects(data);
    data.result.entities = before;
    data.result.entities.find((row) => row.kind === "transaction")!.entity.id =
      id(99);
    rejects(data);
    const empty = fixture("occurrence.unresolve", false);
    empty.result.entities = empty.result.entities.filter(
      (row) => row.kind !== "account",
    );
    empty.result.entities.push({ kind: "transaction", entity: payment(70) });
    rejects(empty);
  });

  it.each([
    { version: 3 },
    { amount: 26 },
    { description: "Changed" },
    { date: "2026-01-02" },
    { source: "bank-reconciled" as const },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { balanceState: "deferred" as const },
    { createdAt: "2026-01-02T12:00:00.000Z" },
  ])("refuses changed payment values or wrong next version: %j", (patch) => {
    const data = fixture();
    const row = data.result.entities.find(
      (entry) => entry.kind === "transaction",
    )!;
    Object.assign(row.entity, patch);
    rejects(data);
  });

  it("requires original undo account membership without constraining current balances", () => {
    const data = fixture("occurrence.unresolve", false);
    const intent = resolutionMutationIntent(data.command, data.baseline);
    data.account.balance = 987654;
    data.account.version = 57;
    expect(matchesResolutionIntent(intent, data.result)).toBe(true);
    data.account.id = id(99);
    rejects(data);
    data.account.id = data.archived.accountId!;
    data.result.entities = data.result.entities.filter(
      (row) => row.kind !== "account",
    );
    rejects(data);
    data.archived.accountId = null;
    rejects(data);
  });

  it("requires both transfer accounts and refuses detached destinations", () => {
    const data = fixture("occurrence.unresolve", false);
    data.archived.categorySnapshot.type = "transfer";
    data.archived.transferToAccountId = id(5);
    data.archived.transferSnapshot = {
      ...data.archived.accountSnapshot,
      id: id(5),
    };
    rejects(data);
    data.result.entities.push({
      kind: "account",
      entity: { ...data.account, id: id(5) },
    });
    expect(
      matchesResolutionIntent(
        resolutionMutationIntent(data.command, data.baseline),
        data.result,
      ),
    ).toBe(true);
    data.archived.transferToAccountId = null;
    rejects(data);
  });

  it.each(["no reversal", "skipped", "zero", "payments"])(
    "keeps undo free of account postings with %s",
    (mode) => {
      const data = fixture("occurrence.unresolve", mode === "payments");
      if (data.command.command !== "occurrence.unresolve")
        throw new Error("fixture");
      if (mode === "no reversal") data.command.reverseBalance = false;
      if (mode === "skipped") data.archived.status = "deleted";
      if (mode === "zero") data.archived.amount = 0;
      data.result.entities = data.result.entities.filter(
        (row) => row.kind !== "account",
      );
      const intent = resolutionMutationIntent(data.command, data.baseline);
      expect(matchesResolutionIntent(intent, data.result)).toBe(true);
      data.result.entities.push({ kind: "account", entity: data.account });
      rejects(data);
    },
  );
});
