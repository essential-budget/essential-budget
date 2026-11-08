import { describe, expect, it } from "vitest";
import {
  occurrenceMutationIntentSchema,
  occurrenceMutationIntent,
  occurrenceIntentCommand,
  matchesOccurrenceIntent,
  occurrenceMutationResource,
  occurrenceMutationsOverlap,
} from "../src/occurrence-intent.js";
import {
  occurrenceCommandSchema,
  type OccurrenceChangeEntity,
} from "../src/occurrence-changes.js";
import { metadata, snapshot } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";
const baseline: OccurrenceChangeEntity = {
  ...metadata,
  id: id(70),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  name: "Pinned",
  description: null,
  transferToAccountId: null,
  amount: 0,
};
const update = {
  command: "occurrence.update",
  requestId: id(90),
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: 1,
  patch: { name: { operation: "set", value: " Changed " } },
};
const reset = {
  command: "occurrence.reset",
  requestId: id(90),
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: 1,
};
const flow = { ...snapshot().flows[0]!, version: 2 };
const receipt = {
  requestId: id(90),
  scopeRevision: 8,
  entities: [{ kind: "flow", entity: flow }],
  deleted: [{ kind: "occurrence-change", id: id(70), version: 2 }],
};

describe("durable occurrence mutation intent", () => {
  it("normalizes the public command and detaches the original immutable baseline", () => {
    const before = freeze(structuredClone(baseline));
    const intent = occurrenceMutationIntent(freeze(update), before);
    expect(intent.baseline).toEqual(before);
    expect(intent.baseline).not.toBe(before);
    expect(occurrenceIntentCommand(intent)).toEqual(
      occurrenceCommandSchema.parse(update),
    );
    expect(occurrenceIntentCommand(intent)).not.toHaveProperty("baseline");
    expect(occurrenceCommandSchema.safeParse(intent).success).toBe(false);
    expect(update.patch.name.value).toBe(" Changed ");
    expect(intent.baseline?.amount).toBe(0);
    expect(intent.baseline?.transferToAccountId).toBeNull();
  });
  it("refuses own undefined baseline fields that JSON persistence would erase", () => {
    expect(() =>
      occurrenceMutationIntent(update, { ...baseline, paidDate: undefined }),
    ).toThrow();
    expect(() =>
      occurrenceMutationIntent(reset, { ...baseline, description: undefined }),
    ).toThrow();
  });
  it("allows a new override only with null original version and baseline", () => {
    const command = { ...update, expectedVersion: null };
    const intent = occurrenceMutationIntent(command, null);
    expect(intent.baseline).toBeNull();
    expect(occurrenceIntentCommand(intent)).toEqual(
      occurrenceCommandSchema.parse(command),
    );
    expect(() => occurrenceMutationIntent(command, baseline)).toThrow();
    expect(() => occurrenceMutationIntent(update, null)).toThrow();
  });
  it.each([
    { budgetId: id(99) },
    { flowId: id(99) },
    { scheduleId: id(99) },
    { position: 2 },
    { version: 2 },
  ])("refuses a baseline from another original target/version: %j", (patch) => {
    expect(() =>
      occurrenceMutationIntent(update, { ...baseline, ...patch }),
    ).toThrow();
  });
  it.each([
    { expectedFlowVersion: Number.MAX_SAFE_INTEGER },
    { expectedVersion: Number.MAX_SAFE_INTEGER },
  ])("refuses non-incrementable original versions: %j", (patch) => {
    const previous = { ...baseline, version: patch.expectedVersion ?? 1 };
    expect(() =>
      occurrenceMutationIntent({ ...update, ...patch }, previous),
    ).toThrow();
  });
  it("requires a strict valid command and a complete reset baseline", () => {
    for (const command of [
      {},
      { ...update, baseline },
      { ...update, extra: true },
    ])
      expect(() => occurrenceMutationIntent(command, baseline)).toThrow();
    for (const previous of [null, undefined, {}, { ...baseline, extra: true }])
      expect(() => occurrenceMutationIntent(reset, previous)).toThrow();
    const intent = occurrenceMutationIntent(reset, baseline);
    expect(
      occurrenceMutationIntentSchema.safeParse({ ...intent, extra: true })
        .success,
    ).toBe(false);
    expect(() =>
      occurrenceIntentCommand({ ...intent, baseline: null }),
    ).toThrow();
  });
  it("verifies a reloaded reset reply using the original baseline after the current row is gone", () => {
    const stored = JSON.stringify(occurrenceMutationIntent(reset, baseline));
    const current = snapshot();
    current.changes = [];
    current.flows[0]!.version = 2;
    const recovered: unknown = JSON.parse(stored);
    expect(current.changes).toEqual([]);
    expect(matchesOccurrenceIntent(recovered, receipt)).toBe(true);
    expect(
      matchesOccurrenceIntent(
        { ...occurrenceMutationIntent(reset, baseline), baseline: null },
        receipt,
      ),
    ).toBe(false);
    expect(
      matchesOccurrenceIntent(recovered, { ...receipt, requestId: id(99) }),
    ).toBe(false);
    expect(
      matchesOccurrenceIntent(recovered, {
        ...receipt,
        deleted: [{ ...receipt.deleted[0]!, id: id(99) }],
      }),
    ).toBe(false);
    expect(matchesOccurrenceIntent({}, receipt)).toBe(false);
  });
  it("correlates updates and retains untouched null/zero overrides", () => {
    const intent = occurrenceMutationIntent(update, baseline);
    const saved = { ...baseline, name: "Changed", version: 2 };
    const result = {
      ...receipt,
      deleted: [],
      entities: [
        ...receipt.entities,
        { kind: "occurrence-change", entity: saved },
      ],
    };
    expect(matchesOccurrenceIntent(intent, result)).toBe(true);
    expect(
      matchesOccurrenceIntent(intent, {
        ...result,
        entities: [
          ...receipt.entities,
          { kind: "occurrence-change", entity: { ...saved, amount: 1 } },
        ],
      }),
    ).toBe(false);
  });
  it("serializes a parent flow across schedules/positions but isolates other flows and budgets", () => {
    const first = occurrenceMutationIntent(update, baseline);
    const next = occurrenceMutationIntent(
      {
        ...update,
        requestId: id(91),
        scheduleId: id(3),
        position: 2,
        expectedVersion: null,
      },
      null,
    );
    expect(occurrenceMutationResource(first)).toBe(id(1));
    expect(occurrenceMutationsOverlap(first, next)).toBe(true);
    expect(occurrenceMutationsOverlap(first, { ...next, flowId: id(99) })).toBe(
      false,
    );
    expect(
      occurrenceMutationsOverlap(first, { ...next, budgetId: id(99) }),
    ).toBe(false);
  });
});
