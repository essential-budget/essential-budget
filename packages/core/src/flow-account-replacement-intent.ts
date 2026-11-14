import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { categoryEntitySchema } from "./categories.js";
import {
  flowAccountReplacementCommandSchema,
  flowAccountReplacementResultSchema,
  matchesFlowAccountReplacementReceipt,
  type FlowAccountReplacementCommand,
} from "./flow-account-replacement.js";
import {
  flowContentWithoutVersion,
  flowEntitySchema,
  scheduleEntityToProjection,
  type FlowEntity,
} from "./flows.js";
import {
  occurrenceChangeEntitySchema,
  type OccurrenceChangeEntity,
} from "./occurrence-changes.js";
import {
  movableAppliedPayment,
  netPostingAccountIds,
  occurrencePosting,
} from "./occurrence-posting.js";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { scheduleDueDateAtPosition } from "./schedules.js";
import { transactionEntitySchema } from "./transactions.js";

const baselineSchema = z.strictObject({
  scopeRevision: countSchema,
  flows: z.array(flowEntitySchema),
  changes: z.array(occurrenceChangeEntitySchema),
  transactions: z.array(
    transactionEntitySchema.extend({ flowId: uuidSchema, historyId: z.null() }),
  ),
  accounts: z.array(accountEntitySchema),
  categories: z.array(categoryEntitySchema),
});
type Baseline = z.infer<typeof baselineSchema>;
const shape = flowAccountReplacementCommandSchema.safeExtend({
  baseline: baselineSchema,
});
type ParsedIntent = z.infer<typeof shape>;
const key = (row: { scheduleId: string; position: number }) =>
  `${row.scheduleId}:${row.position}`;
const sorted = <T extends { id: string }>(rows: T[]): T[] =>
  rows.sort((a, b) => a.id.localeCompare(b.id, "en"));

function replaced(flow: FlowEntity, command: FlowAccountReplacementCommand) {
  return {
    ...flow,
    accountId:
      flow.accountId === command.oldAccountId
        ? command.newAccountId
        : flow.accountId,
    transferToAccountId:
      flow.transferToAccountId === command.oldAccountId
        ? command.newAccountId
        : flow.transferToAccountId,
  };
}

function posting(
  flow: FlowEntity,
  change: OccurrenceChangeEntity | undefined,
  baseline: Baseline,
) {
  return occurrencePosting(
    {
      accountId: change?.accountId ?? flow.accountId,
      categoryId: change?.categoryId ?? flow.categoryId,
      transferToAccountId:
        change?.transferToAccountId === undefined
          ? flow.transferToAccountId
          : change.transferToAccountId,
    },
    baseline.accounts,
    baseline.categories,
  );
}

/** Visible readiness and exact net membership; hidden links and balances remain SQL enforced. */
function accountMembership(intent: ParsedIntent): Set<string> | null {
  const { baseline, budgetId, oldAccountId, newAccountId } = intent;
  if (
    baseline.scopeRevision !== intent.expectedScopeRevision ||
    !baseline.accounts.some((row) => row.id === newAccountId) ||
    (baseline.flows.length > 0 &&
      !baseline.accounts.some((row) => row.id === oldAccountId))
  )
    return null;
  for (const rows of [
    baseline.flows,
    baseline.changes,
    baseline.transactions,
    baseline.accounts,
    baseline.categories,
  ])
    if (
      new Set(rows.map((row) => row.id)).size !== rows.length ||
      rows.some((row) => row.budgetId !== budgetId)
    )
      return null;
  const schedules = baseline.flows.flatMap((flow) => flow.schedules);
  if (
    new Set(schedules.map((row) => row.id)).size !== schedules.length ||
    new Set(baseline.changes.map(key)).size !== baseline.changes.length
  )
    return null;
  for (const row of [...baseline.changes, ...baseline.transactions]) {
    const schedule = schedules.find(
      (entry) => entry.id === row.scheduleId && entry.flowId === row.flowId,
    );
    if (
      !schedule ||
      schedule.resolvedPositions.includes(row.position) ||
      schedule.deletedPositions.includes(row.position) ||
      scheduleDueDateAtPosition(
        scheduleEntityToProjection(schedule).timing,
        row.position,
      ) === null ||
      Object.values(row).includes(undefined)
    )
      return null;
  }
  const contributions: Parameters<typeof netPostingAccountIds>[0][number][] =
    [];
  for (const flow of baseline.flows) {
    if (
      (flow.accountId !== oldAccountId &&
        flow.transferToAccountId !== oldAccountId) ||
      flow.version === Number.MAX_SAFE_INTEGER
    )
      return null;
    const nextFlow = replaced(flow, intent);
    if (
      posting(flow, undefined, baseline) === null ||
      posting(nextFlow, undefined, baseline) === null
    )
      return null;
    const positions = new Map(
      [...baseline.changes, ...baseline.transactions]
        .filter((row) => row.flowId === flow.id)
        .map((row) => [key(row), row]),
    );
    for (const [positionKey, position] of positions) {
      const change = baseline.changes.find((row) => key(row) === positionKey);
      const previous = posting(flow, change, baseline),
        next = posting(nextFlow, change, baseline);
      if (previous === null || next === null) return null;
      if (
        previous.accountId === next.accountId &&
        previous.transferToAccountId === next.transferToAccountId
      )
        continue;
      const payments = baseline.transactions.filter(
        (row) =>
          row.scheduleId === position.scheduleId &&
          row.position === position.position,
      );
      if (!payments.every(movableAppliedPayment)) return null;
      const total = payments.reduce((sum, row) => sum + BigInt(row.amount), 0n);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      contributions.push({ previous, next, original: total, total });
    }
  }
  const affected = netPostingAccountIds(contributions);
  if (
    baseline.accounts.some(
      (row) => affected.has(row.id) && row.version === Number.MAX_SAFE_INTEGER,
    )
  )
    return null;
  return affected;
}

/** Complete necessary originals are private retry context and never public write authority. */
export const flowAccountReplacementIntentSchema = shape.refine(
  (intent) => accountMembership(intent) !== null,
);
export type FlowAccountReplacementIntent = z.infer<
  typeof flowAccountReplacementIntentSchema
>;

export function flowAccountReplacementIntent(
  commandInput: unknown,
  snapshotInput: unknown,
): FlowAccountReplacementIntent {
  const command = flowAccountReplacementCommandSchema.parse(commandInput);
  const snapshot = budgetOccurrencesSchema.parse(snapshotInput);
  if (snapshot.permission !== "owner" && snapshot.permission !== "edit")
    throw new DomainError("denied");
  if (snapshot.budgetId !== command.budgetId)
    throw new DomainError("invalid_input");
  const flows = sorted(
    snapshot.flows.filter(
      (row) =>
        row.accountId === command.oldAccountId ||
        row.transferToAccountId === command.oldAccountId,
    ),
  );
  const flowIds = new Set(flows.map((row) => row.id));
  const closed = new Set(
    flows.flatMap((flow) =>
      flow.schedules.flatMap((schedule) =>
        [...schedule.resolvedPositions, ...schedule.deletedPositions].map(
          (position) => key({ scheduleId: schedule.id, position }),
        ),
      ),
    ),
  );
  const changes = sorted(
    snapshot.changes.filter(
      (row) => flowIds.has(row.flowId) && !closed.has(key(row)),
    ),
  );
  const transactions = sorted(
    snapshot.openTransactions.filter((row) => flowIds.has(row.flowId)),
  );
  const accounts = new Set([command.oldAccountId, command.newAccountId]);
  const categories = new Set<string>();
  for (const row of [...flows, ...changes]) {
    if (row.accountId !== undefined) accounts.add(row.accountId);
    if (
      row.transferToAccountId !== undefined &&
      row.transferToAccountId !== null
    )
      accounts.add(row.transferToAccountId);
    if (row.categoryId !== undefined) categories.add(row.categoryId);
  }
  return flowAccountReplacementIntentSchema.parse({
    ...command,
    baseline: {
      scopeRevision: snapshot.scopeRevision,
      flows,
      changes,
      transactions,
      accounts: sorted(snapshot.accounts.filter((row) => accounts.has(row.id))),
      categories: sorted(
        snapshot.categories.filter((row) => categories.has(row.id)),
      ),
    },
  });
}

export function flowAccountReplacementIntentCommand(
  input: unknown,
): FlowAccountReplacementCommand {
  const intent = flowAccountReplacementIntentSchema.parse(input);
  return {
    command: intent.command,
    requestId: intent.requestId,
    budgetId: intent.budgetId,
    expectedScopeRevision: intent.expectedScopeRevision,
    oldAccountId: intent.oldAccountId,
    newAccountId: intent.newAccountId,
  };
}

/** Confirm exact original parents and net account identities, never synthesized balances. */
export function matchesFlowAccountReplacementIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const expected = flowAccountReplacementIntentSchema.safeParse(intentInput);
  const actual = flowAccountReplacementResultSchema.safeParse(resultInput);
  if (!expected.success || !actual.success) return false;
  const intent = expected.data,
    result = actual.data;
  if (
    !matchesFlowAccountReplacementReceipt(
      flowAccountReplacementIntentCommand(intent),
      result,
    ) ||
    result.updatedCount !== intent.baseline.flows.length
  )
    return false;
  const affected = accountMembership(intent)!;
  const accounts = result.entities.filter((row) => row.kind === "account");
  return (
    accounts.length === affected.size &&
    result.entities.every(({ kind, entity }) => {
      if (kind === "account") return affected.has(entity.id);
      const original = intent.baseline.flows.find(
        (row) => row.id === entity.id,
      );
      return (
        original !== undefined &&
        entity.version === original.version + 1 &&
        flowContentWithoutVersion(entity) ===
          flowContentWithoutVersion(replaced(original, intent))
      );
    })
  );
}

/** A fresh read can confirm an original review, never rebase an uncertain request. */
export function matchesFlowAccountReplacementOriginal(
  intentInput: unknown,
  snapshotInput: unknown,
): boolean {
  const intent = flowAccountReplacementIntentSchema.safeParse(intentInput);
  if (!intent.success) return false;
  try {
    const current = flowAccountReplacementIntent(
      flowAccountReplacementIntentCommand(intent.data),
      snapshotInput,
    );
    return (
      JSON.stringify(current.baseline) === JSON.stringify(intent.data.baseline)
    );
  } catch {
    return false;
  }
}
