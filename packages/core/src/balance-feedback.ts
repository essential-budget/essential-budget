import { z } from "zod";
import { storedEntityNameSchema } from "./entity-fields.js";
import { occurrenceWriteResultSchema } from "./occurrence-write.js";
import {
  DomainError,
  minorUnitsSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const balanceChangeSchema = z.strictObject({
  accountId: uuidSchema,
  name: storedEntityNameSchema,
  before: minorUnitsSchema,
  after: minorUnitsSchema,
  version: versionSchema,
});
export type BalanceChange = z.infer<typeof balanceChangeSchema>;
type PendingBalance = Readonly<BalanceChange & { firstVersion: number }>;
export type BalanceFeedbackState = Readonly<{
  pending: readonly PendingBalance[];
  delivered: Readonly<Record<string, number>>;
}>;

/** Only committed receipt metadata supplies before-balances; legacy replies stay silent. */
export function receiptBalanceChanges(
  budgetInput: string,
  input: unknown,
): BalanceChange[] {
  const budgetId = uuidSchema.parse(budgetInput);
  const receipt = occurrenceWriteResultSchema.parse(input);
  if (receipt.entities.some((entry) => entry.entity.budgetId !== budgetId))
    throw new DomainError("invalid_input");
  return receipt.entities.flatMap((entry) =>
    entry.kind === "account" && entry.balanceBefore !== undefined
      ? [
          balanceChangeSchema.parse({
            accountId: entry.entity.id,
            name: entry.entity.name,
            before: entry.balanceBefore,
            after: entry.entity.balance,
            version: entry.entity.version,
          }),
        ]
      : [],
  );
}

export function initialBalanceFeedback(): BalanceFeedbackState {
  return { pending: [], delivered: {} };
}

/** Account versions order concurrent replies and deduplicate exact replay without a request log. */
export function queueBalanceFeedback(
  state: BalanceFeedbackState,
  changes: readonly BalanceChange[],
): BalanceFeedbackState {
  const pending = new Map(
    state.pending.map((entry) => [entry.accountId, entry]),
  );
  let changed = false;
  for (const entry of changes) {
    if (entry.version <= (state.delivered[entry.accountId] ?? 0)) continue;
    const previous = pending.get(entry.accountId);
    if (!previous) {
      pending.set(entry.accountId, { ...entry, firstVersion: entry.version });
      changed = true;
    } else if (entry.version < previous.firstVersion) {
      pending.set(entry.accountId, {
        ...previous,
        before: entry.before,
        firstVersion: entry.version,
      });
      changed = true;
    } else if (entry.version > previous.version) {
      pending.set(entry.accountId, {
        ...entry,
        before: previous.before,
        firstVersion: previous.firstVersion,
      });
      changed = true;
    }
  }
  return changed
    ? { pending: [...pending.values()], delivered: state.delivered }
    : state;
}

/** Even a net-zero burst consumes its versions so later retries cannot produce stale feedback. */
export function flushBalanceFeedback(state: BalanceFeedbackState): {
  state: BalanceFeedbackState;
  changes: BalanceChange[];
} {
  if (state.pending.length === 0) return { state, changes: [] };
  const delivered = { ...state.delivered };
  const changes: BalanceChange[] = [];
  for (const entry of state.pending) {
    delivered[entry.accountId] = entry.version;
    if (entry.before !== entry.after) {
      const { accountId, name, before, after, version } = entry;
      changes.push({ accountId, name, before, after, version });
    }
  }
  return { state: { pending: [], delivered }, changes };
}
