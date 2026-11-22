import { describe, expect, it } from "vitest";
import { matchesOccurrenceSaveReceipt } from "../src/occurrence-save-receipt.js";
import {
  command,
  create,
  update,
  remove,
  result,
  changeEntity,
} from "./occurrence-save-receipt-fixture.js";
import { freeze, id } from "./fixtures.js";

describe("atomic occurrence Save receipt correlation", () => {
  it("matches mixed frozen work and order-independent actual operations", () => {
    const input = freeze(command),
      saved = freeze(result());
    expect(matchesOccurrenceSaveReceipt(input, saved)).toBe(true);
    expect(
      matchesOccurrenceSaveReceipt(
        { ...input, transactions: [...input.transactions].reverse() },
        { ...saved, entities: [...saved.entities].reverse() },
      ),
    ).toBe(true);
    expect(input).toEqual(command);
    expect(saved).toEqual(result());
  });
  it("rejects malformed trust-boundary inputs", () => {
    expect(matchesOccurrenceSaveReceipt(null, result())).toBe(false);
    expect(matchesOccurrenceSaveReceipt(command, null)).toBe(false);
    expect(
      matchesOccurrenceSaveReceipt({ ...command, actorId: id(1) }, result()),
    ).toBe(false);
  });
  it.each([
    { requestId: id(999) },
    { budgetId: id(999) },
    { flowId: id(999) },
    { scheduleId: id(999) },
    { position: 2 },
    { expectedFlowVersion: 2 },
    { expectedFlowVersion: Number.MAX_SAFE_INTEGER },
  ])("rejects mismatched original target %j", (patch) => {
    expect(
      matchesOccurrenceSaveReceipt({ ...command, ...patch }, result()),
    ).toBe(false);
  });
  it.each(["resolvedPositions", "deletedPositions"] as const)(
    "refuses a closed %s occurrence",
    (field) => {
      const saved = result(),
        flow = saved.entities.find((row) => row.kind === "flow")!.entity;
      expect(
        matchesOccurrenceSaveReceipt(
          command,
          changeEntity(
            "flow",
            flow.id,
            {
              schedules: flow.schedules.map((row) => ({
                ...row,
                [field]: [1],
              })),
            },
            saved,
          ),
        ),
      ).toBe(false);
    },
  );
  it("requires each actual payment, tombstone and creation mapping exactly once", () => {
    for (const patch of [
      { transactions: [create, update] },
      { transactions: [create, remove] },
      { transactions: [update, remove] },
      { transactions: [{ ...create, operationId: id(904) }, update, remove] },
    ])
      expect(
        matchesOccurrenceSaveReceipt({ ...command, ...patch }, result()),
      ).toBe(false);
    expect(
      matchesOccurrenceSaveReceipt(
        command,
        changeEntity("transaction", id(81), { id: id(99) }),
      ),
    ).toBe(false);
  });
  it.each([
    { date: "2026-01-02" },
    { amount: 26 },
    { description: "Unexpected" },
    { updatedAt: "2026-01-02T12:00:00.000Z" },
  ])("requires exact created fields %j", (patch) => {
    expect(
      matchesOccurrenceSaveReceipt(
        command,
        changeEntity("transaction", id(80), patch),
      ),
    ).toBe(false);
  });
  it("correlates updated fields and exact deleted versions", () => {
    for (const patch of [{ version: 3 }, { amount: 41 }, { position: 2 }])
      expect(
        matchesOccurrenceSaveReceipt(
          command,
          changeEntity("transaction", id(81), patch),
        ),
      ).toBe(false);
    for (const patch of [{ id: id(99) }, { version: 3 }])
      expect(
        matchesOccurrenceSaveReceipt(command, {
          ...result(),
          deleted: [{ kind: "transaction", id: id(82), version: 2, ...patch }],
        }),
      ).toBe(false);
    expect(
      matchesOccurrenceSaveReceipt(
        {
          ...command,
          transactions: [
            create,
            { ...update, patch: { description: null } },
            remove,
          ],
        },
        changeEntity("transaction", id(81), { description: null }),
      ),
    ).toBe(true);
    expect(
      matchesOccurrenceSaveReceipt(
        {
          ...command,
          transactions: [
            create,
            { ...update, patch: { date: "2026-01-03", description: "" } },
            remove,
          ],
        },
        changeEntity("transaction", id(81), {
          date: "2026-01-03",
          description: "",
        }),
      ),
    ).toBe(true);
  });
  it.each([update, remove])(
    "refuses an exhausted original version %j",
    (operation) => {
      expect(
        matchesOccurrenceSaveReceipt(
          {
            ...command,
            transactions: command.transactions.map((row) =>
              row.operationId === operation.operationId
                ? { ...operation, expectedVersion: Number.MAX_SAFE_INTEGER }
                : row,
            ),
          },
          result(),
        ),
      ).toBe(false);
    },
  );
  it("accepts combined creations with zero final account effects", () => {
    const saved = result();
    saved.entities = saved.entities.filter(
      (row) => row.kind !== "account" && row.kind !== "occurrence-change",
    );
    expect(
      matchesOccurrenceSaveReceipt({ ...command, change: null }, saved),
    ).toBe(true);
  });
  it("refuses unrequested customization transitions", () => {
    expect(
      matchesOccurrenceSaveReceipt({ ...command, change: null }, result()),
    ).toBe(false);
    const saved = result();
    saved.entities = saved.entities.filter(
      (row) => row.kind !== "occurrence-change",
    );
    saved.deleted.push({ kind: "occurrence-change", id: id(70), version: 2 });
    expect(
      matchesOccurrenceSaveReceipt({ ...command, change: null }, saved),
    ).toBe(false);
  });
  it("matches reset alongside payments and refuses missing or wrong change tombstones", () => {
    const requested = {
      ...command,
      change: { operation: "reset", expectedVersion: 1 },
    };
    const saved = result();
    saved.entities = saved.entities.filter(
      (row) => row.kind !== "occurrence-change",
    );
    expect(matchesOccurrenceSaveReceipt(requested, saved)).toBe(false);
    saved.deleted.push({ kind: "occurrence-change", id: id(70), version: 2 });
    expect(matchesOccurrenceSaveReceipt(requested, saved)).toBe(true);
    expect(
      matchesOccurrenceSaveReceipt(
        { ...requested, change: { operation: "reset", expectedVersion: 2 } },
        saved,
      ),
    ).toBe(false);
    expect(
      matchesOccurrenceSaveReceipt(
        {
          ...requested,
          change: {
            operation: "reset",
            expectedVersion: Number.MAX_SAFE_INTEGER,
          },
        },
        saved,
      ),
    ).toBe(false);
  });
  it.each([
    { scheduleId: id(99) },
    { position: 2 },
    { version: 2 },
    { name: "Unexpected" },
  ])(
    "requires exact customization target/version/declared fields %j",
    (patch) => {
      expect(
        matchesOccurrenceSaveReceipt(
          command,
          changeEntity("occurrence-change", id(70), patch),
        ),
      ).toBe(false);
    },
  );
  it("matches explicit inheritance and null clearing without guessing untouched fields", () => {
    const requested = {
      ...command,
      change: {
        operation: "update",
        expectedVersion: 1,
        patch: {
          name: { operation: "inherit" },
          transferToAccountId: { operation: "set", value: null },
        },
      },
    };
    const saved = result();
    const row = saved.entities.find(
      (entry) => entry.kind === "occurrence-change",
    )!.entity;
    delete row.name;
    row.version = 2;
    row.transferToAccountId = null;
    expect(matchesOccurrenceSaveReceipt(requested, saved)).toBe(true);
    row.name = "Unexpected";
    expect(matchesOccurrenceSaveReceipt(requested, saved)).toBe(false);
  });
  it("accepts field-only work and refuses a missing customization", () => {
    const saved = result();
    saved.entities = saved.entities.filter(
      (row) => row.kind === "flow" || row.kind === "occurrence-change",
    );
    saved.created = [];
    saved.deleted = [];
    expect(
      matchesOccurrenceSaveReceipt({ ...command, transactions: [] }, saved),
    ).toBe(true);
    saved.entities = saved.entities.filter((row) => row.kind === "flow");
    expect(
      matchesOccurrenceSaveReceipt({ ...command, transactions: [] }, saved),
    ).toBe(false);
  });
  it("requires creation mappings even when replacement work has the same payment count", () => {
    expect(
      matchesOccurrenceSaveReceipt(
        {
          ...command,
          transactions: [
            {
              ...update,
              operationId: create.operationId,
              transactionId: id(80),
            },
            update,
            remove,
          ],
        },
        result(),
      ),
    ).toBe(false);
  });
  it("refuses a generated identity reused by an explicit original-row operation", () => {
    const saved = result();
    saved.entities = saved.entities.map((row) =>
      row.kind !== "transaction"
        ? row
        : {
            ...row,
            entity: {
              ...row.entity,
              id: row.entity.id === id(80) ? id(81) : id(99),
            },
          },
    );
    saved.created[0]!.transactionId = id(81);
    expect(matchesOccurrenceSaveReceipt(command, saved)).toBe(false);
  });
  it("does not accept another valid schedule on the same parent", () => {
    const saved = result();
    const parent = saved.entities.find((row) => row.kind === "flow")!.entity;
    parent.schedules.push({ ...parent.schedules[0]!, id: id(99) });
    expect(
      matchesOccurrenceSaveReceipt(
        command,
        changeEntity(
          "occurrence-change",
          id(70),
          { scheduleId: id(99) },
          saved,
        ),
      ),
    ).toBe(false);
    expect(
      matchesOccurrenceSaveReceipt(
        command,
        changeEntity("transaction", id(80), { scheduleId: id(99) }, saved),
      ),
    ).toBe(false);
  });
  it("accepts exact final safe flow, update, deletion and change versions", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const requested = {
      ...command,
      expectedFlowVersion: maximum - 1,
      change: {
        operation: "update",
        expectedVersion: maximum - 1,
        patch: { name: { operation: "set", value: "Synthetic event" } },
      },
      transactions: [
        create,
        { ...update, expectedVersion: maximum - 1 },
        { ...remove, expectedVersion: maximum - 1 },
      ],
    };
    const saved = result();
    for (const row of saved.entities)
      if (
        row.kind === "flow" ||
        row.kind === "occurrence-change" ||
        (row.kind === "transaction" && row.entity.id === id(81))
      )
        row.entity.version = maximum;
    saved.deleted[0]!.version = maximum;
    expect(matchesOccurrenceSaveReceipt(requested, saved)).toBe(true);
  });
  it("matches multiple actual creations and deletions in any order", () => {
    const requested = {
      ...command,
      transactions: [
        create,
        {
          ...create,
          operationId: id(904),
          input: { ...create.input, amount: 15 },
        },
        remove,
        { ...remove, operationId: id(905), transactionId: id(83) },
      ],
    };
    const saved = result();
    const original = saved.entities
      .filter((row) => row.kind === "transaction")
      .find((row) => row.entity.id === id(80))!.entity;
    saved.entities = saved.entities.filter(
      (row) => row.kind !== "transaction" || row.entity.id !== id(81),
    );
    saved.entities.push({
      kind: "transaction",
      entity: { ...original, id: id(84), amount: 15 },
    });
    saved.created.unshift({ operationId: id(904), transactionId: id(84) });
    saved.deleted.unshift({ kind: "transaction", id: id(83), version: 2 });
    expect(matchesOccurrenceSaveReceipt(requested, saved)).toBe(true);
  });
});
