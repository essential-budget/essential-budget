import { describe, expect, it } from "vitest";
import {
  initialTransactionEditor,
  applyTransactionEditorDraft,
  removeTransactionEditorRow,
  transactionEditorOperations,
  transactionEditorTotal,
  transactionEditorDuplicateCount,
  rebaseTransactionEditor,
} from "../src/transaction-editor.js";
import { initialTransactionForm } from "../src/transaction-form.js";
import { payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const original = () =>
  payment(80, { amount: 25, description: "  Original text  " });
const existing = { kind: "existing", transactionId: id(80) };
const created = { kind: "new", operationId: id(900) };
const draft = () => initialTransactionForm(original(), "USD", "en-US");
const apply = (rows: unknown, target: unknown, input: unknown) =>
  applyTransactionEditorDraft(rows, target, input, "USD", "en-US");
const rows = () => initialTransactionEditor([original()]);

describe("staged transaction rows and explicit operations", () => {
  it("warns for matching date and amount without including the edited row or blocking equal payments", () => {
    const originals = [
      original(),
      payment(81, { amount: 25, description: "Different text" }),
      payment(82, { amount: 25, date: "2026-01-02" }),
      payment(83, { amount: 30 }),
    ];
    const initial = initialTransactionEditor(originals);
    expect(
      transactionEditorDuplicateCount(
        initial,
        created,
        draft(),
        "USD",
        "en-US",
      ),
    ).toBe(2);
    expect(
      transactionEditorDuplicateCount(
        initial,
        existing,
        draft(),
        "USD",
        "en-US",
      ),
    ).toBe(1);
    const staged = apply(initial, created, draft());
    expect(
      transactionEditorDuplicateCount(staged, created, draft(), "USD", "en-US"),
    ).toBe(2);
    expect(transactionEditorOperations(originals, staged)).toHaveLength(1);
    expect(
      transactionEditorDuplicateCount([], created, draft(), "USD", "en-US"),
    ).toBe(0);
    expect(
      transactionEditorDuplicateCount(
        initial,
        created,
        { ...draft(), amountText: "invalid" },
        "USD",
        "en-US",
      ),
    ).toBe(0);
  });
  it("detaches actual originals and never labels local new values as persisted payments", () => {
    const source = freeze([original()]);
    const initial = initialTransactionEditor(source);
    expect(initial).toEqual([
      {
        kind: "existing",
        original: original(),
        value: {
          date: "2026-01-01",
          amount: 25,
          description: "  Original text  ",
        },
      },
    ]);
    expect(initial[0]).not.toHaveProperty("operationId");
    expect(transactionEditorOperations(source, initial)).toEqual([]);
    const staged = apply(freeze(initial), created, {
      ...draft(),
      description: "  New text  ",
    });
    expect(staged[0]).toEqual({
      kind: "new",
      operationId: id(900),
      value: { date: "2026-01-01", amount: 25, description: "New text" },
    });
    expect(staged[0]).not.toHaveProperty("id");
    expect(staged[0]).not.toHaveProperty("original");
    expect(source).toEqual([original()]);
    expect(initial).toHaveLength(1);
  });
  it("replaces repeated new capture under one operation identity and removes unsaved work without a deletion", () => {
    const initial = rows();
    const first = apply(initial, created, { ...draft(), description: "" });
    const repeated = apply(first, created, {
      ...draft(),
      amountText: "0.40",
      description: "",
    });
    expect(repeated).toHaveLength(2);
    expect(transactionEditorOperations([original()], repeated)).toEqual([
      {
        operation: "create",
        operationId: id(900),
        input: { date: "2026-01-01", amount: 40, description: null },
      },
    ]);
    const removed = removeTransactionEditorRow(freeze(repeated), created);
    expect(removed).toEqual(initial);
    expect(transactionEditorOperations([original()], removed)).toEqual([]);
  });
  it.each([null, "", "  Original whitespace  "])(
    "preserves untouched description %j during an amount edit",
    (description) => {
      const source = payment(80, { description });
      const initial = initialTransactionEditor([source]);
      const input = initialTransactionForm(source, "USD", "en-US");
      const staged = apply(initial, existing, { ...input, amountText: "0.40" });
      expect(staged[0]!.value.description).toBe(description);
      expect(transactionEditorOperations([source], staged)).toEqual([
        {
          operation: "update",
          operationId: id(80),
          transactionId: id(80),
          expectedVersion: 1,
          patch: { amount: 40 },
        },
      ]);
    },
  );
  it("stages only explicit date/text changes and preserves an earlier staged edit", () => {
    const first = apply(rows(), existing, {
      ...draft(),
      date: "2026-01-02",
      description: " Changed ",
    });
    const current = initialTransactionForm(first[0]!.value, "USD", "en-US");
    const second = apply(first, existing, { ...current, amountText: "0.40" });
    expect(transactionEditorOperations([original()], second)).toEqual([
      {
        operation: "update",
        operationId: id(80),
        transactionId: id(80),
        expectedVersion: 1,
        patch: { date: "2026-01-02", amount: 40, description: "Changed" },
      },
    ]);
    const cleared = apply(second, existing, {
      ...initialTransactionForm(second[0]!.value, "USD", "en-US"),
      description: "",
    });
    expect(transactionEditorOperations([original()], cleared)[0]).toMatchObject(
      { patch: { description: null } },
    );
  });
  it("keeps equivalent numeric text and an explicitly reverted draft free of operations", () => {
    expect(
      transactionEditorOperations(
        [original()],
        apply(rows(), existing, { ...draft(), amountText: "0.25" }),
      ),
    ).toEqual([]);
    const staged = apply(rows(), existing, { ...draft(), amountText: "0.40" });
    expect(
      transactionEditorOperations(
        [original()],
        apply(staged, existing, draft()),
      ),
    ).toEqual([]);
  });
  it("replaces an existing staged update with one exact original deletion", () => {
    const staged = apply(rows(), existing, { ...draft(), amountText: "0.40" });
    const removed = removeTransactionEditorRow(staged, existing);
    expect(transactionEditorOperations([original()], removed)).toEqual([
      {
        operation: "delete",
        operationId: id(80),
        transactionId: id(80),
        expectedVersion: 1,
      },
    ]);
  });
  it("edits one original without changing neighboring protected or staged new rows", () => {
    const originals = [original(), payment(81, { source: "receipt" })];
    const before = apply(initialTransactionEditor(originals), created, draft());
    const after = apply(freeze(before), existing, {
      ...draft(),
      amountText: "0.40",
    });
    expect(after[0]).toEqual(before[0]);
    expect(after[2]).toEqual(before[2]);
    expect(after[1]!.value.amount).toBe(40);
    expect(before[1]!.value.amount).toBe(25);
    expect(transactionEditorOperations(originals, after)).toEqual([
      {
        operation: "update",
        operationId: id(80),
        transactionId: id(80),
        expectedVersion: 1,
        patch: { amount: 40 },
      },
      {
        operation: "create",
        operationId: id(900),
        input: { date: "2026-01-01", amount: 25, description: "Original text" },
      },
    ]);
  });
  it.each([
    { source: "receipt" },
    { source: "bank-reconciled" },
    { sourceIdentity: id(99) },
    { receiptId: id(99) },
    { balanceState: "inert" },
    { balanceState: "deferred" },
    { version: Number.MAX_SAFE_INTEGER },
  ])(
    "retains protected inspection but refuses edits and omission %j",
    (patch) => {
      const source = { ...original(), ...patch };
      const initial = initialTransactionEditor([source]);
      expect(transactionEditorOperations([source], initial)).toEqual([]);
      expect(() =>
        apply(initial, existing, { ...draft(), amountText: "0.40" }),
      ).toThrow();
      expect(() => removeTransactionEditorRow(initial, existing)).toThrow();
      expect(() => transactionEditorOperations([source], [])).toThrow();
      const forged = initial.map((row) => ({
        ...row,
        value: { ...row.value, amount: 40 },
      }));
      expect(() => transactionEditorOperations([source], forged)).toThrow();
    },
  );
  it.each([
    { amountText: "" },
    { amountText: "0.00" },
    { amountText: "-1" },
    { amountText: "1.001" },
    { date: "2026-02-30" },
    { description: "\u0000" },
  ])("refuses invalid open draft input %j", (patch) => {
    expect(() => apply(rows(), created, { ...draft(), ...patch })).toThrow();
    expect(() => apply(rows(), existing, { ...draft(), ...patch })).toThrow();
  });
  it("refuses missing or mismatched row targets and repeated original identities", () => {
    expect(() => initialTransactionEditor([original(), original()])).toThrow();
    expect(() =>
      initialTransactionEditor([{ ...original(), historyId: id(99) }]),
    ).toThrow();
    expect(() =>
      apply(rows(), { ...existing, transactionId: id(99) }, draft()),
    ).toThrow();
    expect(() =>
      apply(rows(), { ...created, operationId: id(80) }, draft()),
    ).toThrow();
    const staged = apply(rows(), created, draft());
    expect(() =>
      apply(staged, { ...existing, transactionId: id(900) }, draft()),
    ).toThrow();
    expect(() =>
      removeTransactionEditorRow(staged, {
        ...existing,
        transactionId: id(900),
      }),
    ).toThrow();
    expect(() =>
      removeTransactionEditorRow(staged, { ...created, operationId: id(80) }),
    ).toThrow();
    expect(() =>
      removeTransactionEditorRow(staged, { ...created, operationId: id(99) }),
    ).toThrow();
    expect(() =>
      transactionEditorOperations([original()], [...staged, staged[0]]),
    ).toThrow();
  });
  it("binds full original identities and refuses operation collisions with removed originals", () => {
    const forged = rows();
    if (forged[0]!.kind === "existing")
      forged[0]!.original.description = "Forged";
    expect(() => transactionEditorOperations([original()], forged)).toThrow();
    expect(() =>
      transactionEditorOperations(
        [original()],
        initialTransactionEditor([payment(99)]),
      ),
    ).toThrow();
    const collided = apply([], { ...created, operationId: id(80) }, draft());
    expect(() => transactionEditorOperations([original()], collided)).toThrow();
  });
  it("refuses a forged zero-valued new row while preserving actual zero originals", () => {
    const forged = [
      {
        kind: "new",
        operationId: id(900),
        value: { date: "2026-01-01", amount: 0, description: null },
      },
    ];
    expect(() => transactionEditorTotal(forged)).toThrow();
    expect(() => transactionEditorOperations([], forged)).toThrow();
    expect(
      transactionEditorOperations(
        [payment(80, { amount: 0 })],
        initialTransactionEditor([payment(80, { amount: 0 })]),
      ),
    ).toEqual([]);
  });
  it("uses shared safe totals for applied/deferred originals and new rows while ignoring inert rows", () => {
    const initial = initialTransactionEditor([
      original(),
      payment(81, { amount: 10, balanceState: "deferred" }),
      payment(82, { amount: Number.MAX_SAFE_INTEGER, balanceState: "inert" }),
    ]);
    const staged = apply(initial, created, { ...draft(), amountText: "0.05" });
    expect(transactionEditorTotal(freeze(staged))).toBe(40);
    expect(transactionEditorTotal([])).toBe(0);
    expect(
      transactionEditorTotal(
        initialTransactionEditor([payment(80, { amount: 0 })]),
      ),
    ).toBe(0);
    expect(
      transactionEditorTotal(
        initialTransactionEditor([
          payment(80, { amount: Number.MAX_SAFE_INTEGER }),
        ]),
      ),
    ).toBe(Number.MAX_SAFE_INTEGER);
    expect(() =>
      transactionEditorTotal(
        initialTransactionEditor([
          payment(80, { amount: Number.MAX_SAFE_INTEGER }),
          payment(81, { amount: 1 }),
        ]),
      ),
    ).toThrow();
  });
});

describe("explicitly reviewed staged transaction rebasing", () => {
  it("retains current unedited fields and versions while reapplying only the reviewed patch", () => {
    const initial = [original()];
    const staged = apply(rows(), existing, { ...draft(), amountText: "0.40" });
    const current = [
      payment(80, {
        amount: 30,
        date: "2026-01-03",
        description: "Current description",
        version: 2,
      }),
      payment(81, { amount: 10 }),
    ];
    const rebased = rebaseTransactionEditor(
      freeze(initial),
      freeze(staged),
      freeze(current),
    );
    expect(rebased[0]!.value).toEqual({
      date: "2026-01-03",
      amount: 40,
      description: "Current description",
    });
    expect(transactionEditorOperations(current, rebased)).toEqual([
      {
        operation: "update",
        operationId: id(80),
        transactionId: id(80),
        expectedVersion: 2,
        patch: { amount: 40 },
      },
    ]);
    expect(current[0]!.amount).toBe(30);
    expect(staged[0]!.value.description).toBe("  Original text  ");
  });
  it("preserves creations, current new rows and exact deletion while omitting already-satisfied patches", () => {
    const initial = [original()];
    const staged = apply(
      removeTransactionEditorRow(rows(), existing),
      created,
      { ...draft(), description: "" },
    );
    const current = [payment(80, { version: 2 }), payment(81, { amount: 10 })];
    const rebased = rebaseTransactionEditor(initial, staged, current);
    expect(transactionEditorOperations(current, rebased)).toEqual([
      {
        operation: "delete",
        operationId: id(80),
        transactionId: id(80),
        expectedVersion: 2,
      },
      {
        operation: "create",
        operationId: id(900),
        input: { date: "2026-01-01", amount: 25, description: null },
      },
    ]);
    const changed = apply(rows(), existing, { ...draft(), amountText: "0.40" });
    const satisfied = [{ ...original(), amount: 40, version: 2 }];
    expect(
      transactionEditorOperations(
        satisfied,
        rebaseTransactionEditor(initial, changed, satisfied),
      ),
    ).toEqual([]);
    expect(rebaseTransactionEditor(initial, rows(), [payment(81)])).toEqual(
      initialTransactionEditor([payment(81)]),
    );
  });
  it.each([
    { current: [] },
    { current: [payment(80, { receiptId: id(99) })] },
    { current: [payment(80, { version: Number.MAX_SAFE_INTEGER })] },
  ])(
    "refuses missing or newly protected reviewed targets %j",
    ({ current }) => {
      const staged = apply(rows(), existing, {
        ...draft(),
        amountText: "0.40",
      });
      expect(() =>
        rebaseTransactionEditor([original()], staged, current),
      ).toThrow("version_conflict");
      expect(() => rebaseTransactionEditor([original()], [], current)).toThrow(
        "version_conflict",
      );
    },
  );
});
