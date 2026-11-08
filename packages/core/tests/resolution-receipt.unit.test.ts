import { describe, expect, it } from "vitest";
import { matchesResolutionReceipt } from "../src/resolution-receipt.js";
import {
  resolutionCommandSchema,
  resolutionMutationResultSchema,
} from "../src/resolutions.js";
import { resolutionFixture } from "./resolution-receipt-fixture.js";
import { payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function rejects(data: ReturnType<typeof resolutionFixture>) {
  expect(resolutionCommandSchema.safeParse(data.command).success).toBe(true);
  expect(resolutionMutationResultSchema.safeParse(data.result).success).toBe(
    true,
  );
  expect(matchesResolutionReceipt(data.command, data.result)).toBe(false);
}

describe("committed resolution receipt correlation", () => {
  it.each([
    "occurrence.resolve",
    "occurrence.skip",
    "occurrence.unresolve",
  ] as const)(
    "accepts exact %s without changing input or requiring entity order",
    (action) => {
      const data = freeze(resolutionFixture(action));
      const before = JSON.stringify(data);
      expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
      expect(
        matchesResolutionReceipt(data.command, {
          ...data.result,
          entities: [...data.result.entities].reverse(),
        }),
      ).toBe(true);
      expect(JSON.stringify(data)).toBe(before);
    },
  );

  it("rejects invalid boundaries, mismatched requests and unsafe next versions", () => {
    const data = resolutionFixture();
    expect(matchesResolutionReceipt(null, data.result)).toBe(false);
    expect(matchesResolutionReceipt(data.command, null)).toBe(false);
    rejects({ ...data, command: { ...data.command, requestId: id(999) } });
    rejects({
      ...data,
      command: {
        ...data.command,
        expectedFlowVersion: Number.MAX_SAFE_INTEGER,
      },
    });
  });

  it("requires the exact budget, flow, next version and existing target schedule", () => {
    for (const patch of [
      { budgetId: id(999) },
      { flowId: id(999) },
      { scheduleId: id(999) },
      { expectedFlowVersion: 2 },
    ]) {
      const data = resolutionFixture();
      rejects({ ...data, command: { ...data.command, ...patch } });
    }
  });

  it("accepts a null paid date and the last safe flow increment", () => {
    const data = resolutionFixture();
    if (data.command.command !== "occurrence.resolve")
      throw new Error("fixture");
    data.command.paidDate = null;
    data.archived.paidDate = null;
    data.command.expectedFlowVersion = Number.MAX_SAFE_INTEGER - 1;
    data.flow.version = Number.MAX_SAFE_INTEGER;
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
    data.archived.paidDate = "2026-01-01";
    rejects(data);
  });

  it("binds new history to the requested position, version, status and paid date", () => {
    for (const patch of [{ position: 2 }, { expectedFlowVersion: 2 }]) {
      const data = resolutionFixture();
      rejects({ ...data, command: { ...data.command, ...patch } });
    }
    const data = resolutionFixture();
    data.archived.version = 2;
    rejects(data);
    data.archived.version = 1;
    data.archived.paidDate = "2026-01-02";
    rejects(data);
    const skipped = resolutionFixture("occurrence.skip");
    rejects({ ...skipped, command: data.command });
    rejects({ ...resolutionFixture(), command: skipped.command });
    skipped.archived.paidDate = "2026-01-01";
    rejects(skipped);
  });

  it("does not accept another schedule's well-formed history", () => {
    const data = resolutionFixture();
    data.flow.schedules.push({
      ...data.schedule,
      id: id(22),
      resolvedPositions: [],
    });
    data.command.scheduleId = id(22);
    rejects(data);
  });

  it("does not accept a restoration tombstone as a new resolution", () => {
    const data = resolutionFixture("occurrence.unresolve");
    data.command = {
      command: "occurrence.resolve",
      requestId: data.command.requestId,
      budgetId: data.command.budgetId,
      flowId: data.command.flowId,
      scheduleId: data.command.scheduleId,
      position: 1,
      expectedFlowVersion: 2,
      paidDate: null,
    };
    rejects(data);
  });

  it("binds undo to its exact deleted history and next version", () => {
    const data = resolutionFixture("occurrence.unresolve");
    if (data.command.command !== "occurrence.unresolve")
      throw new Error("fixture");
    for (const patch of [
      { historyId: id(999) },
      { expectedVersion: 2 },
      { expectedVersion: Number.MAX_SAFE_INTEGER },
    ])
      rejects({ ...data, command: { ...data.command, ...patch } });
    data.command.expectedVersion = Number.MAX_SAFE_INTEGER - 1;
    data.result.deleted[0]!.version = Number.MAX_SAFE_INTEGER;
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
    const resolved = resolutionFixture();
    resolved.flow.version = 3;
    rejects({ ...resolved, command: data.command });
  });

  it.each(["resolvedPositions", "deletedPositions"] as const)(
    "requires undo to reopen the target's %s",
    (field) => {
      const data = resolutionFixture("occurrence.unresolve");
      data.schedule[field] = [1];
      rejects(data);
    },
  );

  it("requires restored transactions to retain the requested schedule and position", () => {
    const data = resolutionFixture("occurrence.unresolve");
    const restored = payment(70, { position: 2, version: 3 });
    data.result.entities.push({ kind: "transaction", entity: restored });
    data.result.entities = data.result.entities.filter(
      (entry) => entry.kind !== "account",
    );
    rejects(data);
    restored.position = 1;
    data.flow.schedules.push({ ...data.schedule, id: id(22) });
    restored.scheduleId = id(22);
    rejects(data);
    restored.scheduleId = data.command.scheduleId;
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
  });

  it("keeps skip and archived manual payments free of new account postings", () => {
    const skipped = resolutionFixture("occurrence.skip");
    skipped.result.entities.push({ kind: "account", entity: skipped.account });
    rejects(skipped);
    for (const action of ["occurrence.resolve", "occurrence.skip"] as const) {
      const data = resolutionFixture(action);
      data.archived.transactionIds = [id(70)];
      data.result.entities = data.result.entities.filter(
        (entry) => entry.kind !== "account",
      );
      data.result.entities.push({
        kind: "transaction",
        entity: {
          ...payment(70, { version: 2 }),
          historyId: data.archived.id,
        },
      });
      expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
      data.result.entities.push({ kind: "account", entity: data.account });
      rejects(data);
    }
  });

  it("permits only the archived source and destination account entities", () => {
    const data = resolutionFixture();
    data.archived.accountId = null;
    rejects(data);
    data.archived.accountId = data.archived.accountSnapshot.id;
    data.account.id = id(999);
    rejects(data);
    data.account.id = data.archived.accountId!;
    data.flow.transferToAccountId = id(5);
    data.archived.categorySnapshot.type = "transfer";
    data.archived.transferToAccountId = id(5);
    data.archived.transferSnapshot = {
      ...data.archived.accountSnapshot,
      id: id(5),
      name: "Synthetic destination",
    };
    data.result.entities.push({
      kind: "account",
      entity: { ...data.account, id: id(5), balance: 1100 },
    });
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
    data.archived.transferToAccountId = null;
    rejects(data);
    data.archived.transferToAccountId = id(5);
    data.result.entities.pop();
    rejects(data);
  });

  it("requires complete nonzero postings and no account update for a zero plan", () => {
    const data = resolutionFixture();
    data.result.entities = data.result.entities.filter(
      (entry) => entry.kind !== "account",
    );
    rejects(data);
    data.archived.amount = 0;
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
    data.result.entities.push({ kind: "account", entity: data.account });
    rejects(data);
  });

  it("keeps undo's no-reversal choice and restored payments free of balance updates", () => {
    const data = resolutionFixture("occurrence.unresolve");
    if (data.command.command !== "occurrence.unresolve")
      throw new Error("fixture");
    data.command.reverseBalance = false;
    rejects(data);
    data.result.entities = data.result.entities.filter(
      (entry) => entry.kind !== "account",
    );
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
    data.command.reverseBalance = true;
    data.result.entities.push({
      kind: "transaction",
      entity: payment(70, { version: 3 }),
    });
    expect(matchesResolutionReceipt(data.command, data.result)).toBe(true);
    data.result.entities.push({ kind: "account", entity: data.account });
    rejects(data);
  });
});
