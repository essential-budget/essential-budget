import { matchesTransactionOriginal } from "./transaction-intent.js";
import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { categoryEntitySchema } from "./categories.js";
import { flowEntitySchema, type FlowEntity } from "./flows.js";
import { occurrenceChangeEntitySchema } from "./occurrence-changes.js";
import { matchesOccurrenceReceipt } from "./occurrence-receipt.js";
import {
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
  type OccurrenceSaveCommand,
} from "./occurrence-save.js";
import { matchesOccurrenceSaveReceipt } from "./occurrence-save-receipt.js";
import {
  transactionEntitySchema,
  type TransactionEntity,
} from "./transactions.js";
import { transactionFormEditable } from "./transaction-form.js";
import { uuidSchema } from "./primitives.js";

const baselineSchema = z.strictObject({
  flow: flowEntitySchema,
  change: occurrenceChangeEntitySchema.nullable(),
  transactions: z.array(
    transactionEntitySchema.extend({ flowId: uuidSchema, historyId: z.null() }),
  ),
  accounts: z.array(accountEntitySchema),
  categories: z.array(categoryEntitySchema),
});
type Baseline = z.infer<typeof baselineSchema>;
const shape = occurrenceSaveCommandSchema.safeExtend({
  baseline: baselineSchema,
});
type ParsedIntent = z.infer<typeof shape>;

function field<T>(
  previous: T,
  inherited: T,
  action: { operation: "set"; value: T } | { operation: "inherit" } | undefined,
): T {
  return action === undefined
    ? previous
    : action.operation === "inherit"
      ? inherited
      : action.value;
}

function posting(baseline: Baseline, change: OccurrenceSaveCommand["change"]) {
  const { flow } = baseline;
  const original = change?.operation === "reset" ? null : baseline.change;
  const patch = change?.operation === "update" ? change.patch : {};
  const accountId = field(
    original?.accountId ?? flow.accountId,
    flow.accountId,
    patch.accountId,
  );
  const categoryId = field(
    original?.categoryId ?? flow.categoryId,
    flow.categoryId,
    patch.categoryId,
  );
  const transferToAccountId = field(
    original?.transferToAccountId === undefined
      ? flow.transferToAccountId
      : original.transferToAccountId,
    flow.transferToAccountId,
    patch.transferToAccountId,
  );
  const category = baseline.categories.find((row) => row.id === categoryId);
  if (!category || !baseline.accounts.some((row) => row.id === accountId))
    return null;
  if (category.type === "transfer") {
    if (
      transferToAccountId === null ||
      transferToAccountId === accountId ||
      !baseline.accounts.some((row) => row.id === transferToAccountId)
    )
      return null;
  } else if (transferToAccountId !== null) return null;
  return {
    accountId,
    categoryId,
    transferToAccountId,
    direction: category.type,
  };
}

/** Moving untouched payments changes posting context but does not version those rows. */
function movable(row: TransactionEntity): boolean {
  return (
    row.source === "manual" &&
    row.sourceIdentity === null &&
    row.receiptId === null &&
    row.balanceState === "applied"
  );
}

/** Complete original rows and reference context survive exact retry; none enters the RPC. */
export const occurrenceSaveIntentSchema = shape.refine((intent) => {
  const { baseline } = intent;
  const sameTarget = (row: {
    budgetId: string;
    flowId: string | null;
    scheduleId: string;
    position: number;
  }) =>
    row.budgetId === intent.budgetId &&
    row.flowId === intent.flowId &&
    row.scheduleId === intent.scheduleId &&
    row.position === intent.position;
  if (
    intent.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
    baseline.flow.id !== intent.flowId ||
    baseline.flow.budgetId !== intent.budgetId ||
    baseline.flow.version !== intent.expectedFlowVersion
  )
    return false;
  const schedule = baseline.flow.schedules.find(
    (row) => row.id === intent.scheduleId,
  );
  if (
    !schedule ||
    schedule.resolvedPositions.includes(intent.position) ||
    schedule.deletedPositions.includes(intent.position)
  )
    return false;
  if (
    baseline.change !== null &&
    (!sameTarget(baseline.change) ||
      Object.values(baseline.change).includes(undefined))
  )
    return false;
  if (
    intent.change !== null &&
    (intent.change.expectedVersion === Number.MAX_SAFE_INTEGER ||
      intent.change.expectedVersion !== (baseline.change?.version ?? null))
  )
    return false;
  for (const rows of [
    baseline.transactions,
    baseline.accounts,
    baseline.categories,
  ]) {
    if (
      new Set(rows.map((row) => row.id)).size !== rows.length ||
      rows.some((row) => row.budgetId !== intent.budgetId)
    )
      return false;
  }
  if (!baseline.transactions.every(sameTarget)) return false;
  for (const operation of intent.transactions) {
    if (operation.operation === "create") continue;
    const original = baseline.transactions.find(
      (row) => row.id === operation.transactionId,
    );
    if (
      !original ||
      original.version !== operation.expectedVersion ||
      !transactionFormEditable(original)
    )
      return false;
  }
  const previous = posting(baseline, null),
    next = posting(baseline, intent.change);
  if (previous === null || next === null) return false;
  const moved =
    previous.accountId !== next.accountId ||
    previous.categoryId !== next.categoryId ||
    previous.transferToAccountId !== next.transferToAccountId;
  if (moved && !baseline.transactions.every(movable)) return false;
  return (
    (intent.transactions.length === 0 && !moved) ||
    paymentTotals(intent).active <= BigInt(Number.MAX_SAFE_INTEGER)
  );
});
export type OccurrenceSaveIntent = z.infer<typeof occurrenceSaveIntentSchema>;

export function occurrenceSaveIntent(
  command: unknown,
  baseline: unknown,
): OccurrenceSaveIntent {
  return occurrenceSaveIntentSchema.parse({
    ...occurrenceSaveCommandSchema.parse(command),
    baseline,
  });
}

export function occurrenceSaveIntentCommand(
  input: unknown,
): OccurrenceSaveCommand {
  const intent = occurrenceSaveIntentSchema.parse(input);
  return occurrenceSaveCommandSchema.parse(
    Object.fromEntries(
      Object.entries(intent).filter(([key]) => key !== "baseline"),
    ),
  );
}

function flowContent(flow: FlowEntity): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(flow).filter(
        ([key]) => key !== "version" && key !== "updatedAt",
      ),
    ),
  );
}

function paymentTotals(intent: ParsedIntent) {
  const original = intent.baseline.transactions.reduce(
    (sum, row) =>
      sum + (row.balanceState === "applied" ? BigInt(row.amount) : 0n),
    0n,
  );
  let active = intent.baseline.transactions.reduce(
    (sum, row) =>
      sum + (row.balanceState !== "inert" ? BigInt(row.amount) : 0n),
    0n,
  );
  let total = original;
  for (const operation of intent.transactions) {
    let delta: bigint;
    if (operation.operation === "create")
      delta = BigInt(operation.input.amount);
    else {
      const row = intent.baseline.transactions.find(
        (entry) => entry.id === operation.transactionId,
      )!;
      delta =
        operation.operation === "delete"
          ? -BigInt(row.amount)
          : BigInt(operation.patch.amount ?? row.amount) - BigInt(row.amount);
    }
    total += delta;
    active += delta;
  }
  return { original, total, active };
}

function affectedAccounts(intent: ParsedIntent): Set<string> {
  const previous = posting(intent.baseline, null)!,
    next = posting(intent.baseline, intent.change)!;
  const { original, total } = paymentTotals(intent);
  const deltas = new Map<string, bigint>();
  const add = (id: string, delta: bigint) =>
    deltas.set(id, (deltas.get(id) ?? 0n) + delta);
  add(
    previous.accountId,
    previous.direction === "income" ? -original : original,
  );
  if (previous.transferToAccountId !== null)
    add(previous.transferToAccountId, -original);
  add(next.accountId, next.direction === "income" ? total : -total);
  if (next.transferToAccountId !== null) add(next.transferToAccountId, total);
  return new Set(
    [...deltas].filter(([, delta]) => delta !== 0n).map(([id]) => id),
  );
}

/** Match original values and exact net account membership, never account balances or versions. */
export function matchesOccurrenceSaveIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const parsed = occurrenceSaveIntentSchema.safeParse(intentInput);
  if (!parsed.success) return false;
  const intent = parsed.data;
  if (
    !matchesOccurrenceSaveReceipt(
      occurrenceSaveIntentCommand(intent),
      resultInput,
    )
  )
    return false;
  const receipt = occurrenceSaveResultSchema.parse(resultInput);
  const flow = receipt.entities.find((row) => row.kind === "flow")!.entity;
  if (flowContent(flow) !== flowContent(intent.baseline.flow)) return false;
  if (
    receipt.created.some((row) =>
      intent.baseline.transactions.some(
        (original) => original.id === row.transactionId,
      ),
    )
  )
    return false;
  if (intent.change !== null) {
    const target = {
      requestId: intent.requestId,
      budgetId: intent.budgetId,
      flowId: intent.flowId,
      scheduleId: intent.scheduleId,
      position: intent.position,
      expectedFlowVersion: intent.expectedFlowVersion,
    };
    const changeCommand =
      intent.change.operation === "reset"
        ? {
            ...target,
            command: "occurrence.reset",
            expectedVersion: intent.change.expectedVersion,
          }
        : {
            ...target,
            command: "occurrence.update",
            expectedVersion: intent.change.expectedVersion,
            patch: intent.change.patch,
          };
    const changeResult = {
      requestId: receipt.requestId,
      scopeRevision: receipt.scopeRevision,
      entities: receipt.entities.filter((row) => row.kind !== "transaction"),
      deleted: receipt.deleted.filter(
        (row) => row.kind === "occurrence-change",
      ),
    };
    if (
      !matchesOccurrenceReceipt(
        changeCommand,
        changeResult,
        intent.baseline.change,
      )
    )
      return false;
    if (intent.change.operation === "update") {
      const changed = receipt.entities.find(
        (row) => row.kind === "occurrence-change",
      )!.entity;
      if (
        changed.createdAt !==
        (intent.baseline.change?.createdAt ?? changed.updatedAt)
      )
        return false;
    }
  }
  for (const operation of intent.transactions) {
    if (operation.operation !== "update") continue;
    const original = intent.baseline.transactions.find(
      (row) => row.id === operation.transactionId,
    )!;
    const changed = receipt.entities
      .filter((row) => row.kind === "transaction")
      .find((row) => row.entity.id === operation.transactionId)!.entity;
    if (!matchesTransactionOriginal(original, operation.patch, changed))
      return false;
  }
  const affected = affectedAccounts(intent);
  const accounts = receipt.entities.filter((row) => row.kind === "account");
  return (
    accounts.length === affected.size &&
    accounts.every((row) => affected.has(row.entity.id))
  );
}
