import { describe, expect, it } from "vitest";
import {
  flowCategoryReplacementCommandSchema,
  flowCategoryReplacementResultSchema,
  flowCategoryReplacementIntentSchema,
  flowCategoryReplacementIntent,
  flowCategoryReplacementIntentCommand,
  matchesFlowCategoryReplacementReceipt,
  matchesFlowCategoryReplacementIntent,
  matchesFlowCategoryReplacementOriginal,
  type FlowCategoryReplacementIntent,
} from "../src/flow-category-replacement.js";
import { snapshot, payment, history } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture() {
  const initial = snapshot();
  initial.permission = "edit";
  initial.categories.push({
    ...initial.categories[0]!,
    id: id(5),
    name: "Synthetic replacement",
  });
  initial.flows.push({
    ...initial.flows[0]!,
    id: id(6),
    name: "Synthetic second flow",
    schedules: [],
    version: 3,
  });
  initial.flows.push({
    ...initial.flows[0]!,
    id: id(7),
    categoryId: id(5),
    schedules: [],
  });
  initial.openTransactions = [payment()];
  const closed = { ...history(), position: 2 };
  initial.history = [closed];
  initial.flows[0]!.schedules[0]!.resolvedPositions = [2];
  const command = flowCategoryReplacementCommandSchema.parse({
    command: "flow.replaceCategory",
    requestId: id(99),
    budgetId: id(20),
    expectedScopeRevision: 7,
    oldCategoryId: id(4),
    newCategoryId: id(5),
  });
  const result = flowCategoryReplacementResultSchema.parse({
    requestId: id(99),
    scopeRevision: 8,
    updatedCount: 2,
    entities: [
      {
        kind: "flow",
        entity: {
          ...initial.flows[0],
          categoryId: id(5),
          version: 2,
          updatedAt: "2026-01-02T12:00:00.000Z",
        },
      },
      {
        kind: "flow",
        entity: { ...initial.flows[1], categoryId: id(5), version: 4 },
      },
    ],
    deleted: [],
  });
  return { initial, command, result };
}

describe("bulk base-category replacement", () => {
  it("advances even an empty first write to a durable positive receipt revision", () => {
    const { command, initial } = fixture();
    initial.flows = [];
    initial.openTransactions = [];
    initial.history = [];
    initial.scopeRevision = 0;
    command.expectedScopeRevision = 0;
    const intent = flowCategoryReplacementIntent(command, initial);
    const result = {
      requestId: command.requestId,
      scopeRevision: 1,
      updatedCount: 0,
      entities: [],
      deleted: [],
    };
    expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
    expect(
      flowCategoryReplacementResultSchema.safeParse({
        ...result,
        scopeRevision: 0,
      }).success,
    ).toBe(false);
    expect(() =>
      flowCategoryReplacementIntent(
        { ...command, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
        { ...initial, scopeRevision: Number.MAX_SAFE_INTEGER },
      ),
    ).toThrow();
  });
  it("pins all and only affected parents, retains closed schedules and keeps originals immutable", () => {
    const { command, initial, result } = fixture();
    const original = structuredClone(initial);
    const intent = flowCategoryReplacementIntent(
      freeze(command),
      freeze(initial),
    );
    expect(intent.baseline).toEqual({
      scopeRevision: 7,
      source: initial.categories[0],
      destination: initial.categories[1],
      flows: initial.flows.slice(0, 2),
    });
    expect(intent.baseline.flows).not.toBe(initial.flows);
    expect(flowCategoryReplacementIntentCommand(freeze(intent))).toEqual(
      command,
    );
    expect(flowCategoryReplacementCommandSchema.safeParse(intent).success).toBe(
      false,
    );
    expect(matchesFlowCategoryReplacementReceipt(command, result)).toBe(true);
    expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
    expect(
      matchesFlowCategoryReplacementIntent(
        JSON.parse(JSON.stringify(intent)),
        result,
      ),
    ).toBe(true);
    expect(matchesFlowCategoryReplacementOriginal(intent, initial)).toBe(true);
    expect(initial).toEqual(original);
  });

  it("accepts owner access, reordered complete reads and reordered committed parents", () => {
    const { command, initial, result } = fixture();
    const intent = flowCategoryReplacementIntent(command, initial);
    initial.permission = "owner";
    initial.flows.reverse();
    initial.categories.reverse();
    expect(matchesFlowCategoryReplacementOriginal(intent, initial)).toBe(true);
    result.entities.reverse();
    expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
  });

  it.each(["income", "transfer"] as const)("preserves %s direction", (type) => {
    const { command, initial } = fixture();
    for (const category of initial.categories) category.type = type;
    for (const flow of initial.flows)
      flow.transferToAccountId = type === "transfer" ? id(8) : null;
    expect(
      flowCategoryReplacementIntent(command, initial).baseline.flows,
    ).toHaveLength(2);
  });

  it("keeps the retained same-category operation and counts each matching parent once", () => {
    const { command, initial } = fixture();
    command.newCategoryId = command.oldCategoryId;
    const intent = flowCategoryReplacementIntent(command, initial);
    const result = {
      requestId: command.requestId,
      scopeRevision: 8,
      updatedCount: 2,
      entities: intent.baseline.flows.map((entity) => ({
        kind: "flow",
        entity: { ...entity, version: entity.version + 1 },
      })),
      deleted: [],
    };
    expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
  });

  it.each([false, true])(
    "returns a distinguishable empty success with missing source=%s",
    (missing) => {
      const { command, initial } = fixture();
      initial.flows = [];
      initial.openTransactions = [];
      initial.history = [];
      if (missing) command.oldCategoryId = id(44);
      const intent = flowCategoryReplacementIntent(command, initial);
      expect(intent.baseline.flows).toEqual([]);
      expect(intent.baseline.source).toEqual(
        missing ? null : initial.categories[0],
      );
      const result = {
        requestId: command.requestId,
        scopeRevision: 8,
        updatedCount: 0,
        entities: [],
        deleted: [],
      };
      expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
      expect(matchesFlowCategoryReplacementOriginal(intent, initial)).toBe(
        true,
      );
      expect(
        matchesFlowCategoryReplacementReceipt(command, {
          ...result,
          scopeRevision: 0,
        }),
      ).toBe(false);
    },
  );

  it("rejects malformed input, missing destination, denied access, another budget and stale review", () => {
    const { command, initial } = fixture();
    expect(() => flowCategoryReplacementIntent(null, initial)).toThrow();
    expect(() => flowCategoryReplacementIntent(command, null)).toThrow();
    expect(() =>
      flowCategoryReplacementIntent(
        { ...command, newCategoryId: id(44) },
        initial,
      ),
    ).toThrow();
    expect(() =>
      flowCategoryReplacementIntent(command, {
        ...initial,
        permission: "view",
      }),
    ).toThrow("denied");
    expect(() =>
      flowCategoryReplacementIntent({ ...command, budgetId: id(21) }, initial),
    ).toThrow("invalid_input");
    expect(() =>
      flowCategoryReplacementIntent(
        { ...command, expectedScopeRevision: 6 },
        initial,
      ),
    ).toThrow();
    initial.categories[1]!.type = "income";
    expect(() => flowCategoryReplacementIntent(command, initial)).toThrow();
  });

  it.each([
    ["actor identity", { actorId: id(90) }],
    ["client count", { updatedCount: 2 }],
    ["client financial data", { balance: 100 }],
    ["missing replacement", { newCategoryId: null }],
    ["malformed source", { oldCategoryId: "unknown" }],
    ["negative revision", { expectedScopeRevision: -1 }],
    ["fractional revision", { expectedScopeRevision: 0.5 }],
    ["unsafe revision", { expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 }],
  ])("refuses %s in the public command", (_label, patch) => {
    expect(
      flowCategoryReplacementCommandSchema.safeParse({
        ...fixture().command,
        ...patch,
      }).success,
    ).toBe(false);
  });

  it.each<[string, (intent: FlowCategoryReplacementIntent) => unknown]>([
    ["wrong revision", (v) => ({ ...v, expectedScopeRevision: 8 })],
    [
      "foreign destination",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          destination: { ...v.baseline.destination, budgetId: id(21) },
        },
      }),
    ],
    ["wrong destination identity", (v) => ({ ...v, newCategoryId: id(44) })],
    [
      "absent source with affected flows",
      (v) => ({ ...v, baseline: { ...v.baseline, source: null } }),
    ],
    [
      "absent same source and destination",
      (v) => ({
        ...v,
        oldCategoryId: v.newCategoryId,
        baseline: { ...v.baseline, source: null, flows: [] },
      }),
    ],
    [
      "foreign source",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          source: { ...v.baseline.source!, budgetId: id(21) },
        },
      }),
    ],
    ["wrong source identity", (v) => ({ ...v, oldCategoryId: id(44) })],
    [
      "different direction",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          destination: { ...v.baseline.destination, type: "income" },
        },
      }),
    ],
    [
      "contradictory same-category originals",
      (v) => ({
        ...v,
        newCategoryId: v.oldCategoryId,
        baseline: {
          ...v.baseline,
          destination: { ...v.baseline.source!, name: "Different" },
        },
      }),
    ],
    [
      "exhausted scope",
      (v) => ({
        ...v,
        expectedScopeRevision: Number.MAX_SAFE_INTEGER,
        baseline: { ...v.baseline, scopeRevision: Number.MAX_SAFE_INTEGER },
      }),
    ],
    [
      "duplicate parents",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          flows: [v.baseline.flows[0], v.baseline.flows[0]],
        },
      }),
    ],
    [
      "foreign parent",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          flows: [{ ...v.baseline.flows[0], budgetId: id(21), schedules: [] }],
        },
      }),
    ],
    [
      "unrelated parent",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          flows: [{ ...v.baseline.flows[0], categoryId: id(44) }],
        },
      }),
    ],
    [
      "exhausted parent",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          flows: [{ ...v.baseline.flows[0], version: Number.MAX_SAFE_INTEGER }],
        },
      }),
    ],
    [
      "unexpected transfer",
      (v) => ({
        ...v,
        baseline: {
          ...v.baseline,
          flows: [{ ...v.baseline.flows[0], transferToAccountId: id(8) }],
        },
      }),
    ],
  ])("rejects an incoherent recovery original: %s", (_label, change) => {
    const { command, initial, result } = fixture();
    const intent = flowCategoryReplacementIntent(command, initial);
    const changed = change(intent);
    expect(flowCategoryReplacementIntentSchema.safeParse(changed).success).toBe(
      false,
    );
    expect(matchesFlowCategoryReplacementIntent(changed, result)).toBe(false);
    expect(matchesFlowCategoryReplacementOriginal(changed, initial)).toBe(
      false,
    );
  });

  it("rejects invalid results and requires the exact complete committed batch", () => {
    const { command, initial, result } = fixture();
    const intent = flowCategoryReplacementIntent(command, initial);
    expect(matchesFlowCategoryReplacementReceipt(null, result)).toBe(false);
    expect(matchesFlowCategoryReplacementReceipt(command, null)).toBe(false);
    expect(matchesFlowCategoryReplacementIntent(intent, null)).toBe(false);
    const invalid = [
      { ...result, updatedCount: 1 },
      { ...result, entities: [result.entities[0], result.entities[0]] },
      {
        ...result,
        entities: [
          result.entities[0],
          {
            ...result.entities[1],
            entity: { ...result.entities[1]!.entity, budgetId: id(21) },
          },
        ],
      },
      { ...result, requestId: id(88) },
      { ...result, scopeRevision: 9 },
      { ...result, updatedCount: 1, entities: result.entities.slice(0, 1) },
      { ...result, updatedCount: 0, entities: [], scopeRevision: 7 },
      ...[
        { id: id(44) },
        { categoryId: id(4) },
        { version: 3 },
        { accountId: id(8) },
        { name: "Unrequested" },
        { createdAt: "2026-01-02T12:00:00.000Z" },
        { schedules: [] },
        {
          schedules: [
            { ...result.entities[0]!.entity.schedules[0], amount: 999 },
          ],
        },
      ].map((patch) => ({
        ...result,
        entities: [
          {
            ...result.entities[0],
            entity: { ...result.entities[0]!.entity, ...patch },
          },
          result.entities[1],
        ],
      })),
    ];
    for (const value of invalid)
      expect(matchesFlowCategoryReplacementIntent(intent, value)).toBe(false);
    expect(
      matchesFlowCategoryReplacementReceipt(
        { ...command, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
        result,
      ),
    ).toBe(false);
    expect(
      matchesFlowCategoryReplacementReceipt(
        { ...command, budgetId: id(21) },
        result,
      ),
    ).toBe(false);
  });

  it("rejects stale or missing originals without changing the saved command", () => {
    const { command, initial } = fixture();
    const intent = flowCategoryReplacementIntent(command, initial);
    expect(matchesFlowCategoryReplacementOriginal(intent, null)).toBe(false);
    expect(
      matchesFlowCategoryReplacementOriginal(intent, {
        ...initial,
        permission: "view",
      }),
    ).toBe(false);
    expect(
      matchesFlowCategoryReplacementOriginal(intent, {
        ...initial,
        scopeRevision: 8,
      }),
    ).toBe(false);
    initial.flows[0]!.name = "Synthetic later name";
    expect(matchesFlowCategoryReplacementOriginal(intent, initial)).toBe(false);
    expect(flowCategoryReplacementIntentCommand(intent)).toEqual(command);
  });
});
