import { describe, expect, it } from "vitest";
import { matchesOccurrenceMoveReceipt } from "../src/occurrence-move-receipt.js";
import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
  type OccurrenceMoveResult,
} from "../src/occurrence-move.js";
import { snapshot, metadata } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture() {
  const first = snapshot().flows[0]!;
  first.schedules.push({ ...first.schedules[0]!, id: id(7) });
  const second = {
    ...first,
    id: id(5),
    schedules: [{ ...first.schedules[0]!, id: id(6), flowId: id(5) }],
  };
  const move = {
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    expectedFlowVersion: 1,
    expectedVersion: 1,
    payOnDate: "2026-02-10",
    sortOrder: "1",
  };
  const command = occurrenceMoveCommandSchema.parse({
    command: "occurrence.move",
    requestId: id(800),
    budgetId: id(20),
    expectedScopeRevision: 7,
    moves: [
      move,
      { ...move, scheduleId: id(7), expectedVersion: null, sortOrder: "2" },
      {
        ...move,
        flowId: id(5),
        scheduleId: id(6),
        expectedVersion: null,
        sortOrder: "3",
      },
    ],
  });
  const receipt = occurrenceMoveResultSchema.parse({
    requestId: command.requestId,
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...first, version: 2 } },
      { kind: "flow", entity: { ...second, version: 2 } },
      ...command.moves.map((row, n) => ({
        kind: "occurrence-change",
        entity: {
          ...metadata,
          id: id(70 + n),
          flowId: row.flowId,
          scheduleId: row.scheduleId,
          position: row.position,
          payOnDate: row.payOnDate,
          sortOrder: row.sortOrder,
          version: n === 0 ? 2 : 1,
        },
      })),
    ],
    deleted: [],
  });
  return { command, receipt };
}
function changed(
  receipt: OccurrenceMoveResult,
  kind: "flow" | "occurrence-change",
  patch: Record<string, unknown>,
) {
  const first = receipt.entities.find((row) => row.kind === kind)!.entity.id;
  return {
    ...receipt,
    entities: receipt.entities.map((row) =>
      row.kind === kind && row.entity.id === first
        ? { ...row, entity: { ...row.entity, ...patch } }
        : row,
    ),
  };
}

describe("atomic Planner move receipt correlation", () => {
  it("matches the complete batch independent of entity order without mutating either input", () => {
    const { command, receipt } = fixture();
    expect(matchesOccurrenceMoveReceipt(freeze(command), freeze(receipt))).toBe(
      true,
    );
    expect(
      matchesOccurrenceMoveReceipt(command, {
        ...receipt,
        entities: [...receipt.entities].reverse(),
      }),
    ).toBe(true);
  });
  it.each([null, {}, [], { command: "occurrence.move" }])(
    "rejects malformed input %#",
    (value) => {
      const { command, receipt } = fixture();
      expect(matchesOccurrenceMoveReceipt(value, receipt)).toBe(false);
      expect(matchesOccurrenceMoveReceipt(command, value)).toBe(false);
    },
  );
  it.each([
    { requestId: id(801) },
    { budgetId: id(21) },
    { expectedScopeRevision: 8 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER },
  ])("rejects another request, budget or original scope %#", (patch) => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceMoveReceipt({ ...command, ...patch }, receipt),
    ).toBe(false);
  });
  it.each([
    { flowId: id(8) },
    { scheduleId: id(8) },
    { position: 3 },
    { expectedFlowVersion: 2 },
    { expectedFlowVersion: Number.MAX_SAFE_INTEGER },
    { expectedVersion: 2 },
    { expectedVersion: Number.MAX_SAFE_INTEGER },
    { payOnDate: "2026-02-11" },
    { sortOrder: "1.5" },
  ])("rejects changed original target or requested values %#", (patch) => {
    const { command, receipt } = fixture();
    // Pin every repeated parent/date consistently so correlation, not malformed shape, rejects it.
    const moves = command.moves.map((row, n) =>
      n === 0
        ? { ...row, ...patch }
        : patch.expectedFlowVersion !== undefined && row.flowId === id(1)
          ? { ...row, expectedFlowVersion: patch.expectedFlowVersion }
          : patch.payOnDate !== undefined
            ? { ...row, payOnDate: patch.payOnDate }
            : row,
    );
    expect(matchesOccurrenceMoveReceipt({ ...command, moves }, receipt)).toBe(
      false,
    );
  });
  it("rejects a missing requested parent when the count is otherwise equal", () => {
    const { command, receipt } = fixture();
    const moves = command.moves.map((row) =>
      row.flowId === id(1) ? { ...row, flowId: id(8) } : row,
    );
    expect(matchesOccurrenceMoveReceipt({ ...command, moves }, receipt)).toBe(
      false,
    );
  });
  it.each(["resolvedPositions", "deletedPositions"] as const)(
    "refuses a returned schedule closed in %s",
    (field) => {
      const { command, receipt } = fixture();
      const flow = receipt.entities.find((row) => row.kind === "flow")!.entity;
      const changedFlow = {
        ...flow,
        schedules: flow.schedules.map((row) => ({ ...row, [field]: [1] })),
      };
      expect(
        matchesOccurrenceMoveReceipt(
          command,
          changed(receipt, "flow", changedFlow),
        ),
      ).toBe(false);
    },
  );
  it.each([
    { version: 3 },
    { payOnDate: "2026-02-11" },
    { sortOrder: "4" },
    { position: 4 },
  ])("refuses incorrect committed customization %#", (patch) => {
    const { command, receipt } = fixture();
    const modified = changed(receipt, "occurrence-change", patch);
    if (patch.payOnDate !== undefined)
      modified.entities = modified.entities.map((row) =>
        row.kind === "occurrence-change"
          ? { ...row, entity: { ...row.entity, payOnDate: patch.payOnDate } }
          : row,
      );
    expect(matchesOccurrenceMoveReceipt(command, modified)).toBe(false);
  });
  it("requires exact next parent versions", () => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceMoveReceipt(
        command,
        changed(receipt, "flow", { version: 3 }),
      ),
    ).toBe(false);
  });
  it("rejects an extra valid occurrence and an incomplete batch", () => {
    const { command, receipt } = fixture();
    const change = receipt.entities.find(
      (row) => row.kind === "occurrence-change",
    )!;
    const extra = {
      ...change,
      entity: { ...change.entity, id: id(79), position: 4 },
    };
    expect(
      matchesOccurrenceMoveReceipt(command, {
        ...receipt,
        entities: [...receipt.entities, extra],
      }),
    ).toBe(false);
    expect(
      matchesOccurrenceMoveReceipt(command, {
        ...receipt,
        entities: receipt.entities.filter((row) => row.entity.id !== id(71)),
      }),
    ).toBe(false);
  });
  it("rejects a complete subset of parents and their changes", () => {
    const { command, receipt } = fixture();
    expect(
      matchesOccurrenceMoveReceipt(command, {
        ...receipt,
        entities: receipt.entities.filter((row) =>
          row.kind === "flow"
            ? row.entity.id !== id(5)
            : row.entity.flowId !== id(5),
        ),
      }),
    ).toBe(false);
  });
  it("requires a new customization version of one", () => {
    const { command, receipt } = fixture();
    const value = {
      ...receipt,
      entities: receipt.entities.map((row) =>
        row.entity.id === id(71)
          ? { ...row, entity: { ...row.entity, version: 2 } }
          : row,
      ),
    };
    expect(matchesOccurrenceMoveReceipt(command, value)).toBe(false);
  });
});
