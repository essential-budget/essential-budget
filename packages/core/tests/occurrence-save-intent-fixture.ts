import { occurrenceSaveIntent } from "../src/occurrence-save-intent.js";
import { snapshot, payment } from "./budget-occurrences-fixture.js";
import { command } from "./occurrence-save-receipt-fixture.js";

export function saveBaseline() {
  const data = snapshot();
  return {
    flow: data.flows[0]!,
    change: data.changes[0] ?? null,
    transactions: [
      payment(81, {
        amount: 50,
        date: "2026-01-02",
        description: "Original unchanged",
      }),
      payment(82, { amount: 10 }),
    ],
    accounts: data.accounts,
    categories: data.categories,
  };
}
export function saveIntent() {
  return occurrenceSaveIntent(command, saveBaseline());
}
