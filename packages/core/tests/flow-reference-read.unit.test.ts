import { expect, it } from "vitest";
import {
  flowReferenceRequestSchema,
  flowReferenceListSchema,
} from "../src/flow-reference-read.js";
import { flowListResultSchema } from "../src/budget-contents.js";
import { accountReplacementFixture } from "./flow-account-intent-fixture.js";
import { id } from "./fixtures.js";

function fixture() {
  const { initial } = accountReplacementFixture();
  return {
    budgetId: initial.budgetId,
    permission: initial.permission,
    scopeRevision: initial.scopeRevision,
    items: initial.flows,
  };
}
const request = {
  budgetId: id(20),
  reference: { kind: "account", id: id(3) },
};

it.each([
  { reference: { kind: "account", id: id(3) }, ids: [id(1), id(9)] },
  { reference: { kind: "account", id: id(11) }, ids: [id(6), id(10)] },
  { reference: { kind: "category", id: id(4) }, ids: [id(1), id(9), id(10)] },
  { reference: { kind: "category", id: id(8) }, ids: [id(6)] },
  { reference: { kind: "account", id: id(999) }, ids: [] },
  { reference: { kind: "category", id: id(999) }, ids: [] },
])("selects only exact base $reference references", ({ reference, ids }) => {
  const input = fixture();
  const before = structuredClone(input);
  const output = flowReferenceListSchema({ ...request, reference }).parse(
    input,
  );
  expect(output).toEqual({
    ...input,
    reference,
    items: ids.map((target) => input.items.find((flow) => flow.id === target)),
  });
  expect(input).toEqual(before);
  expect(flowListResultSchema.safeParse(output).success).toBe(false);
});

it("preserves complete children and supplied order with detached request/result ownership", () => {
  const input = fixture();
  input.items.reverse();
  const query = structuredClone(request);
  const schema = flowReferenceListSchema(query);
  query.reference.id = id(11);
  const output = schema.parse(input);
  expect(output.items.map((flow) => flow.id)).toEqual([id(9), id(1)]);
  expect(output.items[1]!.schedules).toEqual(input.items[3]!.schedules);
  expect(output.items[1]!.schedules[0]!.resolvedPositions).toEqual([2]);
  output.reference.kind = "category";
  output.reference.id = id(999);
  output.items[1]!.schedules[0]!.resolvedPositions.push(3);
  expect(schema.parse(input).reference).toEqual(request.reference);
  expect(input.items[3]!.schedules[0]!.resolvedPositions).toEqual([2]);
});

it("accepts a complete empty authorized collection and rejects a foreign empty scope", () => {
  const schema = flowReferenceListSchema(request);
  expect(schema.parse({ ...fixture(), items: [] })).toMatchObject({
    items: [],
    permission: "edit",
    scopeRevision: 7,
    reference: request.reference,
  });
  expect(
    schema.safeParse({ ...fixture(), budgetId: id(21), items: [] }).success,
  ).toBe(false);
});

it("validates the whole collection before excluding unmatched invalid rows", () => {
  const input = fixture();
  const incoming = input.items[1]!;
  for (const items of [
    [...input.items, incoming],
    [input.items[0], { ...incoming, budgetId: id(21) }],
    [input.items[0], { ...incoming, version: 0 }],
    [
      input.items[0],
      {
        ...incoming,
        schedules: [{ ...incoming.schedules[0], flowId: id(999) }],
      },
    ],
    [input.items[0], { ...incoming, extra: true }],
  ])
    expect(
      flowReferenceListSchema(request).safeParse({ ...input, items }).success,
    ).toBe(false);
});

it.each([
  null,
  {},
  { ...request, budgetId: "invalid" },
  { ...request, actorId: id(1) },
  { ...request, reference: { kind: "transfer", id: id(3) } },
  { ...request, reference: { kind: "account", id: null } },
  { ...request, reference: { ...request.reference, includeIncoming: true } },
])("rejects an untrusted reference query %#", (query) => {
  expect(flowReferenceRequestSchema.safeParse(query).success).toBe(false);
  expect(() => flowReferenceListSchema(query)).toThrow();
});
