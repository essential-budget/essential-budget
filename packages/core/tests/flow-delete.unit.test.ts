import { expect, it } from "vitest";
import {
  flowCommandSchema,
  flowMutationResultSchema,
  type FlowEntity,
} from "../src/flows.js";
import { matchesFlowReceipt } from "../src/flow-receipt.js";
import {
  initialFlowRecords,
  applyFlowRead,
  applyFlowReceipt,
  revokeFlowRecords,
  optimisticFlowRows,
  flowMutationResource,
  flowMutationsOverlap,
} from "../src/flow-state.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const flow: FlowEntity = {
  id: id(2),
  budgetId: id(1),
  version: 3,
  name: "Synthetic original",
  description: null,
  accountId: id(10),
  categoryId: id(11),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  schedules: [],
  sortOrder: "1",
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
};
const replacement = {
  ...flow,
  id: id(3),
  version: 7,
  name: "Synthetic replacement",
  sortOrder: "2",
};
const request = {
  command: "flow.delete",
  requestId: id(4),
  budgetId: id(1),
  flowId: id(2),
  expectedVersion: 3,
  expectedScopeRevision: 9,
  replacement: { flowId: id(3), expectedVersion: 7 },
};
const tombstone = { kind: "flow", id: id(2), budgetId: id(1), version: 4 };
const deleted = {
  requestId: id(4),
  entities: [],
  deleted: [tombstone],
  scopeRevision: 10,
};
const read = (items = [flow, replacement], scopeRevision = 8) => ({
  budgetId: id(1),
  permission: "owner",
  scopeRevision,
  items,
});
const upsert = (entity: FlowEntity, scopeRevision = 9) => ({
  requestId: id(4),
  entities: [{ kind: "flow", entity }],
  deleted: [],
  scopeRevision,
});
it("requires the exact reviewed flow, budget revision and explicit replacement choice", () => {
  expect(flowCommandSchema.parse(request)).toEqual(request);
  expect(
    flowCommandSchema.parse({
      ...request,
      replacement: null,
      expectedScopeRevision: 0,
    }),
  ).toMatchObject({ replacement: null });
  for (const patch of [
    { replacement: undefined },
    { replacement: { flowId: id(2), expectedVersion: 3 } },
    { replacement: { flowId: id(3), expectedVersion: 0 } },
    {
      replacement: { flowId: id(3), expectedVersion: 7, moveHistory: true },
    },
    { expectedScopeRevision: -1 },
    { expectedScopeRevision: 0.5 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { expectedVersion: 0 },
    { affectedFlows: 0 },
  ])
    expect(flowCommandSchema.safeParse({ ...request, ...patch }).success).toBe(
      false,
    );
});
it("accepts only one complete flow tombstone without unrelated entity claims", () => {
  expect(flowMutationResultSchema.parse(deleted)).toEqual(deleted);
  for (const result of [
    { ...deleted, deleted: [] },
    { ...deleted, deleted: [tombstone, tombstone] },
    { ...deleted, deleted: [{ ...tombstone, budgetId: undefined }] },
    { ...deleted, deleted: [{ ...tombstone, version: 0 }] },
    { ...deleted, entities: upsert(replacement).entities },
  ])
    expect(flowMutationResultSchema.safeParse(result).success).toBe(false);
});
it("correlates the deletion to the exact command, target, version and revision", () => {
  expect(matchesFlowReceipt(request, deleted)).toBe(true);
  expect(matchesFlowReceipt({ ...request, replacement: null }, deleted)).toBe(
    true,
  );
  for (const patch of [
    { expectedVersion: Number.MAX_SAFE_INTEGER },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER },
    { requestId: id(9) },
    { budgetId: id(8) },
    { flowId: id(7) },
    { expectedVersion: 2 },
    { expectedScopeRevision: 8 },
  ])
    expect(matchesFlowReceipt({ ...request, ...patch }, deleted)).toBe(false);
  expect(matchesFlowReceipt(request, upsert(replacement))).toBe(false);
  for (const command of [
    {
      command: "flow.update",
      requestId: id(4),
      budgetId: id(1),
      flowId: id(3),
      expectedVersion: 7,
      patch: { name: replacement.name },
    },
    {
      command: "flow.reorder",
      requestId: id(4),
      budgetId: id(1),
      order: [{ flowId: id(3), expectedVersion: 7 }],
    },
  ])
    expect(matchesFlowReceipt(command, deleted)).toBe(false);
});
it("keeps immutable tombstones against delayed receipts and resets them only on complete reads", () => {
  const initial = initialFlowRecords(read());
  const removed = applyFlowReceipt(initial, deleted);
  expect(removed.rows).toEqual([replacement]);
  expect(removed.tombstones).toEqual({ [flow.id]: 4 });
  expect(Object.isFrozen(removed.tombstones)).toBe(true);
  expect(removed).toMatchObject({ scopeRevision: 10, readRevision: 8 });
  expect(initial.rows).toEqual([flow, replacement]);
  expect(initial.tombstones).toEqual({});
  expect(applyFlowReceipt(removed, upsert(flow))).toBe(removed);
  expect(applyFlowReceipt(removed, upsert({ ...flow, version: 4 }, 10))).toBe(
    removed,
  );
  expect(applyFlowReceipt(removed, deleted)).toBe(removed);
  expect(applyFlowRead(removed, read())).toBe(removed);
  const absent = applyFlowReceipt(
    initialFlowRecords(read([replacement])),
    deleted,
  );
  expect(absent.tombstones).toEqual({ [flow.id]: 4 });
  expect(applyFlowReceipt(absent, upsert(flow))).toBe(absent);
  const newer = initialFlowRecords(
    read([{ ...flow, version: 5 }, replacement]),
  );
  expect(applyFlowReceipt(newer, deleted)).toBe(newer);
  const current = applyFlowRead(removed, read([replacement], 10));
  expect(current.tombstones).toEqual({});
  expect(applyFlowReceipt(current, upsert(flow))).toBe(current);
  expect(applyFlowReceipt(current, deleted)).toBe(current);
  expect(revokeFlowRecords(removed)).toMatchObject({
    permission: null,
    rows: [],
    tombstones: {},
  });
  expect(() =>
    applyFlowReceipt(initial, {
      ...deleted,
      deleted: [{ ...tombstone, budgetId: id(9) }],
    }),
  ).toThrow("invalid_input");
});
it("hides only the pending deletion and reserves its reviewed collection against concurrent commands", () => {
  const initial = initialFlowRecords(read());
  const command = flowCommandSchema.parse(request);
  const other = flowCommandSchema.parse({
    command: "flow.update",
    requestId: id(6),
    budgetId: id(1),
    flowId: id(3),
    expectedVersion: 7,
    patch: { name: "Changed" },
  });
  expect(flowMutationResource(command)).toBe(id(2));
  expect(
    optimisticFlowRows(initial, [{ command, status: "saving" }]).map((row) => [
      row.id,
      row.version,
    ]),
  ).toEqual([[id(3), 7]]);
  expect(initial.rows).toEqual([flow, replacement]);
  expect(
    optimisticFlowRows(initial, [
      { command: { ...command, budgetId: id(9) }, status: "uncertain" },
    ]),
  ).toHaveLength(2);
  expect(optimisticFlowRows(initial, [])).toHaveLength(2);
  expect(
    optimisticFlowRows(initialFlowRecords({ ...read(), permission: "view" }), [
      { command, status: "saving" },
    ]),
  ).toHaveLength(2);
  expect(flowMutationsOverlap(command, other)).toBe(true);
  expect(flowMutationsOverlap(other, command)).toBe(true);
});
