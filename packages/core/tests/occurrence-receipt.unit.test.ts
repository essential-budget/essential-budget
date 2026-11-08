import { describe, expect, it } from "vitest";
import { matchesOccurrenceReceipt } from "../src/occurrence-receipt.js";
import type {
  OccurrenceChangeEntity,
  OccurrenceCommand,
  OccurrenceMutationResult,
} from "../src/occurrence-changes.js";
import { metadata, snapshot } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture() {
  const source = snapshot();
  const flow = source.flows[0]!;
  const baseline: OccurrenceChangeEntity = {
    ...metadata,
    id: id(70),
    flowId: flow.id,
    scheduleId: flow.schedules[0]!.id,
    position: 1,
    name: "Pinned name",
    description: "Keep this description",
    amount: 150,
    sortOrder: "0.25",
  };
  const command: Extract<OccurrenceCommand, { command: "occurrence.update" }> =
    {
      command: "occurrence.update",
      requestId: id(90),
      budgetId: source.budgetId,
      flowId: flow.id,
      scheduleId: baseline.scheduleId,
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: 1,
      patch: { name: { operation: "set", value: " Updated name " } },
    };
  const saved = { ...baseline, version: 2, name: "Updated name" };
  const result: OccurrenceMutationResult = {
    requestId: command.requestId,
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...flow, version: 2 } },
      { kind: "occurrence-change", entity: saved },
    ],
    deleted: [],
  };
  return { source, baseline, command, saved, result };
}

describe("committed occurrence receipt correlation", () => {
  it("binds an existing update while preserving pinned unrelated overrides and input immutability", () => {
    const data = freeze(fixture());
    const before = JSON.stringify(data);
    expect(
      matchesOccurrenceReceipt(data.command, data.result, data.baseline),
    ).toBe(true);
    expect(JSON.stringify(data)).toBe(before);
    expect(data.command.patch.name).toEqual({
      operation: "set",
      value: " Updated name ",
    });
    expect(
      matchesOccurrenceReceipt(
        {
          ...data.command,
          patch: { ...data.command.patch, description: undefined },
        },
        data.result,
        data.baseline,
      ),
    ).toBe(true);
  });

  it.each([
    ["name", " New name ", "New name"],
    ["description", null, null],
    ["description", "", ""],
    ["accountId", id(11), id(11)],
    ["categoryId", id(12), id(12)],
    ["transferToAccountId", null, null],
    ["transferToAccountId", id(13), id(13)],
    ["amount", 0, 0],
    ["amount", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ["sortOrder", "0.00001", "0.00001"],
    ["status", "pending", "pending"],
    ["payOnDate", "2028-02-29", "2028-02-29"],
    ["paidDate", null, null],
    ["paidDate", "2026-01-01", "2026-01-01"],
  ])("requires the normalized set value for %s", (field, value, expected) => {
    const { command, result, baseline } = fixture();
    const requested = {
      ...command,
      patch: { [field as string]: { operation: "set", value } },
    };
    const saved = { ...baseline, version: 2, [field as string]: expected };
    result.entities[1] = { kind: "occurrence-change", entity: saved };
    expect(matchesOccurrenceReceipt(requested, result, baseline)).toBe(true);
    const omitted = { ...saved };
    delete omitted[field as keyof typeof command.patch];
    result.entities[1] = { kind: "occurrence-change", entity: omitted };
    expect(matchesOccurrenceReceipt(requested, result, baseline)).toBe(false);
  });

  it("requires inheritance to remove the property, including an explicitly undefined value", () => {
    const { command, result, baseline } = fixture();
    const requested = {
      ...command,
      patch: { amount: { operation: "inherit" } },
    };
    const saved = { ...baseline, version: 2 };
    delete saved.amount;
    result.entities[1] = { kind: "occurrence-change", entity: saved };
    expect(matchesOccurrenceReceipt(requested, result, baseline)).toBe(true);
    for (const amount of [150, 0, undefined]) {
      result.entities[1] = {
        kind: "occurrence-change",
        entity: { ...saved, amount },
      };
      expect(matchesOccurrenceReceipt(requested, result, baseline)).toBe(false);
    }
  });

  it("refuses dropped, changed or newly introduced overrides omitted by the command", () => {
    for (const patch of [
      { sortOrder: "2" },
      { description: null },
      { paidDate: null },
    ]) {
      const { command, result, baseline, saved } = fixture();
      result.entities[1] = {
        kind: "occurrence-change",
        entity: { ...saved, ...patch },
      };
      expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(false);
    }
    const { command, result, baseline, saved } = fixture();
    delete saved.description;
    expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(false);
  });

  it("accepts a new customization only with version one and no unrequested overrides", () => {
    const { command, result, baseline } = fixture();
    const requested = {
      ...command,
      expectedVersion: null,
      patch: { amount: { operation: "set", value: 0 } },
    };
    const saved = {
      ...metadata,
      id: baseline.id,
      flowId: baseline.flowId,
      scheduleId: baseline.scheduleId,
      position: baseline.position,
    };
    result.entities[1] = {
      kind: "occurrence-change",
      entity: { ...saved, amount: 0 },
    };
    expect(matchesOccurrenceReceipt(requested, result, null)).toBe(true);
    result.entities[1] = {
      kind: "occurrence-change",
      entity: { ...saved, amount: 0, sortOrder: "0" },
    };
    expect(matchesOccurrenceReceipt(requested, result, null)).toBe(false);
    expect(matchesOccurrenceReceipt(requested, result, baseline)).toBe(false);
  });

  it("binds reset deletion to the pinned identity and exact next version", () => {
    const { command: update, result, baseline } = fixture();
    const command = {
      command: "occurrence.reset",
      requestId: update.requestId,
      budgetId: update.budgetId,
      flowId: update.flowId,
      scheduleId: update.scheduleId,
      position: update.position,
      expectedFlowVersion: update.expectedFlowVersion,
      expectedVersion: baseline.version,
    };
    result.entities = result.entities.filter((entry) => entry.kind === "flow");
    result.deleted = [
      { kind: "occurrence-change", id: baseline.id, version: 2 },
    ];
    expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(true);
    for (const removed of [
      { id: id(71), version: 2 },
      { id: baseline.id, version: 1 },
    ]) {
      result.deleted = [{ kind: "occurrence-change", ...removed }];
      expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(false);
    }
    expect(matchesOccurrenceReceipt(command, result, null)).toBe(false);
    expect(matchesOccurrenceReceipt(command, fixture().result, baseline)).toBe(
      false,
    );
    expect(matchesOccurrenceReceipt(fixture().command, result, baseline)).toBe(
      false,
    );
  });

  it("refuses invalid inputs, mismatched requests and missing or mismatched pinned baselines", () => {
    const { command, result, baseline } = fixture();
    for (const invalid of [null, undefined, {}, { unexpected: true }]) {
      expect(matchesOccurrenceReceipt(invalid, result, baseline)).toBe(false);
      expect(matchesOccurrenceReceipt(command, invalid, baseline)).toBe(false);
      expect(matchesOccurrenceReceipt(command, result, invalid)).toBe(false);
    }
    expect(
      matchesOccurrenceReceipt(
        command,
        { ...result, requestId: id(91) },
        baseline,
      ),
    ).toBe(false);
    for (const patch of [
      { budgetId: id(21) },
      { flowId: id(8) },
      { scheduleId: id(9) },
      { position: 2 },
      { version: 2 },
    ])
      expect(
        matchesOccurrenceReceipt(command, result, { ...baseline, ...patch }),
      ).toBe(false);
    for (const patch of [
      { expectedFlowVersion: Number.MAX_SAFE_INTEGER },
      { expectedVersion: Number.MAX_SAFE_INTEGER },
    ])
      expect(
        matchesOccurrenceReceipt({ ...command, ...patch }, result, baseline),
      ).toBe(false);
  });

  it("correlates flow identity, budget and version even when a foreign result is structurally valid", () => {
    for (const field of ["id", "budgetId", "version"] as const) {
      const { command, result, baseline } = fixture();
      const flow = result.entities.find(
        (entry) => entry.kind === "flow",
      )!.entity;
      const change = result.entities.find(
        (entry) => entry.kind === "occurrence-change",
      )!.entity;
      if (field === "id") {
        flow.id = id(8);
        flow.schedules[0]!.flowId = id(8);
        change.flowId = id(8);
      } else if (field === "budgetId") {
        flow.budgetId = id(21);
        flow.schedules[0]!.budgetId = id(21);
        change.budgetId = id(21);
      } else flow.version = 3;
      expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(false);
    }
  });

  it("binds the customization schedule, position, identity and next version", () => {
    for (const patch of [
      { position: 2 },
      { id: id(71) },
      { version: 3 },
      { scheduleId: id(9) },
    ]) {
      const { command, result, baseline, saved } = fixture();
      const flow = result.entities.find(
        (entry) => entry.kind === "flow",
      )!.entity;
      flow.schedules.push({ ...flow.schedules[0]!, id: id(9) });
      result.entities[1] = {
        kind: "occurrence-change",
        entity: { ...saved, ...patch },
      };
      expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(false);
    }
  });

  it("accepts unordered committed account effects without recomputing balances", () => {
    const { source, command, result, baseline } = fixture();
    result.entities.reverse();
    result.entities.unshift({
      kind: "account",
      entity: { ...source.accounts[0]!, balance: 900, version: 2 },
    });
    expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(true);
    result.entities.push(result.entities[0]!);
    expect(matchesOccurrenceReceipt(command, result, baseline)).toBe(false);
  });
});
