import { describe, expect, it, vi } from "vitest";
import {
  occurrenceMutationIntent,
  occurrenceIntentCommand,
  occurrenceMutationIntentSchema,
  matchesOccurrenceIntent,
  preferenceKey,
} from "@essential-budget/core";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import { createBrowserFlowJournal } from "../src/flow-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { populatedOccurrenceSnapshot } from "./budget-occurrence-fixture.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { instance: "synthetic-project", user: "synthetic-user" };
function fixture() {
  const snapshot = populatedOccurrenceSnapshot();
  const flow = snapshot.flows[0]!;
  const baseline = snapshot.changes[0]!;
  const reset = {
    command: "occurrence.reset",
    requestId: id(900),
    budgetId: snapshot.budgetId,
    flowId: flow.id,
    scheduleId: baseline.scheduleId,
    position: baseline.position,
    expectedFlowVersion: flow.version,
    expectedVersion: baseline.version,
  };
  const intent = occurrenceMutationIntent(reset, baseline);
  const storage = memoryStorage();
  const open = () =>
    createBrowserOccurrenceJournal(storage, scope, snapshot.budgetId);
  return { snapshot, flow, baseline, intent, storage, open, journal: open() };
}

describe("durable occurrence journal", () => {
  it("preserves exact original intent across reload, another tab and a newer complete read", () => {
    const { snapshot, flow, baseline, intent, storage, open, journal } =
      fixture();
    journal.put(intent);
    journal.put(intent);
    const tab = open();
    const second = { ...intent, requestId: id(901) };
    tab.put(second);
    snapshot.changes = [];
    snapshot.flows[0]!.version += 1;
    expect(open().read()).toEqual([intent, second]);
    const saved = open().read()[0]!;
    expect(occurrenceIntentCommand(saved)).not.toHaveProperty("baseline");
    expect(
      matchesOccurrenceIntent(saved, {
        requestId: intent.requestId,
        scopeRevision: snapshot.scopeRevision + 1,
        entities: [
          {
            kind: "flow",
            entity: { ...flow, version: intent.expectedFlowVersion + 1 },
          },
        ],
        deleted: [
          {
            kind: "occurrence-change",
            id: baseline.id,
            version: baseline.version + 1,
          },
        ],
      }),
    ).toBe(true);
    expect(storage.key(0)).toBe(
      `essential-budget:occurrence-mutation:v1:${preferenceKey(scope)}:${snapshot.budgetId}:${intent.requestId}`,
    );
    tab.remove(intent.requestId);
    expect(journal.read()).toEqual([second]);
  });
  it("isolates budget, user, instance and financial command family", () => {
    const { snapshot, intent, storage, journal } = fixture();
    journal.put(intent);
    expect(
      createBrowserOccurrenceJournal(storage, scope, id(999)).read(),
    ).toEqual([]);
    expect(
      createBrowserOccurrenceJournal(
        storage,
        { ...scope, user: "another" },
        snapshot.budgetId,
      ).read(),
    ).toEqual([]);
    expect(
      createBrowserOccurrenceJournal(
        storage,
        { ...scope, instance: "another" },
        snapshot.budgetId,
      ).read(),
    ).toEqual([]);
    expect(
      createBrowserFlowJournal(storage, scope, snapshot.budgetId).read(),
    ).toEqual([]);
    expect(() =>
      createBrowserOccurrenceJournal(storage, scope, "invalid"),
    ).toThrow();
    expect(() => journal.remove("invalid")).toThrow();
  });
  it("refuses changed request reuse, foreign budgets and mismatched baseline before replacing storage", () => {
    const { intent, storage, journal } = fixture();
    journal.put(intent);
    const key = storage.key(0)!;
    const original = storage.getItem(key);
    expect(() =>
      journal.put({
        ...intent,
        baseline: { ...intent.baseline!, name: "Different original" },
      }),
    ).toThrow();
    expect(() =>
      journal.put({
        ...intent,
        budgetId: id(999),
        baseline: { ...intent.baseline!, budgetId: id(999) },
      }),
    ).toThrow();
    expect(() =>
      journal.put({
        ...intent,
        baseline: { ...intent.baseline!, version: 999 },
      }),
    ).toThrow();
    expect(storage.getItem(key)).toBe(original);
    expect(journal.read()).toEqual([intent]);
  });
  it("retains malformed, oversized, foreign, mismatched and baseline-less records for explicit recovery", () => {
    const { intent, journal, storage } = fixture();
    journal.put(intent);
    const key = storage.key(0)!;
    for (const raw of [
      "{",
      "{}",
      "é".repeat(4 * 1024 * 1024 + 1),
      JSON.stringify({ ...intent, requestId: id(999) }),
      JSON.stringify({
        ...intent,
        budgetId: id(999),
        baseline: { ...intent.baseline!, budgetId: id(999) },
      }),
      JSON.stringify({ ...intent, baseline: null }),
      JSON.stringify({
        ...intent,
        baseline: { ...intent.baseline!, version: 999 },
      }),
    ]) {
      storage.setItem(key, raw);
      expect(() => journal.read()).toThrow();
      expect(storage.getItem(key)).toBe(raw);
    }
  });
  it("handles disappearing tab records without clearing unrelated data", () => {
    const { intent, storage, journal } = fixture();
    journal.put(intent);
    storage.setItem("unrelated", "preserved");
    vi.spyOn(storage, "getItem").mockImplementation((key) =>
      key === "unrelated" ? "preserved" : null,
    );
    expect(journal.read()).toEqual([]);
    expect(storage.getItem("unrelated")).toBe("preserved");
  });
  it.each(["getItem", "setItem", "removeItem"] as const)(
    "propagates %s storage failures without discarding durable intent",
    (method) => {
      const { intent, storage, journal } = fixture();
      journal.put(intent);
      const key = storage.key(0)!;
      const original = storage.getItem(key);
      const fault = vi.spyOn(storage, method).mockImplementation(() => {
        throw new Error("Synthetic storage failure");
      });
      expect(() =>
        method === "removeItem"
          ? journal.remove(intent.requestId)
          : method === "setItem"
            ? journal.put({ ...intent, requestId: id(901) })
            : journal.read(),
      ).toThrow("Synthetic storage failure");
      fault.mockRestore();
      expect(storage.getItem(key)).toBe(original);
      expect(journal.read()).toEqual([intent]);
    },
  );
  it("round-trips new normalized overrides while retaining explicit baseline null", () => {
    const { intent, journal } = fixture();
    const create = occurrenceMutationIntent(
      {
        command: "occurrence.update",
        requestId: intent.requestId,
        budgetId: intent.budgetId,
        flowId: intent.flowId,
        scheduleId: intent.scheduleId,
        position: intent.position,
        expectedFlowVersion: intent.expectedFlowVersion,
        expectedVersion: null,
        patch: {
          name: { operation: "set", value: " Changed " },
          amount: { operation: "set", value: 0 },
        },
      },
      null,
    );
    journal.put(create);
    expect(journal.read()).toEqual([create]);
    expect(
      occurrenceMutationIntentSchema.parse(journal.read()[0]).baseline,
    ).toBeNull();
  });
});
