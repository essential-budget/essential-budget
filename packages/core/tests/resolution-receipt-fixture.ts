import type {
  ResolutionCommand,
  ResolutionMutationResult,
} from "../src/resolutions.js";
import { snapshot, history } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

export function resolutionFixture(
  action: ResolutionCommand["command"] = "occurrence.resolve",
) {
  const source = snapshot();
  const flow = source.flows[0]!;
  const schedule = flow.schedules[0]!;
  const archived = history();
  archived.transactionIds = [];
  archived.trackActuals = false;
  archived.amount = -100;
  const target = {
    requestId: id(95),
    budgetId: source.budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
    expectedFlowVersion: action === "occurrence.unresolve" ? 2 : 1,
  };
  const command: ResolutionCommand =
    action === "occurrence.unresolve"
      ? {
          ...target,
          command: action,
          historyId: archived.id,
          expectedVersion: 1,
          reverseBalance: true,
        }
      : action === "occurrence.resolve"
        ? { ...target, command: action, paidDate: "2026-01-01" }
        : { ...target, command: action };
  flow.version = target.expectedFlowVersion + 1;
  schedule.version = flow.version;
  if (action === "occurrence.resolve") schedule.resolvedPositions = [1];
  if (action === "occurrence.skip") {
    schedule.deletedPositions = [1];
    archived.status = "deleted";
    archived.paidDate = null;
  }
  const result: ResolutionMutationResult = {
    requestId: target.requestId,
    scopeRevision: 8,
    entities: [{ kind: "flow", entity: flow }],
    deleted: [],
  };
  if (action === "occurrence.unresolve")
    result.deleted.push({ kind: "history", id: archived.id, version: 2 });
  else result.entities.push({ kind: "history", entity: archived });
  const account = {
    ...source.accounts[0]!,
    balance: action === "occurrence.unresolve" ? 1000 : 900,
    version: action === "occurrence.unresolve" ? 3 : 2,
  };
  if (action !== "occurrence.skip")
    result.entities.push({ kind: "account", entity: account });
  return { command, result, flow, schedule, archived, account };
}
