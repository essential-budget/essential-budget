import { describe, expect, it } from "vitest";
import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
} from "../src/occurrence-move.js";
import { snapshot, metadata } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const move = {
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: null,
  payOnDate: "2026-02-03",
  sortOrder: "1.25",
};
const command = {
  command: "occurrence.move",
  requestId: id(800),
  budgetId: id(20),
  expectedScopeRevision: 7,
  moves: [move, { ...move, position: 2, sortOrder: "2" }],
};
function result() {
  const flow = snapshot().flows[0]!;
  return {
    requestId: id(800),
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...flow, version: 2 } },
      {
        kind: "occurrence-change",
        entity: {
          ...metadata,
          id: id(70),
          flowId: flow.id,
          scheduleId: id(2),
          position: 1,
          payOnDate: move.payOnDate,
          sortOrder: "1.25",
          description: "Keep this note",
          paidDate: null,
        },
      },
      {
        kind: "occurrence-change",
        entity: {
          ...metadata,
          id: id(71),
          flowId: flow.id,
          scheduleId: id(2),
          position: 2,
          payOnDate: move.payOnDate,
          sortOrder: "2",
        },
      },
    ],
    deleted: [],
  };
}
const changed = (patch: Record<string, unknown>) => {
  const value = result();
  return {
    ...value,
    entities: value.entities.map((row, i) =>
      i === 1 ? { ...row, entity: { ...row.entity, ...patch } } : row,
    ),
  };
};

describe("atomic Planner move command", () => {
  it("pins one complete revision and repeated original parent versions without mutating input", () => {
    const input = freeze(command);
    const parsed = occurrenceMoveCommandSchema.parse(input);
    expect(parsed).toEqual(command);
    expect(parsed.moves).not.toBe(input.moves);
    expect(
      occurrenceMoveCommandSchema.parse({
        ...command,
        expectedScopeRevision: 0,
        moves: [{ ...move, expectedVersion: 3 }],
      }).moves[0]!.expectedVersion,
    ).toBe(3);
  });
  it("accepts distinct schedules of one flow and multiple flows", () => {
    expect(
      occurrenceMoveCommandSchema.safeParse({
        ...command,
        moves: [
          move,
          { ...move, scheduleId: id(9) },
          {
            ...move,
            flowId: id(5),
            scheduleId: id(6),
            expectedFlowVersion: 12,
          },
        ],
      }).success,
    ).toBe(true);
  });
  it.each([
    { ...command, moves: [] },
    { ...command, moves: [move, move] },
    {
      ...command,
      moves: [move, { ...move, position: 2, expectedFlowVersion: 2 }],
    },
    { ...command, moves: [move, { ...move, flowId: id(5) }] },
    {
      ...command,
      moves: [move, { ...move, position: 2, payOnDate: "2026-02-04" }],
    },
    { ...command, actorId: id(1) },
    { ...command, expectedScopeRevision: -1 },
    { ...command, expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...command, moves: [{ ...move, amount: 100 }] },
    { ...command, moves: [{ ...move, payOnDate: "2026-02-30" }] },
    { ...command, moves: [{ ...move, sortOrder: "1e3" }] },
    { ...command, moves: [{ ...move, sortOrder: `0.${"0".repeat(60)}1` }] },
    { ...command, moves: [{ ...move, expectedVersion: 0 }] },
    { ...command, moves: [{ ...move, position: 1.5 }] },
  ])("rejects malformed, conflicting or unrelated write input %#", (value) => {
    expect(occurrenceMoveCommandSchema.safeParse(value).success).toBe(false);
  });
});

describe("committed Planner move result", () => {
  it("retains actual customization values with one changed parent per flow", () => {
    const input = freeze(result());
    expect(occurrenceMoveResultSchema.parse(input)).toEqual(input);
  });
  it("accepts exact membership across multiple changed parents", () => {
    const value = result();
    const base = snapshot().flows[0]!;
    const other = {
      ...base,
      id: id(5),
      schedules: base.schedules.map((row) => ({
        ...row,
        id: id(6),
        flowId: id(5),
      })),
    };
    value.entities.unshift({ kind: "flow", entity: other });
    const parsed = occurrenceMoveResultSchema.parse({
      ...value,
      entities: value.entities.map((row, index) =>
        index === 3
          ? {
              ...row,
              entity: { ...row.entity, flowId: id(5), scheduleId: id(6) },
            }
          : row,
      ),
    });
    expect(parsed.entities).toHaveLength(4);
  });
  it.each([
    { ...result(), entities: [] },
    { ...result(), entities: result().entities.slice(0, 1) },
    { ...result(), entities: result().entities.slice(1) },
    { ...result(), entities: [...result().entities, result().entities[0]] },
    { ...result(), entities: [...result().entities, result().entities[1]] },
    changed({ position: 2 }),
    changed({ budgetId: id(21) }),
    changed({ flowId: id(5) }),
    changed({ scheduleId: id(6) }),
    changed({ payOnDate: "2026-02-04" }),
    changed({ payOnDate: undefined }),
    changed({ sortOrder: undefined }),
    {
      ...result(),
      deleted: [{ kind: "occurrence-change", id: id(70), version: 2 }],
    },
    { ...result(), scopeRevision: 0 },
    {
      ...result(),
      entities: [
        ...result().entities,
        { kind: "account", entity: snapshot().accounts[0] },
      ],
    },
  ])(
    "rejects incomplete, duplicate, foreign or financial results %#",
    (value) => {
      expect(occurrenceMoveResultSchema.safeParse(value).success).toBe(false);
    },
  );
  it("rejects an unrelated parent even when every returned change has its own parent", () => {
    const value = result();
    const base = snapshot().flows[0]!;
    expect(
      occurrenceMoveResultSchema.safeParse({
        ...value,
        entities: [
          ...value.entities,
          { kind: "flow", entity: { ...base, id: id(5), schedules: [] } },
        ],
      }).success,
    ).toBe(false);
  });
});
