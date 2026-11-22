import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { occurrenceCommandSchema } from "./occurrence-changes.js";
import { occurrenceMutationIntent } from "./occurrence-intent.js";
import { occurrenceSaveIntent } from "./occurrence-save-intent.js";
import { transactionFormBaseline } from "./transaction-form.js";
import { transactionEditorOperations } from "./transaction-editor.js";
import { DomainError, uuidSchema } from "./primitives.js";

/** Build one pinned header Save, preserving the existing field-only recovery family. */
export function occurrenceEditorIntent(
  requestInput: unknown,
  originalInput: unknown,
  targetInput: unknown,
  changeInput: unknown,
  rowsInput: unknown,
  referencesInput: unknown = originalInput,
) {
  const requestId = uuidSchema.parse(requestInput);
  const original = budgetOccurrencesSchema.parse(originalInput);
  const references = budgetOccurrencesSchema.parse(referencesInput);
  if (references.budgetId !== original.budgetId)
    throw new DomainError("invalid_input");
  const baseline = transactionFormBaseline(original, targetInput);
  const { occurrence } = baseline;
  const change = occurrenceCommandSchema.nullable().parse(changeInput);
  if (
    change !== null &&
    (change.requestId !== requestId ||
      change.budgetId !== occurrence.budgetId ||
      change.flowId !== occurrence.flowId ||
      change.scheduleId !== occurrence.scheduleId ||
      change.position !== occurrence.position ||
      change.expectedFlowVersion !== occurrence.flow.version)
  )
    throw new DomainError("invalid_input");
  const fieldIntent =
    change === null
      ? null
      : occurrenceMutationIntent(change, occurrence.change);
  const transactions = transactionEditorOperations(
    baseline.transactions,
    rowsInput,
  );
  if (transactions.length === 0) return fieldIntent;
  const { flow } = occurrence;
  const patch = change?.command === "occurrence.update" ? change.patch : {};
  // Keep only possible original/inherited/explicit posting references, preferring pinned originals.
  const accountIds = new Set([
    flow.accountId,
    flow.transferToAccountId,
    occurrence.change?.accountId,
    occurrence.change?.transferToAccountId,
    patch.accountId?.operation === "set" ? patch.accountId.value : undefined,
    patch.transferToAccountId?.operation === "set"
      ? patch.transferToAccountId.value
      : undefined,
  ]);
  const categoryIds = new Set([
    flow.categoryId,
    occurrence.change?.categoryId,
    patch.categoryId?.operation === "set" ? patch.categoryId.value : undefined,
  ]);
  const accounts = new Map(
    [...references.accounts, ...original.accounts].map((row) => [row.id, row]),
  );
  const categories = new Map(
    [...references.categories, ...original.categories].map((row) => [
      row.id,
      row,
    ]),
  );
  return occurrenceSaveIntent(
    {
      command: "occurrence.save",
      requestId,
      budgetId: occurrence.budgetId,
      flowId: occurrence.flowId,
      scheduleId: occurrence.scheduleId,
      position: occurrence.position,
      expectedFlowVersion: flow.version,
      change:
        change === null
          ? null
          : change.command === "occurrence.reset"
            ? { operation: "reset", expectedVersion: change.expectedVersion }
            : {
                operation: "update",
                expectedVersion: change.expectedVersion,
                patch: change.patch,
              },
      transactions,
    },
    {
      flow,
      change: occurrence.change,
      transactions: baseline.transactions,
      accounts: [...accounts.values()].filter((row) => accountIds.has(row.id)),
      categories: [...categories.values()].filter((row) =>
        categoryIds.has(row.id),
      ),
    },
  );
}
