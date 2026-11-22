import { occurrenceMutationIntent } from "../src/occurrence-intent.js";
import { occurrenceMutationResultSchema } from "../src/occurrence-changes.js";
import { describe, expect, it } from "vitest";
import { createReportView } from "../src/report-view.js";
import { snapshot, history, metadata } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";
import { defaultHistoryCategoryColor } from "../src/category-color.js";

const range = { start: "2025-12-01", end: "2026-01-31" };
function view() {
  return { data: snapshot(), committed: [], pending: [] };
}

describe("coherent report display rows", () => {
  it("keeps current customization, category hierarchy and transfer labels without changing projection amounts", () => {
    const input = view();
    input.data.accounts.push({
      ...input.data.accounts[0]!,
      id: id(5),
      name: "Destination",
      type: "savings",
    });
    input.data.categories[0]!.type = "transfer";
    input.data.categories.push({
      ...input.data.categories[0]!,
      id: id(6),
      name: "Child",
      parentId: id(4),
      iconName: "child-icon",
    });
    input.data.flows[0]!.categoryId = id(6);
    input.data.flows[0]!.transferToAccountId = id(5);
    input.data.changes.push({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      name: "One event",
      description: "Recorded description",
      amount: 120,
    });
    const result = createReportView(freeze(input), range, "en-US", false);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      kind: "occurrence",
      name: "One event",
      description: "Recorded description",
      amount: -120,
      category: { name: "Child", parent: { id: id(4) } },
      transfer: { id: id(5), name: "Destination", type: "savings" },
    });
    expect(result.rows[1]).toMatchObject({
      name: "Synthetic current",
      description: null,
    });
    expect(result.readRevision).toBe(7);
    expect(result.latestRevision).toBe(7);
  });

  it.each(["resolved", "deleted"] as const)(
    "uses frozen %s archive labels, hierarchy and palette despite renamed current definitions",
    (status) => {
      const input = view();
      const archived = history();
      archived.status = status;
      archived.categorySnapshot.parent = {
        id: id(8),
        name: "Recorded parent",
        iconName: "old-parent",
      };
      archived.categorySnapshot.paletteIndex = 7;
      archived.categorySnapshot.iconName = "old-category";
      input.data.history.push(archived);
      input.data.flows[0]!.schedules[0]!.resolvedPositions =
        status === "resolved" ? [1] : [];
      input.data.flows[0]!.schedules[0]!.deletedPositions =
        status === "deleted" ? [1] : [];
      input.data.accounts[0]!.name = "Current account renamed";
      input.data.categories[0]!.name = "Current category renamed";
      const result = createReportView(freeze(input), range, "es-MX", true);
      expect(result.rows).toHaveLength(2);
      const row = result.rows[0]!;
      expect(row).toMatchObject({
        kind: "history",
        key: `${id(2)}:1`,
        name: archived.name,
        description: null,
        amount: -75,
        account: archived.accountSnapshot,
        category: archived.categorySnapshot,
        transfer: null,
        color: defaultHistoryCategoryColor(archived.categorySnapshot, true),
      });
      if (row.kind !== "history") throw new Error("Expected archived row");
      expect(row.history).toEqual(archived);
      expect(Object.isFrozen(row.history.categorySnapshot.parent)).toBe(true);
      expect(Object.isFrozen(result.rows)).toBe(true);
    },
  );

  it("retains orphaned archived identities when a distinct current category has the same name and type", () => {
    const input = view();
    const archived = {
      ...history(),
      accountId: null,
      categoryId: null,
      flowId: null,
      scheduleId: id(77),
      scheduleSnapshot: { ...history().scheduleSnapshot, id: id(77) },
    };
    input.data.categories[0]!.name = archived.categorySnapshot.name;
    archived.categorySnapshot = { ...archived.categorySnapshot, id: id(78) };
    input.data.history.push(archived);
    const row = createReportView(freeze(input), range, "en-US", false).rows[0]!;
    expect(row).toMatchObject({
      kind: "history",
      category: { id: id(78) },
      history: { accountId: null, categoryId: null, flowId: null },
    });
    expect(row.account).toEqual(archived.accountSnapshot);
  });

  it("retains archived transfer destination labels independently of current account names", () => {
    const input = view();
    const archived = history();
    archived.categorySnapshot.type = "transfer";
    archived.transferSnapshot = {
      ...archived.accountSnapshot,
      id: id(5),
      name: "Recorded destination",
      type: "savings",
    };
    archived.transferToAccountId = null;
    input.data.history.push(archived);
    input.data.accounts.push({
      ...input.data.accounts[0]!,
      id: id(5),
      name: "Later account",
    });
    const row = createReportView(freeze(input), range, "en-US", false).rows[0]!;
    expect(row.transfer).toEqual(archived.transferSnapshot);
  });

  it("keeps committed account labels and drops drafts invalidated by the shared owner", () => {
    const input = view();
    input.data.permission = "owner";
    const receipt = occurrenceMutationResultSchema.parse({
      requestId: id(91),
      scopeRevision: 8,
      entities: [
        { kind: "flow", entity: { ...input.data.flows[0]!, version: 2 } },
        {
          kind: "account",
          entity: {
            ...input.data.accounts[0]!,
            name: "Committed account",
            version: 2,
          },
        },
      ],
      deleted: [{ kind: "occurrence-change", id: id(70), version: 2 }],
    });
    const intent = occurrenceMutationIntent(
      {
        command: "occurrence.update",
        requestId: id(92),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: null,
        patch: {
          name: { operation: "set", value: "Pending event" },
          amount: { operation: "set", value: 250 },
        },
      },
      null,
    );
    const result = createReportView(
      freeze({
        ...input,
        committed: [receipt],
        pending: [{ command: intent, status: "saving" as const }],
      }),
      range,
      "en-US",
      false,
    );
    expect(result.rows[0]).toMatchObject({
      kind: "occurrence",
      name: "Synthetic current",
      amount: -100,
      account: { name: "Committed account" },
    });
    expect(result.readRevision).toBe(7);
    expect(result.latestRevision).toBe(8);
    expect(input.data.accounts[0]!.name).toBe("Synthetic current");
  });

  it("presents valid calculation-only draft names and amounts without altering source rows", () => {
    const input = view();
    input.data.permission = "owner";
    const intent = occurrenceMutationIntent(
      {
        command: "occurrence.update",
        requestId: id(92),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: null,
        patch: {
          name: { operation: "set", value: "Pending event" },
          amount: { operation: "set", value: 250 },
        },
      },
      null,
    );
    const result = createReportView(
      freeze({
        ...input,
        pending: [{ command: intent, status: "saving" as const }],
      }),
      range,
      "en-US",
      false,
    );
    expect(result.rows[0]).toMatchObject({
      kind: "occurrence",
      name: "Pending event",
      amount: -250,
    });
    expect(input.data.changes).toEqual([]);
  });

  it("propagates invalid ranges, duplicate identities and missing current references", () => {
    expect(() =>
      createReportView(
        view(),
        { start: "2026-02-01", end: "2026-01-01" },
        "en-US",
        false,
      ),
    ).toThrow();
    const duplicate = view();
    duplicate.data.accounts.push({ ...duplicate.data.accounts[0]! });
    expect(() => createReportView(duplicate, range, "en-US", false)).toThrow();
    const missing = view();
    missing.data.flows[0]!.categoryId = id(99);
    expect(() => createReportView(missing, range, "en-US", false)).toThrow(
      "missing_reference",
    );
  });

  it("handles empty projections and refuses malformed parent hierarchies through shared validation", () => {
    const input = view();
    expect(
      createReportView(
        input,
        { start: "2024-01-01", end: "2024-01-31" },
        "en-US",
        false,
      ).rows,
    ).toEqual([]);
    input.data.categories[0]!.parentId = id(99);
    expect(() => createReportView(input, range, "en-US", false)).toThrow(
      "invalid_input",
    );
  });
});
