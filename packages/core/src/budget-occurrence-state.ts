import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import {
  budgetOccurrencesSchema,
  type BudgetOccurrences,
} from "./budget-occurrences.js";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";

const seedSchema = z.strictObject({
  budgetId: uuidSchema,
  permission: budgetPermissionSchema,
  scopeRevision: countSchema,
});
export type BudgetOccurrenceRecords = Readonly<{
  budgetId: string;
  permission: z.infer<typeof budgetPermissionSchema> | null;
  scopeRevision: number;
  data: Readonly<BudgetOccurrences> | null;
}>;

/** Only validated copied JSON reaches the retained shared snapshot. */
function freezeTree(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  const children: unknown[] = Object.values(value);
  for (const child of children) freezeTree(child);
  Object.freeze(value);
}

export function initialBudgetOccurrenceRecords(
  input: unknown,
): BudgetOccurrenceRecords {
  return Object.freeze({ ...seedSchema.parse(input), data: null });
}

/** A complete read never mixes families or moves behind the entry/read revision. */
export function applyBudgetOccurrenceRead(
  state: BudgetOccurrenceRecords,
  input: unknown,
): BudgetOccurrenceRecords {
  const data = budgetOccurrencesSchema.parse(input);
  if (data.budgetId !== state.budgetId) throw new DomainError("invalid_input");
  if (state.permission === null) throw new DomainError("denied");
  if (data.scopeRevision < state.scopeRevision)
    throw new DomainError("version_conflict");
  freezeTree(data);
  return Object.freeze({
    budgetId: state.budgetId,
    permission: data.permission,
    scopeRevision: data.scopeRevision,
    data,
  });
}

export function revokeBudgetOccurrenceRecords(
  state: BudgetOccurrenceRecords,
): BudgetOccurrenceRecords {
  return Object.freeze({ ...state, permission: null, data: null });
}
