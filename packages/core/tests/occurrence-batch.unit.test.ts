import { describe, expect, it } from "vitest";
import {
  occurrenceBatchCommandSchema,
  occurrenceBatchResultSchema,
  matchesOccurrenceBatchReceipt,
  type OccurrenceBatchResult,
} from "../src/occurrence-batch.js";
import { occurrenceBatchFixture as fixture } from "./occurrence-batch-fixture.js";
import { freeze, id } from "./fixtures.js";

function changed(
  receipt: OccurrenceBatchResult,
  index: number,
  patch: Record<string, unknown>,
) {
  return {
    ...receipt,
    entities: receipt.entities.map((row, n) =>
      n === index ? { ...row, entity: { ...row.entity, ...patch } } : row,
    ),
  };
}
describe("explicit grouped planning overrides", () => {
  it("accepts distinct dates, zero amounts, null paid dates and inheritance without mutating originals", () => {
    const { command, receipt } = fixture();
    expect(occurrenceBatchCommandSchema.parse(freeze(command))).toEqual(
      command,
    );
    expect(occurrenceBatchResultSchema.parse(freeze(receipt))).toEqual(receipt);
    expect(
      matchesOccurrenceBatchReceipt(freeze(command), freeze(receipt)),
    ).toBe(true);
    expect(
      matchesOccurrenceBatchReceipt(command, {
        ...receipt,
        entities: [...receipt.entities].reverse(),
      }),
    ).toBe(true);
  });
  it.each([
    {},
    { amount: undefined },
    { accountId: { operation: "set", value: id(3) } },
    { status: { operation: "set", value: "resolved" } },
    { amount: { operation: "set", value: -1 } },
    { amount: { operation: "set", value: 1.5 } },
    { amount: { operation: "set", value: Number.MAX_SAFE_INTEGER + 1 } },
    { sortOrder: { operation: "set", value: "1e3" } },
    { payOnDate: { operation: "set", value: "2026-02-30" } },
    { paidDate: { operation: "set", value: "2026-02-11T12:00:00Z" } },
    { amount: { operation: "inherit", value: 10 } },
  ])("rejects empty, unsafe or unrelated patches %#", (patch) => {
    const { command } = fixture();
    expect(
      occurrenceBatchCommandSchema.safeParse({
        ...command,
        changes: [{ ...command.changes[0], patch }],
      }).success,
    ).toBe(false);
  });
  it("accepts the exact safe money boundary", () => {
    const { command } = fixture();
    expect(
      occurrenceBatchCommandSchema.safeParse({
        ...command,
        changes: [
          {
            ...command.changes[0],
            patch: {
              amount: { operation: "set", value: Number.MAX_SAFE_INTEGER },
            },
          },
        ],
      }).success,
    ).toBe(true);
  });
  it.each(["empty", "duplicate", "versions", "identity", "unknown"])(
    "rejects malformed group %s",
    (kind) => {
      const { command } = fixture();
      const changes =
        kind === "empty"
          ? []
          : kind === "duplicate"
            ? [command.changes[0], command.changes[0]]
            : command.changes.map((row, n) =>
                n === 1
                  ? {
                      ...row,
                      ...(kind === "versions"
                        ? { expectedFlowVersion: 2 }
                        : kind === "identity"
                          ? { scheduleId: command.changes[0]!.scheduleId }
                          : { actorId: id(1) }),
                    }
                  : row,
              );
      expect(
        occurrenceBatchCommandSchema.safeParse({ ...command, changes }).success,
      ).toBe(false);
    },
  );
  it.each([null, {}, [], { command: "occurrence.batchUpdate" }])(
    "rejects malformed requests and replies %#",
    (value) => {
      const { command, receipt } = fixture();
      expect(matchesOccurrenceBatchReceipt(value, receipt)).toBe(false);
      expect(matchesOccurrenceBatchReceipt(command, value)).toBe(false);
    },
  );
  it.each([
    "empty",
    "parentsOnly",
    "changesOnly",
    "duplicateParent",
    "duplicateChange",
    "duplicatePosition",
    "budget",
    "flow",
    "schedule",
    "orphanParent",
    "deleted",
  ])("rejects inconsistent result membership %s", (kind) => {
    const { receipt } = fixture();
    let value: unknown = receipt;
    if (kind === "empty") value = { ...receipt, entities: [] };
    if (kind === "parentsOnly")
      value = { ...receipt, entities: receipt.entities.slice(0, 2) };
    if (kind === "changesOnly")
      value = { ...receipt, entities: receipt.entities.slice(2) };
    if (kind === "duplicateParent" || kind === "duplicateChange")
      value = {
        ...receipt,
        entities: [
          ...receipt.entities,
          receipt.entities[kind === "duplicateParent" ? 0 : 2],
        ],
      };
    if (kind === "duplicatePosition")
      value = changed(receipt, 3, { scheduleId: id(2) });
    if (kind === "budget") value = changed(receipt, 2, { budgetId: id(21) });
    if (kind === "flow") value = changed(receipt, 2, { flowId: id(9) });
    if (kind === "schedule") value = changed(receipt, 2, { scheduleId: id(9) });
    if (kind === "orphanParent") {
      const flow = fixture().initial.flows[0]!;
      value = {
        ...receipt,
        entities: [
          ...receipt.entities,
          { kind: "flow", entity: { ...flow, id: id(9), schedules: [] } },
        ],
      };
    }
    if (kind === "deleted")
      value = {
        ...receipt,
        deleted: [{ kind: "occurrence-change", id: id(70), version: 2 }],
      };
    expect(occurrenceBatchResultSchema.safeParse(value).success).toBe(false);
  });
});
describe("grouped receipt correlation", () => {
  it("accepts a sparse patch without treating omitted fields as inheritance", () => {
    const { command, receipt } = fixture();
    const changes = command.changes.map((row, index) =>
      index === 0
        ? {
            ...row,
            patch: { amount: { operation: "set" as const, value: 11000 } },
          }
        : row,
    );
    expect(
      matchesOccurrenceBatchReceipt({ ...command, changes }, receipt),
    ).toBe(true);
  });
  it.each([
    { requestId: id(801) },
    { budgetId: id(21) },
    { expectedScopeRevision: 8 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER },
  ])("rejects another request or scope %#", (patch) => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceBatchReceipt({ ...command, ...patch }, receipt),
    ).toBe(false);
  });
  it("requires exact parent and target cardinality", () => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceBatchReceipt(
        { ...command, changes: command.changes.slice(0, 2) },
        receipt,
      ),
    ).toBe(false);
    expect(
      matchesOccurrenceBatchReceipt(
        { ...command, changes: [command.changes[0], command.changes[2]] },
        receipt,
      ),
    ).toBe(false);
  });
  it.each([
    { flowId: id(9) },
    { expectedFlowVersion: 2 },
    { expectedFlowVersion: Number.MAX_SAFE_INTEGER },
  ])(
    "rejects missing or differently versioned original parents %#",
    (patch) => {
      const { command, receipt } = fixture();
      expect(
        matchesOccurrenceBatchReceipt(
          {
            ...command,
            changes: command.changes.map((row) =>
              row.flowId === id(1) ? { ...row, ...patch } : row,
            ),
          },
          receipt,
        ),
      ).toBe(false);
    },
  );
  it.each([
    { scheduleId: id(9) },
    { position: 2 },
    { expectedVersion: 2 },
    { expectedVersion: Number.MAX_SAFE_INTEGER },
  ])("requires the exact original occurrence %#", (patch) => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceBatchReceipt(
        {
          ...command,
          changes: command.changes.map((row, n) =>
            n === 0 ? { ...row, ...patch } : row,
          ),
        },
        receipt,
      ),
    ).toBe(false);
  });
  it.each(["resolvedPositions", "deletedPositions"] as const)(
    "refuses a schedule closed in %s",
    (field) => {
      const { command, receipt } = fixture();
      const flow = fixture().initial.flows[0]!;
      expect(
        matchesOccurrenceBatchReceipt(
          command,
          changed(receipt, 0, {
            schedules: flow.schedules.map((row) => ({ ...row, [field]: [1] })),
          }),
        ),
      ).toBe(false);
    },
  );
  it.each([
    { amount: 12000 },
    { sortOrder: "11" },
    { payOnDate: "2026-02-09" },
    { paidDate: null },
    { version: 3 },
  ])("requires exact committed field values and versions %#", (patch) => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceBatchReceipt(command, changed(receipt, 2, patch)),
    ).toBe(false);
  });
  it.each([
    [3, { amount: 0 }],
    [4, { sortOrder: "1" }],
    [4, { payOnDate: "2026-02-10" }],
    [4, { paidDate: null }],
  ] as const)("requires inherited fields to be absent %#", (index, patch) => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceBatchReceipt(command, changed(receipt, index, patch)),
    ).toBe(false);
  });
});
