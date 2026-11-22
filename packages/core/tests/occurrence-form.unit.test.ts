import { describe, expect, it } from "vitest";
import {
  occurrenceFormBaseline,
  initialOccurrenceForm,
  occurrenceFormInput,
  occurrenceFormDirty,
  occurrenceFormCommand,
  occurrenceFormReset,
} from "../src/occurrence-form.js";
import { precedingSortRank } from "../src/order.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import type { OccurrenceChangeEntity } from "../src/occurrence-changes.js";
import {
  snapshot,
  metadata,
  history,
  payment,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const target = {
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  dueDate: "2026-01-01",
};
function setup(patch?: Partial<OccurrenceChangeEntity>) {
  const data = snapshot();
  data.accounts.push({ ...data.accounts[0]!, id: id(5) });
  if (patch)
    data.changes.push({
      ...metadata,
      id: id(40),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      ...patch,
    });
  const baseline = occurrenceFormBaseline(data, target);
  const draft = initialOccurrenceForm(baseline, "USD", "en-US");
  const read = (value = draft) =>
    occurrenceFormInput(
      value,
      baseline,
      data.accounts,
      data.categories,
      "USD",
      "en-US",
    );
  const order = {
    budgetId: data.budgetId,
    occurrences: projectBudgetOccurrences(data, {
      from: null,
      until: "2026-03-01",
      locale: "en-US",
    }).openOccurrences,
  };
  const save = (
    value = draft,
    peers: Parameters<typeof occurrenceFormCommand>[3] = order,
  ) => occurrenceFormCommand(id(100), baseline, read(value)!, peers);
  return { data, baseline, draft, read, order, save };
}
const patchOf = (value: ReturnType<ReturnType<typeof setup>["save"]>) => {
  if (value?.command !== "occurrence.update")
    throw new Error("Expected an occurrence update");
  return value.patch;
};

describe("pinned occurrence editor baseline", () => {
  it("detaches the exact complete read, including schedule children and an existing change", () => {
    const data = setup({ name: "Pinned", amount: 0 }).data;
    const frozen = freeze(structuredClone(data));
    const baseline = occurrenceFormBaseline(data, target);
    expect(occurrenceFormBaseline(frozen, target)).toEqual(baseline);
    expect(baseline.flow).not.toBe(data.flows[0]);
    expect(baseline.change).not.toBe(data.changes[0]);
    expect(baseline.scopeRevision).toBe(7);
    expect(baseline.change?.id).toBe(id(40));
    expect(baseline.schedule).toBe(baseline.flow.schedules[0]);
    for (const item of [
      baseline,
      baseline.flow,
      baseline.flow.schedules,
      baseline.schedule,
      baseline.schedule.monthDays,
      baseline.change,
    ])
      expect(Object.isFrozen(item)).toBe(true);
    data.flows[0]!.name = "Later refresh";
    data.changes[0]!.amount = 500;
    expect(initialOccurrenceForm(baseline, "USD", "en-US")).toMatchObject({
      name: "Pinned",
      amountText: "$0.00",
    });
    expect(baseline.flow.name).toBe("Synthetic current");
  });
  it.each([
    { budgetId: id(99) },
    { flowId: id(99) },
    { scheduleId: id(99) },
    { position: 2 },
    { dueDate: "2026-01-02" },
    { dueDate: "2025-12-31" },
  ])("rejects missing, foreign or stale identities: %j", (patch) => {
    expect(() =>
      occurrenceFormBaseline(snapshot(), { ...target, ...patch }),
    ).toThrow();
  });
  it("rejects malformed snapshots and targets", () => {
    expect(() => occurrenceFormBaseline({}, target)).toThrow();
    expect(() =>
      occurrenceFormBaseline(snapshot(), { ...target, position: 0 }),
    ).toThrow();
    expect(() =>
      occurrenceFormBaseline(snapshot(), { ...target, ignored: true }),
    ).toThrow();
  });
  it.each(["resolved", "deleted", "archived"] as const)(
    "refuses a closed %s position",
    (kind) => {
      const data = snapshot();
      const archived = history();
      if (kind === "deleted") archived.status = "deleted";
      data.history.push(archived);
      if (kind === "resolved")
        data.flows[0]!.schedules[0]!.resolvedPositions.push(1);
      if (kind === "deleted")
        data.flows[0]!.schedules[0]!.deletedPositions.push(1);
      expect(() => occurrenceFormBaseline(data, target)).toThrow(
        "invalid_input",
      );
    },
  );
  it("supports the first calendar date and both clipped month-end positions", () => {
    const data = snapshot();
    Object.assign(data.flows[0]!.schedules[0]!, { startDate: "0001-01-01" });
    expect(
      occurrenceFormBaseline(data, { ...target, dueDate: "0001-01-01" })
        .position,
    ).toBe(1);
    Object.assign(data.flows[0]!.schedules[0]!, {
      startDate: "2026-02-01",
      monthDays: [30, 31],
    });
    for (const position of [1, 2])
      expect(
        occurrenceFormBaseline(data, {
          ...target,
          dueDate: "2026-02-28",
          position,
        }).position,
      ).toBe(position);
    expect(() =>
      occurrenceFormBaseline(data, { ...target, dueDate: "2026-02-27" }),
    ).toThrow("invalid_input");
  });
});

describe("occurrence editor drafts and current references", () => {
  it("uses planned amounts independently of applied payments and detects draft changes", () => {
    const data = snapshot();
    data.openTransactions.push(payment(80, { amount: 999 }));
    const baseline = occurrenceFormBaseline(data, target);
    const draft = initialOccurrenceForm(baseline, "USD", "es-ES");
    expect(draft.amountText).toContain("1,00");
    expect(
      occurrenceFormInput(
        draft,
        baseline,
        data.accounts,
        data.categories,
        "USD",
        "es-ES",
      )?.amount,
    ).toBe(100);
    expect(occurrenceFormDirty(draft, { ...draft })).toBe(false);
    expect(occurrenceFormDirty(draft, { ...draft, name: "Changed" })).toBe(
      true,
    );
    expect(occurrenceFormReset(id(100), baseline)).toBeNull();
  });
  it("retains empty, zero and null overrides, pending status and payment date", () => {
    const { baseline } = setup({
      name: "Override",
      description: null,
      amount: 0,
      transferToAccountId: null,
      status: "pending",
      payOnDate: "2026-01-03",
    });
    expect(initialOccurrenceForm(baseline, "USD", "en-US")).toEqual({
      name: "Override",
      description: "",
      accountId: id(3),
      transferToAccountId: null,
      amountText: "$0.00",
      status: "pending",
      payOnDate: "2026-01-03",
    });
    const data = snapshot();
    data.flows[0]!.description = "Original";
    data.flows[0]!.transferToAccountId = id(5);
    data.changes.push({
      ...metadata,
      id: id(40),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      description: null,
      transferToAccountId: null,
    });
    expect(
      initialOccurrenceForm(
        occurrenceFormBaseline(data, target),
        "USD",
        "en-US",
      ),
    ).toMatchObject({ description: "", transferToAccountId: null });
  });
  it.each([
    { name: " " },
    { name: "\0" },
    { description: "x".repeat(1001) },
    { amountText: "invalid" },
    { amountText: "-1" },
    { amountText: "90071992547410" },
    { amountText: "1.001" },
    { accountId: null },
    { accountId: id(99) },
    { transferToAccountId: id(5) },
    { payOnDate: "2026-02-30" },
  ])("rejects invalid form fields: %j", (fields) => {
    const { draft, read } = setup();
    expect(read({ ...draft, ...fields })).toBeNull();
  });
  it("rejects extra/category fields and foreign or removed current references", () => {
    const { data, baseline, draft, read } = setup();
    expect(read({ ...draft, categoryId: id(9) } as never)).toBeNull();
    expect(
      occurrenceFormInput(draft, baseline, data.accounts, [], "USD", "en-US"),
    ).toBeNull();
    expect(
      occurrenceFormInput(
        draft,
        baseline,
        data.accounts,
        [{ ...data.categories[0]!, budgetId: id(99) }],
        "USD",
        "en-US",
      ),
    ).toBeNull();
    expect(
      occurrenceFormInput(
        draft,
        baseline,
        [{ ...data.accounts[0]!, budgetId: id(99) }],
        data.categories,
        "USD",
        "en-US",
      ),
    ).toBeNull();
  });
  it("uses the locked effective category and requires distinct live transfer accounts", () => {
    const { data } = setup();
    data.changes.push({
      ...metadata,
      id: id(40),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      categoryId: id(8),
    });
    data.categories.push({
      ...data.categories[0]!,
      id: id(8),
      type: "transfer",
    });
    const baseline = occurrenceFormBaseline(data, target);
    const draft = initialOccurrenceForm(baseline, "USD", "en-US");
    const read = (destination: string | null) =>
      occurrenceFormInput(
        { ...draft, transferToAccountId: destination },
        baseline,
        data.accounts,
        data.categories,
        "USD",
        "en-US",
      );
    expect(read(id(5))?.transferToAccountId).toBe(id(5));
    expect(read(id(3))).toBeNull();
    expect(read(null)).toBeNull();
    expect(read(id(99))).toBeNull();
    expect(read(id(5))?.name).toBe("Synthetic current");
  });
  it("normalizes name, description and equivalent localized money without touching caller drafts", () => {
    const { read, draft } = setup();
    const value = freeze({
      ...draft,
      name: "  Changed  ",
      description: "  Detail  ",
      amountText: "1",
    });
    expect(read(value)).toMatchObject({
      name: "Changed",
      description: "Detail",
      amount: 100,
    });
    expect(value.name).toBe("  Changed  ");
  });
});

describe("minimal occurrence commands", () => {
  it("returns no write for a clean form, including a retained non-default override", () => {
    expect(setup().save()).toBeNull();
    expect(
      setup({
        name: "Changed",
        amount: 50,
        description: "Detail",
        accountId: id(5),
        status: "pending",
        sortOrder: "0.1",
        payOnDate: "2026-01-02",
        paidDate: "2026-01-02",
      }).save(),
    ).toBeNull();
  });
  it("sets changed values and captures exact original versions without category or payments", () => {
    const { baseline, draft, save } = setup();
    expect(
      save({
        ...draft,
        name: "  Changed ",
        description: " Detail ",
        amountText: "0",
        accountId: id(5),
        status: "pending",
      }),
    ).toEqual({
      command: "occurrence.update",
      requestId: id(100),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: null,
      patch: {
        name: { operation: "set", value: "Changed" },
        description: { operation: "set", value: "Detail" },
        amount: { operation: "set", value: 0 },
        accountId: { operation: "set", value: id(5) },
        status: { operation: "set", value: "pending" },
      },
    });
    expect(baseline.change).toBeNull();
  });
  it("inherits reverted fields, removes paid-date when scheduled and preserves unrelated rank/category", () => {
    const { draft, save } = setup({
      name: "Override",
      amount: 20,
      accountId: id(5),
      status: "pending",
      paidDate: null,
      sortOrder: "0.25",
    });
    expect(
      patchOf(
        save({
          ...draft,
          name: "Synthetic current",
          amountText: "$1.00",
          accountId: id(3),
          status: "scheduled",
        }),
      ),
    ).toEqual({
      name: { operation: "inherit" },
      amount: { operation: "inherit" },
      accountId: { operation: "inherit" },
      status: { operation: "inherit" },
      paidDate: { operation: "inherit" },
    });
  });
  it("removes redundant overrides and distinguishes clearing descriptions from inheritance", () => {
    const redundant = setup({
      name: "Synthetic current",
      description: null,
      amount: 100,
      accountId: id(3),
      transferToAccountId: null,
      status: "scheduled",
    });
    expect(Object.values(patchOf(redundant.save()))).toEqual(
      Array(6).fill({ operation: "inherit" }),
    );
    const changed = setup({ description: "Override" });
    expect(
      patchOf(changed.save({ ...changed.draft, description: "" })),
    ).toEqual({ description: { operation: "set", value: "" } });
  });
  it("preserves or replaces transfer overrides without conflating explicit null", () => {
    const { data } = setup();
    data.categories[0]!.type = "transfer";
    data.flows[0]!.transferToAccountId = id(5);
    data.accounts.push({ ...data.accounts[0]!, id: id(6) });
    const baseline = occurrenceFormBaseline(data, target);
    const draft = initialOccurrenceForm(baseline, "USD", "en-US");
    const fields = occurrenceFormInput(
      { ...draft, transferToAccountId: id(6) },
      baseline,
      data.accounts,
      data.categories,
      "USD",
      "en-US",
    )!;
    expect(
      patchOf(
        occurrenceFormCommand(id(100), baseline, fields, {
          budgetId: id(20),
          occurrences: [],
        }),
      ),
    ).toEqual({ transferToAccountId: { operation: "set", value: id(6) } });
  });
  it("keeps an explicit null destination when its locked category differs from the flow", () => {
    const data = snapshot();
    data.categories.push({
      ...data.categories[0]!,
      id: id(8),
      type: "transfer",
    });
    data.accounts.push({ ...data.accounts[0]!, id: id(5) });
    data.flows[0]!.categoryId = id(8);
    data.flows[0]!.transferToAccountId = id(5);
    data.changes.push({
      ...metadata,
      id: id(40),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      categoryId: id(4),
      transferToAccountId: null,
    });
    const baseline = occurrenceFormBaseline(data, target);
    const draft = initialOccurrenceForm(baseline, "USD", "en-US");
    const fields = occurrenceFormInput(
      { ...draft, name: "Changed" },
      baseline,
      data.accounts,
      data.categories,
      "USD",
      "en-US",
    )!;
    expect(
      patchOf(
        occurrenceFormCommand(id(100), baseline, fields, {
          budgetId: id(20),
          occurrences: [],
        }),
      ),
    ).toEqual({ name: { operation: "set", value: "Changed" } });
    expect(baseline.change?.transferToAccountId).toBeNull();
  });
  it("rejects foreign ordering context and malformed normalized inputs", () => {
    const { baseline, read, order } = setup();
    expect(() =>
      occurrenceFormCommand(id(100), baseline, read()!, {
        ...order,
        budgetId: id(99),
      }),
    ).toThrow("invalid_input");
    expect(() =>
      occurrenceFormCommand(
        id(100),
        baseline,
        { ...read()!, amount: -1 },
        order,
      ),
    ).toThrow();
  });
  it("resets only an existing pinned identity with original versions", () => {
    const { baseline } = setup({ version: 3 });
    expect(occurrenceFormReset(id(100), baseline)).toEqual({
      command: "occurrence.reset",
      requestId: id(100),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: 3,
    });
  });
});

describe("payment date placement", () => {
  it("uses the first exact rank and excludes this identity, other dates and closed events", () => {
    const { draft, order, save } = setup();
    const peer = order.occurrences.find(
      (row) => row.payOnDate === "2026-02-01",
    )!;
    expect(peer.position).toBe(3);
    const rows = [
      { ...peer, sortOrder: "9007199254740993.000000000000000001" },
      {
        ...peer,
        position: 5,
        sortOrder: "9007199254740992.000000000000000001",
      },
      { ...peer, position: 1, sortOrder: "-999" },
      { ...peer, position: 6, payOnDate: "2026-03-01", sortOrder: "-999" },
      { ...peer, position: 7, status: "resolved" as const, sortOrder: "-999" },
      { ...peer, position: 8, status: "deleted" as const, sortOrder: "-999" },
    ];
    expect(
      patchOf(
        save(
          { ...draft, payOnDate: "2026-02-01" },
          { ...order, occurrences: rows },
        ),
      ),
    ).toEqual({
      payOnDate: { operation: "set", value: "2026-02-01" },
      sortOrder: {
        operation: "set",
        value: "9007199254740991.500000000000000001",
      },
    });
  });
  it("retains distinct flow/schedule/position peers and handles zero and negative ranks", () => {
    const { draft, order, save } = setup();
    const peer = order.occurrences[0]!;
    for (const row of [
      { ...peer, flowId: id(99) },
      { ...peer, scheduleId: id(99) },
      { ...peer, position: 9 },
    ]) {
      const command = save(
        { ...draft, payOnDate: "2026-01-02" },
        {
          ...order,
          occurrences: [{ ...row, payOnDate: "2026-01-02", sortOrder: "0" }],
        },
      );
      expect(patchOf(command).sortOrder).toEqual({
        operation: "set",
        value: "-0.5",
      });
    }
    expect(precedingSortRank("-0.75")).toBe("-1.25");
  });
  it("inherits the base rank on an empty date, removing only an existing override", () => {
    for (const sortOrder of [undefined, "0.2"]) {
      const { draft, save } = setup(
        sortOrder === undefined ? undefined : { sortOrder },
      );
      expect(patchOf(save({ ...draft, payOnDate: "2026-01-02" }))).toEqual({
        payOnDate: { operation: "set", value: "2026-01-02" },
        ...(sortOrder === undefined
          ? {}
          : { sortOrder: { operation: "inherit" } }),
      });
    }
  });
  it("reverting the due date removes a changed rank and keeps an already matching rank", () => {
    for (const sortOrder of [undefined, "1", "0.2"]) {
      const { draft, save } = setup({
        payOnDate: "2026-01-02",
        ...(sortOrder === undefined ? {} : { sortOrder }),
      });
      expect(patchOf(save({ ...draft, payOnDate: target.dueDate }))).toEqual({
        payOnDate: { operation: "inherit" },
        ...(sortOrder === "0.2" ? { sortOrder: { operation: "inherit" } } : {}),
      });
    }
  });
  it("refuses malformed or unrepresentable ranks rather than rounding or using floating point", () => {
    expect(() => precedingSortRank("invalid")).toThrow();
    expect(() => precedingSortRank("-" + "9".repeat(79))).toThrow(
      "excess_precision",
    );
    expect(precedingSortRank("0." + "0".repeat(59) + "1")).toBe(
      "-0." + "4" + "9".repeat(59),
    );
  });
});
