import {
  flowAccountReplacementCommandSchema,
  flowAccountReplacementResultSchema,
} from "../src/flow-account-replacement.js";
import {
  snapshot,
  payment,
  history,
  metadata,
} from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

export function accountReplacementFixture() {
  const initial = snapshot();
  initial.permission = "edit";
  initial.accounts[0]!.balance = 892;
  initial.accounts.push(
    {
      ...initial.accounts[0]!,
      id: id(5),
      name: "Synthetic destination",
      balance: 1000,
    },
    {
      ...initial.accounts[0]!,
      id: id(11),
      name: "Synthetic other",
      balance: 960,
    },
  );
  initial.categories.push({
    ...initial.categories[0]!,
    id: id(8),
    type: "transfer",
  });
  initial.flows[0]!.schedules[0]!.resolvedPositions = [2];
  initial.history = [{ ...history(), position: 2 }];
  const transfer = {
    ...initial.flows[0]!,
    id: id(6),
    accountId: id(11),
    categoryId: id(8),
    transferToAccountId: id(3),
    schedules: [
      {
        ...initial.flows[0]!.schedules[0]!,
        id: id(7),
        flowId: id(6),
        resolvedPositions: [],
      },
    ],
  };
  initial.flows.push(
    transfer,
    { ...initial.flows[0]!, id: id(9), schedules: [] },
    { ...initial.flows[0]!, id: id(10), accountId: id(11), schedules: [] },
  );
  initial.openTransactions = [
    payment(),
    payment(81, { flowId: id(6), scheduleId: id(7), amount: 40 }),
  ];
  initial.changes = [
    {
      ...metadata,
      id: id(82),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      name: "Synthetic override",
    },
  ];
  const command = flowAccountReplacementCommandSchema.parse({
    command: "flow.replaceAccount",
    requestId: id(99),
    budgetId: id(20),
    expectedScopeRevision: 7,
    oldAccountId: id(3),
    newAccountId: id(5),
  });
  const result = flowAccountReplacementResultSchema.parse({
    requestId: id(99),
    scopeRevision: 8,
    updatedCount: 3,
    deleted: [],
    entities: [
      {
        kind: "flow",
        entity: { ...initial.flows[0], accountId: id(5), version: 2 },
      },
      {
        kind: "flow",
        entity: { ...transfer, transferToAccountId: id(5), version: 2 },
      },
      {
        kind: "flow",
        entity: { ...initial.flows[2], accountId: id(5), version: 2 },
      },
      {
        kind: "account",
        entity: { ...initial.accounts[0], balance: 877, version: 2 },
      },
      {
        kind: "account",
        entity: { ...initial.accounts[1], balance: 1015, version: 2 },
      },
    ],
  });
  return { initial, command, result };
}
