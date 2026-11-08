import { expect, it } from "vitest";
import {
  flowCommandSchema,
  flowOrderSchema,
  flowMutationResultSchema,
  type FlowEntity,
} from "../src/flows.js";
import { moveFlowOrder } from "../src/flow-order.js";
import { moveEntityOrder } from "../src/order.js";
import { matchesFlowReceipt } from "../src/flow-receipt.js";
import {
  initialFlowRecords,
  applyFlowReceipt,
  optimisticFlowRows,
  flowMutationResource,
  flowMutationsOverlap,
} from "../src/flow-state.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const row = (value: number): FlowEntity => ({
  id: id(value),
  budgetId: id(10),
  name: `Flow ${value}`,
  description: null,
  accountId: id(11),
  categoryId: id(12),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  sortOrder: String(value),
  version: value,
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  schedules: [
    {
      id: id(value + 100),
      budgetId: id(10),
      flowId: id(value),
      amount: value * 100,
      kind: "monthly",
      oneTimeDate: null,
      startDate: "2024-01-31",
      endDate: null,
      intervalEvery: 1,
      monthDays: [32],
      weekdays: [],
      startingPosition: 1,
      resolvedPositions: [1],
      deletedPositions: [2],
      version: 3,
      createdAt: "2026-11-06T00:00:00.000Z",
      updatedAt: "2026-11-06T00:00:00.000Z",
    },
  ],
});
const rows = [row(1), row(2), row(3), row(4)];
const command = flowCommandSchema.parse({
  command: "flow.reorder",
  requestId: id(20),
  budgetId: id(10),
  order: [
    { flowId: id(2), expectedVersion: 2 },
    { flowId: id(1), expectedVersion: 1 },
  ],
});
const result = {
  requestId: id(20),
  scopeRevision: 5,
  deleted: [],
  entities: [
    { kind: "flow", entity: { ...row(2), version: 3, sortOrder: "1" } },
    { kind: "flow", entity: { ...row(1), version: 2, sortOrder: "2" } },
  ],
};
const initial = () =>
  initialFlowRecords({
    budgetId: id(10),
    permission: "edit",
    scopeRevision: 4,
    items: rows.slice(0, 2),
  });
it("moves filtered flow neighbors through the shared order helper without changing schedules or caller rows", () => {
  const before = structuredClone(rows);
  expect(moveFlowOrder(rows, [id(1), id(3)], id(1), 1)).toEqual([
    { flowId: id(2), expectedVersion: 2 },
    { flowId: id(3), expectedVersion: 3 },
    { flowId: id(1), expectedVersion: 1 },
    { flowId: id(4), expectedVersion: 4 },
  ]);
  expect(
    moveFlowOrder(rows, [id(1), id(3)], id(3), 0)?.map((x) => x.flowId),
  ).toEqual([id(3), id(1), id(2), id(4)]);
  expect(
    moveFlowOrder(
      rows,
      rows.map((x) => x.id),
      id(4),
      1,
    )?.map((x) => x.flowId),
  ).toEqual([id(1), id(4), id(2), id(3)]);
  for (const position of [-1, 4, 0.5, NaN, Infinity, 0])
    expect(moveFlowOrder(rows, [id(1), id(3)], id(1), position)).toBeNull();
  expect(moveEntityOrder([rows[0]!, rows[0]!], [id(1)], id(1), 0)).toBeNull();
  expect(
    moveEntityOrder([rows[0]!, rows[0]!, rows[1]!], [id(1), id(2)], id(1), 1),
  ).toBeNull();
  expect(moveFlowOrder(rows, [id(1), id(3)], id(2), 1)).toBeNull();
  expect(moveFlowOrder(rows, [id(1), id(1)], id(1), 1)).toBeNull();
  expect(moveFlowOrder(rows, [id(1), id(5)], id(1), 1)).toBeNull();
  expect(moveFlowOrder([], [], id(1), 0)).toBeNull();
  expect(rows).toEqual(before);
});
it("requires strict unique flow versions and returns no client-owned ranks or identities", () => {
  for (const order of [
    [],
    [{ flowId: id(1), expectedVersion: 0 }],
    [{ flowId: id(1), expectedVersion: 1, sortOrder: "1" }],
    [
      { flowId: id(1), expectedVersion: 1 },
      { flowId: id(1), expectedVersion: 2 },
    ],
  ])
    expect(flowOrderSchema.safeParse(order).success).toBe(false);
  expect(
    flowCommandSchema.safeParse({ ...command, actor: id(11) }).success,
  ).toBe(false);
  expect(
    flowMutationResultSchema.safeParse({ ...result, entities: [] }).success,
  ).toBe(false);
  expect(
    flowMutationResultSchema.safeParse({
      ...result,
      entities: [result.entities[0], result.entities[0]],
    }).success,
  ).toBe(false);
  expect(
    flowMutationResultSchema.safeParse({
      ...result,
      entities: [
        result.entities[0],
        {
          kind: "flow",
          entity: {
            ...row(1),
            schedules: [{ ...row(2).schedules[0]!, flowId: id(1) }],
          },
        },
      ],
    }).success,
  ).toBe(false);
});
it("correlates every ordered aggregate and rejects wrong sets, scopes, ranks, versions and overflow", () => {
  expect(matchesFlowReceipt(command, result)).toBe(true);
  for (const entities of [
    result.entities.slice(0, 1),
    [...result.entities].reverse(),
    [...result.entities, { kind: "flow", entity: row(3) }],
    ...[
      { version: 2 },
      { sortOrder: "2" },
      { id: id(8), schedules: [] },
      { budgetId: id(9), schedules: [] },
    ].map((patch) => [
      { kind: "flow", entity: { ...result.entities[0]!.entity, ...patch } },
      result.entities[1],
    ]),
  ])
    expect(matchesFlowReceipt(command, { ...result, entities })).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...command,
        order: [
          { flowId: id(2), expectedVersion: Number.MAX_SAFE_INTEGER },
          { flowId: id(1), expectedVersion: 1 },
        ],
      },
      result,
    ),
  ).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        command: "flow.update",
        requestId: id(20),
        budgetId: id(10),
        flowId: id(2),
        expectedVersion: 2,
        patch: { name: "Flow 2" },
      },
      result,
    ),
  ).toBe(false);
});
it("applies complete receipts by entity version without resurrecting older reads or changing children", () => {
  const state = initial();
  const next = applyFlowReceipt(state, result);
  expect(next.rows.map((x) => [x.id, x.version, x.sortOrder])).toEqual([
    [id(2), 3, "1"],
    [id(1), 2, "2"],
  ]);
  expect(next.rows[0]!.schedules).toEqual(row(2).schedules);
  expect(next.scopeRevision).toBe(5);
  expect(next.readRevision).toBe(4);
  expect(applyFlowReceipt(next, result)).toBe(next);
  expect(applyFlowReceipt(state, { ...result, scopeRevision: 4 })).toBe(state);
  expect(() =>
    applyFlowReceipt(state, {
      ...result,
      entities: [
        result.entities[0],
        { kind: "flow", entity: { ...row(1), budgetId: id(9), schedules: [] } },
      ],
    }),
  ).toThrow();
  const mixed = applyFlowReceipt(next, {
    ...result,
    scopeRevision: 6,
    entities: [
      result.entities[0],
      { kind: "flow", entity: { ...row(1), version: 3, name: "Current" } },
    ],
  });
  expect(mixed.rows.find((x) => x.id === id(1))!.name).toBe("Current");
  expect(mixed.rows.find((x) => x.id === id(2))!.version).toBe(3);
  expect(state.rows).toEqual(rows.slice(0, 2));
  expect(Object.isFrozen(next.rows[0]!.schedules[0]!.monthDays)).toBe(true);
});
it("previews complete ranks while retaining committed versions and serializes collection-wide requests", () => {
  const state = initial();
  const next = optimisticFlowRows(state, [{ command, status: "saving" }]);
  expect(next.map((x) => [x.id, x.version, x.sortOrder, x.pending])).toEqual([
    [id(2), 2, "1", "saving"],
    [id(1), 1, "2", "saving"],
  ]);
  expect(next[0]!.schedules[0]!.id).toBe(id(102));
  const missing = flowCommandSchema.parse({
    ...command,
    order: [{ flowId: id(9), expectedVersion: 1 }],
  });
  expect(
    optimisticFlowRows(state, [{ command: missing, status: "uncertain" }]).map(
      (x) => x.pending,
    ),
  ).toEqual([null, null]);
  expect(flowMutationResource(command)).toBe(`order:${id(10)}`);
  const update = flowCommandSchema.parse({
    command: "flow.update",
    requestId: id(21),
    budgetId: id(10),
    flowId: id(1),
    expectedVersion: 1,
    patch: { name: "Next" },
  });
  expect(flowMutationsOverlap(command, update)).toBe(true);
  expect(flowMutationsOverlap(update, command)).toBe(true);
  expect(flowMutationsOverlap(command, command)).toBe(true);
  expect(
    flowMutationsOverlap(
      update,
      flowCommandSchema.parse({ ...update, flowId: id(2) }),
    ),
  ).toBe(false);
});
