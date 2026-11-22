import { describe, expect, it } from "vitest";
import {
  flowAccountReplacementCommandSchema,
  flowAccountReplacementResultSchema,
  matchesFlowAccountReplacementReceipt,
} from "../src/flow-account-replacement.js";
import { snapshot } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function fixture() {
  const original = snapshot();
  const command = {
    command: "flow.replaceAccount",
    requestId: id(99),
    budgetId: original.budgetId,
    expectedScopeRevision: 7,
    oldAccountId: id(3),
    newAccountId: id(5),
  };
  const result = flowAccountReplacementResultSchema.parse({
    requestId: id(99),
    scopeRevision: 8,
    updatedCount: 1,
    deleted: [],
    entities: [
      {
        kind: "flow",
        entity: { ...original.flows[0], accountId: id(5), version: 2 },
      },
      {
        kind: "account",
        entity: { ...original.accounts[0], balance: 1025, version: 2 },
      },
      {
        kind: "account",
        entity: {
          ...original.accounts[0],
          id: id(5),
          balance: 975,
          version: 2,
        },
      },
    ],
  });
  return { command, result };
}

describe("bulk base-account replacement protocol", () => {
  it("accepts strict atomic commands and actual parent/account receipts without mutating inputs", () => {
    const { command, result } = fixture();
    expect(flowAccountReplacementCommandSchema.parse(freeze(command))).toEqual(
      command,
    );
    expect(flowAccountReplacementResultSchema.parse(freeze(result))).toEqual(
      result,
    );
    expect(matchesFlowAccountReplacementReceipt(command, result)).toBe(true);
  });
  it("counts parent flows independently of changed accounts and permits a zero net balance change", () => {
    const { command, result } = fixture();
    result.entities = result.entities.filter((row) => row.kind === "flow");
    expect(matchesFlowAccountReplacementReceipt(command, result)).toBe(true);
    const flow = result.entities[0]!;
    if (flow.kind !== "flow") throw new Error("Synthetic flow required");
    flow.entity.accountId = id(6);
    flow.entity.transferToAccountId = id(5);
    expect(matchesFlowAccountReplacementReceipt(command, result)).toBe(true);
  });
  it("requires a positive successor revision even for a valid empty batch", () => {
    const { command } = fixture();
    command.expectedScopeRevision = 0;
    const empty = {
      requestId: command.requestId,
      scopeRevision: 1,
      updatedCount: 0,
      entities: [],
      deleted: [],
    };
    expect(matchesFlowAccountReplacementReceipt(command, empty)).toBe(true);
    expect(
      matchesFlowAccountReplacementReceipt(command, {
        ...empty,
        scopeRevision: 0,
      }),
    ).toBe(false);
    command.expectedScopeRevision = Number.MAX_SAFE_INTEGER - 1;
    expect(
      matchesFlowAccountReplacementReceipt(command, {
        ...empty,
        scopeRevision: Number.MAX_SAFE_INTEGER,
      }),
    ).toBe(true);
  });
  it.each([
    "same",
    "null",
    "missing",
    "actor",
    "count",
    "negative",
    "fractional",
    "exhausted",
  ])("rejects %s command authority", (kind) => {
    const { command } = fixture();
    const value: Record<string, unknown> = { ...command };
    if (kind === "same") value.newAccountId = value.oldAccountId;
    if (kind === "null") value.newAccountId = null;
    if (kind === "missing") delete value.newAccountId;
    if (kind === "actor") value.actorId = id(1);
    if (kind === "count") value.updatedCount = 1;
    if (kind === "negative") value.expectedScopeRevision = -1;
    if (kind === "fractional") value.expectedScopeRevision = 0.5;
    if (kind === "exhausted")
      value.expectedScopeRevision = Number.MAX_SAFE_INTEGER;
    expect(flowAccountReplacementCommandSchema.safeParse(value).success).toBe(
      false,
    );
    expect(matchesFlowAccountReplacementReceipt(value, fixture().result)).toBe(
      false,
    );
  });
  it.each([
    "count",
    "one-account",
    "empty-with-accounts",
    "duplicate",
    "foreign",
    "deleted",
    "unsafe",
  ])("rejects malformed %s result", (kind) => {
    const { result } = fixture();
    if (kind === "count") result.updatedCount = 3;
    if (kind === "one-account") result.entities.pop();
    if (kind === "empty-with-accounts") {
      result.entities.shift();
      result.updatedCount = 0;
    }
    if (kind === "duplicate") result.entities[2] = result.entities[1]!;
    if (kind === "foreign") result.entities[1]!.entity.budgetId = id(21);
    if (kind === "unsafe") result.scopeRevision = Number.MAX_SAFE_INTEGER + 1;
    const value =
      kind === "deleted"
        ? { ...result, deleted: [{ kind: "account", id: id(3), version: 2 }] }
        : result;
    expect(flowAccountReplacementResultSchema.safeParse(value).success).toBe(
      false,
    );
    expect(matchesFlowAccountReplacementReceipt(fixture().command, value)).toBe(
      false,
    );
  });
  it.each([
    "request",
    "revision",
    "budget",
    "primary",
    "transfer",
    "unrelated-flow",
    "unrelated-account",
  ])("rejects uncorrelated %s receipt", (kind) => {
    const { command, result } = fixture();
    const flow = result.entities[0]!;
    if (flow.kind !== "flow") throw new Error("Synthetic flow required");
    if (kind === "request") result.requestId = id(98);
    if (kind === "revision") result.scopeRevision++;
    if (kind === "budget") {
      for (const row of result.entities) row.entity.budgetId = id(21);
      for (const schedule of flow.entity.schedules) schedule.budgetId = id(21);
    }
    if (kind === "primary") flow.entity.accountId = id(3);
    if (kind === "transfer") flow.entity.transferToAccountId = id(3);
    if (kind === "unrelated-flow") flow.entity.accountId = id(6);
    if (kind === "unrelated-account") result.entities[2]!.entity.id = id(6);
    expect(flowAccountReplacementResultSchema.safeParse(result).success).toBe(
      true,
    );
    expect(matchesFlowAccountReplacementReceipt(command, result)).toBe(false);
  });
});
