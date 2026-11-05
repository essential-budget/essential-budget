import { preferenceKey } from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  budgetBackupIntentSchema,
  type BudgetBackupIntent,
} from "@essential-budget/core/budget-backup-controls";
import { platformError } from "@essential-budget/core/errors";
export interface BackupCreationJournal {
  read(): BudgetBackupIntent[];
  put(value: BudgetBackupIntent): void;
  remove(requestId: string): void;
}
/** One atomic key per request, scoped to instance/user/budget. Corrupt or uncertain
 * records remain present until their exact creation receipt is confirmed. */
export function createBrowserBackupJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
  budgetId: string,
): BackupCreationJournal {
  const budget = uuidSchema.parse(budgetId),
    prefix = `essential-budget:backup-request:v1:${preferenceKey(scope)}:${budget}:`;
  return {
    read() {
      const keys: string[] = [],
        result: BudgetBackupIntent[] = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const raw = storage.getItem(key);
        if (raw === null) continue;
        if (raw.length > 1024) throw platformError("invalid_input");
        const value = budgetBackupIntentSchema.parse(JSON.parse(raw));
        if (value.budgetId !== budget || key !== prefix + value.requestId)
          throw platformError("invalid_input");
        result.push(value);
      }
      return result;
    },
    put(input) {
      const value = budgetBackupIntentSchema.parse(input);
      if (value.budgetId !== budget) throw platformError("invalid_input");
      const key = prefix + value.requestId,
        serialized = JSON.stringify(value),
        existing = storage.getItem(key);
      if (existing !== null && existing !== serialized)
        throw platformError("invalid_input");
      storage.setItem(key, serialized);
    },
    remove(requestId) {
      storage.removeItem(prefix + uuidSchema.parse(requestId));
    },
  };
}
