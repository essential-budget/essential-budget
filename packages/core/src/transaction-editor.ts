import { z } from "zod";
import {
  transactionEntitySchema,
  type TransactionCommand,
} from "./transactions.js";
import { occurrenceSaveTransactionSchema } from "./occurrence-save.js";
import {
  initialTransactionForm,
  transactionFormEditable,
  transactionFormInput,
  transactionFormDraftSchema,
} from "./transaction-form.js";
import { DomainError, sumMinorUnits, uuidSchema } from "./primitives.js";

const originalSchema = transactionEntitySchema.extend({
  flowId: uuidSchema,
  historyId: z.null(),
});
const valueSchema = transactionEntitySchema.pick({
  date: true,
  amount: true,
  description: true,
});
const originalsSchema = z
  .array(originalSchema)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
const rowSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("existing"),
    original: originalSchema,
    value: valueSchema,
  }),
  z.strictObject({
    kind: z.literal("new"),
    operationId: uuidSchema,
    value: valueSchema.extend({
      amount: valueSchema.shape.amount.refine((value) => value > 0),
    }),
  }),
]);
export type TransactionEditorRow = z.infer<typeof rowSchema>;
const rowKey = (row: TransactionEditorRow) =>
  row.kind === "existing" ? row.original.id : row.operationId;
const rowsSchema = z
  .array(rowSchema)
  .refine((rows) => new Set(rows.map(rowKey)).size === rows.length);
const targetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("existing"), transactionId: uuidSchema }),
  z.strictObject({ kind: z.literal("new"), operationId: uuidSchema }),
]);
export type TransactionEditorTarget = z.infer<typeof targetSchema>;
const operationsSchema = z
  .array(occurrenceSaveTransactionSchema)
  .refine(
    (rows) => new Set(rows.map((row) => row.operationId)).size === rows.length,
  );
const targetKey = (target: TransactionEditorTarget) =>
  target.kind === "existing" ? target.transactionId : target.operationId;

/** New rows have local operation identities; existing rows retain actual untouched metadata. */
export function initialTransactionEditor(
  input: unknown,
): TransactionEditorRow[] {
  return originalsSchema.parse(input).map((original) => ({
    kind: "existing",
    original,
    value: {
      date: original.date,
      amount: original.amount,
      description: original.description,
    },
  }));
}

/** Repeated capture under one new operation ID replaces that staged row. */
export function applyTransactionEditorDraft(
  rowsInput: unknown,
  targetInput: unknown,
  draftInput: unknown,
  currency: string,
  locale: string,
): TransactionEditorRow[] {
  const rows = rowsSchema.parse(rowsInput),
    target = targetSchema.parse(targetInput);
  const row = rows.find((entry) => rowKey(entry) === targetKey(target));
  const value = transactionFormInput(draftInput, currency, locale);
  if (!value) throw new DomainError("invalid_input");
  if (target.kind === "new") {
    if (row?.kind === "existing") throw new DomainError("invalid_input");
    return rowsSchema.parse([
      { kind: "new", operationId: target.operationId, value },
      ...rows.filter((entry) => rowKey(entry) !== target.operationId),
    ]);
  }
  if (row?.kind !== "existing" || !transactionFormEditable(row.original))
    throw new DomainError("invalid_input");
  // The form parser validates all fields. Compare raw values first to preserve untouched text.
  const draft = transactionFormDraftSchema.parse(draftInput);
  const initial = initialTransactionForm(row.value, currency, locale);
  const next = {
    date: draft.date === initial.date ? row.value.date : value.date,
    amount:
      draft.amountText === initial.amountText ? row.value.amount : value.amount,
    description:
      draft.description === initial.description
        ? row.value.description
        : value.description,
  };
  return rows.map((entry) => (entry === row ? { ...row, value: next } : entry));
}

export function removeTransactionEditorRow(
  rowsInput: unknown,
  targetInput: unknown,
): TransactionEditorRow[] {
  const rows = rowsSchema.parse(rowsInput),
    target = targetSchema.parse(targetInput);
  const row = rows.find((entry) => rowKey(entry) === targetKey(target));
  if (
    !row ||
    row.kind !== target.kind ||
    (row.kind === "existing" && !transactionFormEditable(row.original))
  )
    throw new DomainError("invalid_input");
  return rows.filter((entry) => entry !== row);
}

/** Stable actual IDs identify existing-row operations; new operations use their independent local IDs. */
export function transactionEditorOperations(
  originalsInput: unknown,
  rowsInput: unknown,
) {
  const originals = originalsSchema.parse(originalsInput),
    rows = rowsSchema.parse(rowsInput);
  for (const row of rows) {
    if (row.kind === "new") continue;
    const original = originals.find((entry) => entry.id === row.original.id);
    if (JSON.stringify(original) !== JSON.stringify(row.original))
      throw new DomainError("invalid_input");
  }
  const operations: z.infer<typeof occurrenceSaveTransactionSchema>[] = [];
  for (const original of originals) {
    const row = rows.find(
      (entry) => entry.kind === "existing" && entry.original.id === original.id,
    );
    if (!row) {
      if (!transactionFormEditable(original))
        throw new DomainError("invalid_input");
      operations.push({
        operation: "delete",
        operationId: original.id,
        transactionId: original.id,
        expectedVersion: original.version,
      });
      continue;
    }
    const patch: Extract<
      TransactionCommand,
      { command: "transaction.update" }
    >["patch"] = {};
    if (row.value.date !== original.date) patch.date = row.value.date;
    if (row.value.amount !== original.amount) patch.amount = row.value.amount;
    if (row.value.description !== original.description)
      patch.description = row.value.description;
    if (Object.keys(patch).length === 0) continue;
    if (!transactionFormEditable(original))
      throw new DomainError("invalid_input");
    operations.push({
      operation: "update",
      operationId: original.id,
      transactionId: original.id,
      expectedVersion: original.version,
      patch,
    });
  }
  for (const row of rows)
    if (row.kind === "new")
      operations.push({
        operation: "create",
        operationId: row.operationId,
        input: row.value,
      });
  return operationsSchema.parse(operations);
}

export function transactionEditorTotal(rowsInput: unknown): number {
  return sumMinorUnits(
    rowsSchema
      .parse(rowsInput)
      .filter(
        (row) => row.kind === "new" || row.original.balanceState !== "inert",
      )
      .map((row) => row.value.amount),
  );
}

/** Similar recorded values are a warning only; legitimate equal payments remain allowed. */
export function transactionEditorDuplicateCount(
  rowsInput: unknown,
  targetInput: unknown,
  draftInput: unknown,
  currency: string,
  locale: string,
): number {
  const rows = rowsSchema.parse(rowsInput),
    target = targetSchema.parse(targetInput);
  const value = transactionFormInput(draftInput, currency, locale);
  if (value === null) return 0;
  return rows.filter(
    (row) =>
      rowKey(row) !== targetKey(target) &&
      row.value.date === value.date &&
      row.value.amount === value.amount,
  ).length;
}

/** Apply only explicitly reviewed edits to a new original; missing/protected targets remain conflicts. */
export function rebaseTransactionEditor(
  originalsInput: unknown,
  rowsInput: unknown,
  currentInput: unknown,
): TransactionEditorRow[] {
  const operations = transactionEditorOperations(originalsInput, rowsInput);
  let rows = initialTransactionEditor(currentInput);
  for (const operation of operations) {
    if (operation.operation === "create") {
      rows.push({
        kind: "new",
        operationId: operation.operationId,
        value: valueSchema.parse(operation.input),
      });
      continue;
    }
    const row = rows.find(
      (entry) =>
        entry.kind === "existing" &&
        entry.original.id === operation.transactionId,
    );
    if (row?.kind !== "existing" || !transactionFormEditable(row.original))
      throw new DomainError("version_conflict");
    if (operation.operation === "delete")
      rows = rows.filter((entry) => entry !== row);
    else row.value = valueSchema.parse({ ...row.value, ...operation.patch });
  }
  return rowsSchema.parse(rows);
}
