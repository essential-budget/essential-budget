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
  readonly details: Readonly<Record<string, Readonly<BudgetEntity>>>;
  readonly tombstones: Readonly<Record<string, number>>;
}
function summary(
  entity: Pick<BudgetEntity, keyof BudgetSummary>,
): BudgetSummary {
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
  details: Readonly<Record<string, Readonly<BudgetEntity>>>,
): BudgetRecords {
  return Object.freeze({
    rows: Object.freeze(rows.map((row) => Object.freeze({ ...row }))),
    details: Object.freeze(
      Object.fromEntries(
        Object.entries(details).map(([id, entity]) => [
          id,
          Object.freeze({ ...entity }),
        ]),
      ),
    ),
    tombstones: Object.freeze({ ...tombstones }),
  });
}
export function initialBudgetRecords(input: unknown): BudgetRecords {
  const rows = z.array(budgetSummarySchema).parse(input);
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    throw new DomainError("invalid_input");
  return freeze(rows, {}, {});
}

/** Only a validated committed receipt changes the confirmed rows or delete versions. */
export function applyBudgetReceipt(
  state: BudgetRecords,
  input: unknown,
): BudgetRecords {
  const receipt = budgetMutationResultSchema.parse(input);
  const rows = new Map(state.rows.map((row) => [row.id, row]));
  const tombstones = { ...state.tombstones };
  const details = { ...state.details };
  for (const { entity } of receipt.entities) {
    const version = Math.max(
      rows.get(entity.id)?.version ?? 0,
      tombstones[entity.id] ?? 0,
    );
    if (entity.version > version) {
      rows.set(entity.id, summary(entity));
      if ("sharingMode" in entity) details[entity.id] = entity;
      else delete details[entity.id];
      delete tombstones[entity.id];
    }
  }
  for (const deletion of receipt.deleted) {
    if (
      deletion.version >= (rows.get(deletion.id)?.version ?? 0) &&
      deletion.version > (tombstones[deletion.id] ?? 0)
    ) {
      rows.delete(deletion.id);
      delete details[deletion.id];
      tombstones[deletion.id] = deletion.version;
    }
  }
  return freeze([...rows.values()], tombstones, details);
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
  const details: Record<string, Readonly<BudgetEntity>> = {};
  for (const entity of snapshot.budgets) {
    if (entity.version <= (tombstones[entity.id] ?? 0)) continue;
    const known = previous.get(entity.id);
    if (known && known.version > entity.version) {
      rows.push(known);
      const retained = state.details[entity.id];
      if (retained) details[entity.id] = retained;
    } else {
      rows.push(summary(entity));
      details[entity.id] = entity;
    }
    delete tombstones[entity.id];
  }
  // Absence may mean revoked access, not deletion; it cannot create a permanent
  // version tombstone because permission can later return at the same row version.
  return freeze(rows, tombstones, details);
}
