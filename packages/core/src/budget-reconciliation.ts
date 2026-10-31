import { z } from "zod";
import { budgetSummarySchema, type BudgetSummary } from "./bootstrap.js";
import {
  budgetListResultSchema,
  budgetMutationResultSchema,
  type BudgetEntity,
} from "./budgets.js";
import { DomainError } from "./primitives.js";

export interface BudgetRecords {
  readonly rows: ReadonlyArray<Readonly<BudgetSummary>>;
  readonly tombstones: Readonly<Record<string, number>>;
}
function summary(entity: BudgetEntity): BudgetSummary {
  return {
    id: entity.id,
    name: entity.name,
    currency: entity.currency,
    permission: entity.permission,
    version: entity.version,
  };
}
function freeze(
  rows: ReadonlyArray<Readonly<BudgetSummary>>,
  tombstones: Readonly<Record<string, number>>,
): BudgetRecords {
  return Object.freeze({
    rows: Object.freeze(rows.map((row) => Object.freeze({ ...row }))),
    tombstones: Object.freeze({ ...tombstones }),
  });
}
export function initialBudgetRecords(input: unknown): BudgetRecords {
  const rows = z.array(budgetSummarySchema).parse(input);
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    throw new DomainError("invalid_input");
  return freeze(rows, {});
}

/** Only a validated committed receipt changes the confirmed rows or delete versions. */
export function applyBudgetReceipt(
  state: BudgetRecords,
  input: unknown,
): BudgetRecords {
  const receipt = budgetMutationResultSchema.parse(input);
  const rows = new Map(state.rows.map((row) => [row.id, row]));
  const tombstones = { ...state.tombstones };
  for (const { entity } of receipt.entities) {
    const version = Math.max(
      rows.get(entity.id)?.version ?? 0,
      tombstones[entity.id] ?? 0,
    );
    if (entity.version > version) {
      rows.set(entity.id, summary(entity));
      delete tombstones[entity.id];
    }
  }
  for (const deletion of receipt.deleted) {
    if (
      deletion.version >= (rows.get(deletion.id)?.version ?? 0) &&
      deletion.version > (tombstones[deletion.id] ?? 0)
    ) {
      rows.delete(deletion.id);
      tombstones[deletion.id] = deletion.version;
    }
  }
  return freeze([...rows.values()], tombstones);
}

/** The effect owner fences reads against local mutations and older personal revisions. */
export function applyBudgetRead(
  state: BudgetRecords,
  input: unknown,
): BudgetRecords {
  const snapshot = budgetListResultSchema.parse(input);
  const previous = new Map(state.rows.map((row) => [row.id, row]));
  const tombstones = { ...state.tombstones };
  const rows: BudgetSummary[] = [];
  for (const entity of snapshot.budgets) {
    if (entity.version <= (tombstones[entity.id] ?? 0)) continue;
    const known = previous.get(entity.id);
    rows.push(
      known && known.version > entity.version ? known : summary(entity),
    );
    delete tombstones[entity.id];
  }
  // Absence may mean revoked access, not deletion; it cannot create a permanent
  // version tombstone because permission can later return at the same row version.
  return freeze(rows, tombstones);
}
