import { describe, expect, it } from "vitest";
import {
  occurrenceBatchIntent,
  occurrenceBatchIntentSchema,
  occurrenceBatchIntentCommand,
  matchesOccurrenceBatchIntent,
  matchesOccurrenceBatchOriginal,
  type OccurrenceBatchIntent,
} from "../src/occurrence-batch-intent.js";
import type { OccurrenceBatchResult } from "../src/occurrence-batch.js";
import { occurrenceBatchFixture as fixture } from "./occurrence-batch-fixture.js";
import { history } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function pinned() {
  const { command, initial, receipt } = fixture();
  return {
    command,
    initial,
    receipt,
    intent: occurrenceBatchIntent(command, initial),
  };
}
function originals(
  intent: OccurrenceBatchIntent,
  patch: Record<string, unknown>,
) {
  return { ...intent, baseline: { ...intent.baseline, ...patch } };
}
function changed(
  receipt: OccurrenceBatchResult,
  patch: Record<string, unknown>,
  changeId = id(70),
) {
  return {
    ...receipt,
    entities: receipt.entities.map((row) =>
      row.kind === "occurrence-change" && row.entity.id === changeId
        ? { ...row, entity: { ...row.entity, ...patch } }
        : row,
    ),
  };
}

describe("original grouped planning edit intent", () => {
  it("pins exact original scope, parents and existing customizations and emits only public command fields", () => {
    const { command, initial, receipt } = fixture();
    const before = structuredClone(initial);
    const intent = occurrenceBatchIntent(freeze(command), freeze(initial));
    expect(intent.baseline.scopeRevision).toBe(7);
    expect(intent.baseline.flows).toEqual(initial.flows);
    expect(intent.baseline.changes).toEqual(initial.changes);
    expect(initial).toEqual(before);
    expect(intent.baseline.flows).not.toBe(initial.flows);
    expect(occurrenceBatchIntentCommand(freeze(intent))).toEqual(command);
    expect(occurrenceBatchIntentCommand(intent)).not.toHaveProperty("baseline");
    expect(matchesOccurrenceBatchIntent(intent, receipt)).toBe(true);
    expect(
      matchesOccurrenceBatchIntent(JSON.parse(JSON.stringify(intent)), receipt),
    ).toBe(true);
  });
  it("keeps unmodified unrelated rows out of recovery storage while accepting owner authority", () => {
    const { command, initial } = fixture();
    initial.permission = "owner";
    initial.flows.push({
      ...initial.flows[0]!,
      id: id(10),
      name: "Synthetic unrelated",
      schedules: [
        { ...initial.flows[0]!.schedules[0]!, id: id(11), flowId: id(10) },
      ],
    });
    initial.changes.push({
      ...initial.changes[0]!,
      id: id(90),
      flowId: id(10),
      scheduleId: id(11),
    });
    initial.history.push({ ...history(), position: 4 });
    const intent = occurrenceBatchIntent(command, initial);
    expect(intent.baseline.flows).toHaveLength(2);
    expect(intent.baseline.changes).toHaveLength(1);
  });
  it("rejects read-only authority, another budget and actual archived target membership", () => {
    const { command, initial } = fixture();
    expect(() =>
      occurrenceBatchIntent(command, { ...initial, permission: "view" }),
    ).toThrow("denied");
    expect(() =>
      occurrenceBatchIntent(command, {
        ...initial,
        budgetId: id(21),
        flows: [],
        changes: [],
        accounts: [],
        categories: [],
      }),
    ).toThrow("invalid_input");
    expect(() =>
      occurrenceBatchIntent(command, { ...initial, history: [history()] }),
    ).toThrow("invalid_input");
  });
  it("rejects malformed commands and complete reads", () => {
    const { command, initial } = fixture();
    expect(() => occurrenceBatchIntent(null, initial)).toThrow();
    expect(() => occurrenceBatchIntent(command, null)).toThrow();
  });
  it.each([
    ["stale scope", (v) => originals(v, { scopeRevision: 8 })],
    [
      "exhausted scope",
      (v) => ({
        ...originals(v, { scopeRevision: Number.MAX_SAFE_INTEGER }),
        expectedScopeRevision: Number.MAX_SAFE_INTEGER,
      }),
    ],
    [
      "duplicate parents",
      (v) =>
        originals(v, { flows: [v.baseline.flows[0], v.baseline.flows[0]] }),
    ],
    [
      "missing parent count",
      (v) => originals(v, { flows: v.baseline.flows.slice(0, 1) }),
    ],
    [
      "duplicate customization IDs",
      (v) =>
        originals(v, {
          changes: [v.baseline.changes[0], v.baseline.changes[0]],
        }),
    ],
    [
      "duplicate customization targets",
      (v) =>
        originals(v, {
          changes: [
            v.baseline.changes[0],
            { ...v.baseline.changes[0], id: id(79) },
          ],
        }),
    ],
    [
      "foreign customization budget",
      (v) =>
        originals(v, {
          changes: [{ ...v.baseline.changes[0], budgetId: id(21) }],
        }),
    ],
    [
      "undefined override",
      (v) =>
        originals(v, {
          changes: [{ ...v.baseline.changes[0], description: undefined }],
        }),
    ],
    [
      "foreign customization flow",
      (v) =>
        originals(v, {
          changes: [{ ...v.baseline.changes[0], flowId: id(5) }],
        }),
    ],
    [
      "unrequested customization",
      (v) =>
        originals(v, { changes: [{ ...v.baseline.changes[0], position: 4 }] }),
    ],
    [
      "exhausted original parent",
      (v) => ({
        ...v,
        changes: v.changes.map((row) =>
          row.flowId === id(1)
            ? { ...row, expectedFlowVersion: Number.MAX_SAFE_INTEGER }
            : row,
        ),
      }),
    ],
    [
      "exhausted original customization",
      (v) => ({
        ...v,
        changes: v.changes.map((row, n) =>
          n === 0 ? { ...row, expectedVersion: Number.MAX_SAFE_INTEGER } : row,
        ),
      }),
    ],
    [
      "missing parent identity",
      (v) =>
        originals(v, {
          flows: v.baseline.flows.map((row, n) =>
            n === 0
              ? {
                  ...row,
                  id: id(8),
                  schedules: row.schedules.map((s) => ({
                    ...s,
                    flowId: id(8),
                  })),
                }
              : row,
          ),
        }),
    ],
    [
      "foreign parent budget",
      (v) =>
        originals(v, {
          flows: v.baseline.flows.map((row, n) =>
            n === 0
              ? {
                  ...row,
                  budgetId: id(21),
                  schedules: row.schedules.map((s) => ({
                    ...s,
                    budgetId: id(21),
                  })),
                }
              : row,
          ),
        }),
    ],
    [
      "stale parent version",
      (v) =>
        originals(v, {
          flows: v.baseline.flows.map((row, n) =>
            n === 0 ? { ...row, version: 2 } : row,
          ),
        }),
    ],
    [
      "missing schedule",
      (v) =>
        originals(v, {
          flows: v.baseline.flows.map((row, n) =>
            n === 0
              ? {
                  ...row,
                  schedules: row.schedules.filter((s) => s.id !== id(2)),
                }
              : row,
          ),
        }),
    ],
    [
      "resolved target",
      (v) =>
        originals(v, {
          flows: v.baseline.flows.map((row, n) =>
            n === 0
              ? {
                  ...row,
                  schedules: row.schedules.map((s) => ({
                    ...s,
                    resolvedPositions: [1],
                  })),
                }
              : row,
          ),
        }),
    ],
    [
      "deleted target",
      (v) =>
        originals(v, {
          flows: v.baseline.flows.map((row, n) =>
            n === 0
              ? {
                  ...row,
                  schedules: row.schedules.map((s) => ({
                    ...s,
                    deletedPositions: [1],
                  })),
                }
              : row,
          ),
        }),
    ],
    ["missing original customization", (v) => originals(v, { changes: [] })],
    [
      "stale original customization",
      (v) =>
        originals(v, { changes: [{ ...v.baseline.changes[0], version: 2 }] }),
    ],
    [
      "unexpected original customization",
      (v) => ({
        ...v,
        changes: v.changes.map((row, n) =>
          n === 0 ? { ...row, expectedVersion: null } : row,
        ),
      }),
    ],
  ] satisfies [string, (value: OccurrenceBatchIntent) => unknown][])(
    "rejects %s",
    (_name, change) => {
      const { intent } = pinned();
      expect(
        occurrenceBatchIntentSchema.safeParse(change(intent)).success,
      ).toBe(false);
    },
  );
});

describe("grouped planning edit matches original state", () => {
  it("rejects invalid original context and mismatched public replies", () => {
    const { intent, receipt } = pinned();
    expect(matchesOccurrenceBatchIntent(null, receipt)).toBe(false);
    expect(matchesOccurrenceBatchIntent(intent, null)).toBe(false);
    expect(
      matchesOccurrenceBatchIntent(intent, { ...receipt, scopeRevision: 9 }),
    ).toBe(false);
  });
  it.each(["name", "description", "createdAt"] as const)(
    "rejects changed parent %s",
    (field) => {
      const { intent, receipt } = pinned();
      const value =
        field === "createdAt" ? "2026-01-03T12:00:00.000Z" : "Changed";
      expect(
        matchesOccurrenceBatchIntent(intent, {
          ...receipt,
          entities: receipt.entities.map((row) =>
            row.kind === "flow"
              ? { ...row, entity: { ...row.entity, [field]: value } }
              : row,
          ),
        }),
      ).toBe(false);
    },
  );
  it("requires unchanged schedule definitions and child versions", () => {
    const { intent, receipt } = pinned();
    expect(
      matchesOccurrenceBatchIntent(intent, {
        ...receipt,
        entities: receipt.entities.map((row) =>
          row.kind === "flow"
            ? {
                ...row,
                entity: {
                  ...row.entity,
                  schedules: row.entity.schedules.map((s) => ({
                    ...s,
                    amount: 200,
                    version: 2,
                  })),
                },
              }
            : row,
        ),
      }),
    ).toBe(false);
  });
  it.each([
    { id: id(79) },
    { description: "Forged note" },
    { accountId: id(9) },
    { createdAt: "2026-01-03T12:00:00.000Z" },
  ])("rejects changed original customization %#", (patch) => {
    const { intent, receipt } = pinned();
    expect(matchesOccurrenceBatchIntent(intent, changed(receipt, patch))).toBe(
      false,
    );
  });
  it("preserves explicit clearing and distinguishes it from an absent override", () => {
    const { command, initial, receipt } = fixture();
    initial.changes[0]!.description = null;
    const intent = occurrenceBatchIntent(command, initial);
    expect(matchesOccurrenceBatchIntent(intent, receipt)).toBe(false);
    expect(
      matchesOccurrenceBatchIntent(
        intent,
        changed(receipt, { description: null }),
      ),
    ).toBe(true);
    expect(
      matchesOccurrenceBatchIntent(
        intent,
        changed(
          changed(receipt, { description: null }),
          { description: null },
          id(71),
        ),
      ),
    ).toBe(false);
  });
  it("checks new customization creation time", () => {
    const { intent, receipt } = pinned();
    expect(
      matchesOccurrenceBatchIntent(
        intent,
        changed(receipt, { createdAt: "2026-01-03T12:00:00.000Z" }, id(71)),
      ),
    ).toBe(false);
  });
  it("requires one commit timestamp for all parents and their customizations", () => {
    const { intent, receipt } = pinned();
    const later = "2026-01-03T12:00:00.000Z";
    expect(
      matchesOccurrenceBatchIntent(intent, {
        ...receipt,
        entities: receipt.entities.map((row) =>
          row.entity.id === id(1)
            ? { ...row, entity: { ...row.entity, updatedAt: later } }
            : row,
        ),
      }),
    ).toBe(false);
    expect(
      matchesOccurrenceBatchIntent(intent, {
        ...receipt,
        entities: receipt.entities.map((row) =>
          row.kind === "flow"
            ? { ...row, entity: { ...row.entity, updatedAt: later } }
            : row,
        ),
      }),
    ).toBe(false);
    expect(
      matchesOccurrenceBatchIntent(intent, {
        ...receipt,
        entities: receipt.entities.map((row) => ({
          ...row,
          entity: {
            ...row.entity,
            updatedAt: later,
            ...(row.kind === "occurrence-change" && row.entity.version === 1
              ? { createdAt: later }
              : {}),
          },
        })),
      }),
    ).toBe(true);
  });
});

describe("batch originals and omitted overrides", () => {
  it("matches reordered complete originals but rejects invalid or stale authority and content", () => {
    const { command, initial } = fixture();
    const existing = {
      ...initial.changes[0]!,
      id: id(71),
      scheduleId: id(7),
      amount: 7500,
      paidDate: null,
    };
    initial.changes.push(existing);
    command.changes[1]!.expectedVersion = 1;
    const intent = occurrenceBatchIntent(command, initial);
    const reordered = structuredClone(initial);
    reordered.flows.reverse();
    reordered.changes.reverse();
    expect(
      matchesOccurrenceBatchOriginal(freeze(intent), freeze(reordered)),
    ).toBe(true);
    expect(matchesOccurrenceBatchOriginal(null, initial)).toBe(false);
    expect(matchesOccurrenceBatchOriginal(intent, null)).toBe(false);
    expect(
      matchesOccurrenceBatchOriginal(intent, {
        ...initial,
        permission: "view",
      }),
    ).toBe(false);
    expect(
      matchesOccurrenceBatchOriginal(intent, { ...initial, scopeRevision: 8 }),
    ).toBe(false);
    expect(
      matchesOccurrenceBatchOriginal(intent, {
        ...initial,
        changes: initial.changes.map((row) => ({ ...row, amount: 8500 })),
      }),
    ).toBe(false);
    expect(
      matchesOccurrenceBatchOriginal(intent, {
        ...initial,
        flows: initial.flows.map((row) => ({ ...row, name: "Altered" })),
      }),
    ).toBe(false);
    expect(() =>
      occurrenceBatchIntent(command, { ...initial, scopeRevision: 8 }),
    ).toThrow("invalid_input");
  });
  it("preserves every omitted field even when requested receipt correlation alone is valid", () => {
    const { command, initial, receipt } = fixture();
    const original = {
      ...initial.changes[0]!,
      amount: 8700,
      payOnDate: "2026-02-01",
      paidDate: null,
      name: "Original",
      description: null,
    };
    initial.changes[0] = original;
    command.changes[0]!.patch = {
      sortOrder: { operation: "set", value: "10" },
    };
    const intent = occurrenceBatchIntent(command, initial);
    const saved = changed(receipt, {
      ...original,
      version: 2,
      sortOrder: "10",
    });
    expect(matchesOccurrenceBatchIntent(intent, saved)).toBe(true);
    for (const patch of [
      { amount: 8701 },
      { payOnDate: "2026-02-02" },
      { paidDate: "2026-02-03" },
      { name: "Changed" },
      { description: "Changed" },
    ])
      expect(matchesOccurrenceBatchIntent(intent, changed(saved, patch))).toBe(
        false,
      );
    const omitted = {
      ...saved,
      entities: saved.entities.map((row) =>
        row.kind === "occurrence-change" && row.entity.id === id(70)
          ? {
              ...row,
              entity: Object.fromEntries(
                Object.entries(row.entity).filter(
                  ([field]) => field !== "paidDate",
                ),
              ),
            }
          : row,
      ),
    };
    expect(matchesOccurrenceBatchIntent(intent, omitted)).toBe(false);
  });
});
