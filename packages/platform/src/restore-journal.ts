import { preferenceKey } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  restoreIntentSchema,
  restoreJournalRecordSchema,
  type RestoreIntent,
  type RestoreJournalRecord,
} from "@essential-budget/core/restore-intent";
import type { RestoreCommitReceipt } from "@essential-budget/core/restore-jobs";
import { requireRestoreSelectionCommitReceipt } from "@essential-budget/core/restore-selection";

export interface RestoreJournal {
  read(): RestoreJournalRecord[];
  put(intent: RestoreIntent): RestoreJournalRecord;
  acknowledge(
    intent: RestoreIntent,
    receipt: RestoreCommitReceipt,
  ): RestoreJournalRecord;
  remove(intent: RestoreIntent): void;
}

/** Immutable admission per request; no files, source data or recovery secrets. */
export function createBrowserRestoreJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
): RestoreJournal {
  const prefix = `essential-budget:restore:v1:${preferenceKey(scope)}:`;
  function readKey(key: string) {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    if (raw.length > 16384) throw platformError("recovery_storage");
    const record = restoreJournalRecordSchema.parse(JSON.parse(raw));
    if (key !== prefix + record.intent.request.requestId)
      throw platformError("recovery_storage");
    return record;
  }
  function checked(input: RestoreIntent) {
    const intent = restoreIntentSchema.parse(input),
      key = prefix + intent.request.requestId,
      record = readKey(key);
    if (record && JSON.stringify(record.intent) !== JSON.stringify(intent))
      throw platformError("recovery_storage");
    return { intent, key, record };
  }
  function guarded<T>(work: () => T): T {
    try {
      return work();
    } catch {
      throw platformError("recovery_storage");
    }
  }
  return {
    read: () =>
      guarded(() => {
        const keys: string[] = [];
        for (let index = 0; index < storage.length; index++) {
          const key = storage.key(index);
          if (key?.startsWith(prefix)) keys.push(key);
        }
        return keys.flatMap((key) => {
          const record = readKey(key);
          return record ? [record] : [];
        });
      }),
    put: (input) =>
      guarded(() => {
        const { intent, key, record } = checked(input);
        if (record) return record;
        const next: RestoreJournalRecord = { intent, receipt: null };
        storage.setItem(key, JSON.stringify(next));
        return next;
      }),
    acknowledge: (input, value) =>
      guarded(() => {
        const { intent, key, record } = checked(input),
          receipt = requireRestoreSelectionCommitReceipt(intent.request, value);
        if (
          !record ||
          (record.receipt && record.receipt.jobId !== receipt.jobId)
        )
          throw platformError("recovery_storage");
        const next = { intent, receipt };
        storage.setItem(key, JSON.stringify(next));
        return next;
      }),
    remove: (input) =>
      guarded(() => {
        const { key } = checked(input);
        storage.removeItem(key);
      }),
  };
}
