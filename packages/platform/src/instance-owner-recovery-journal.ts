import {
  instanceOwnerRecoveryScopeSchema,
  parseInstanceOwnerRecoveryRecord,
  mergeInstanceOwnerRecoveryRecords,
  type InstanceOwnerRecoveryRecord,
} from "@essential-budget/core/instance-owner-recovery-state";
import { platformError } from "@essential-budget/core/errors";
import { instanceOwnerRecoveryRecordKey } from "./instance-owner-recovery-record-key.js";

export interface InstanceOwnerRecoveryJournal {
  read(): readonly InstanceOwnerRecoveryRecord[];
  put(intent: unknown): void;
  observe(intent: unknown, receipt: unknown): void;
}

/** Append-only exact originals and historical receipts; raw reset material never enters storage. */
export function createBrowserInstanceOwnerRecoveryJournal(
  storage: Storage,
  scopeInput: unknown,
): InstanceOwnerRecoveryJournal {
  const parsed = instanceOwnerRecoveryScopeSchema.safeParse(scopeInput);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = parsed.data,
    prefix = `essential-budget:instance-owner-recovery:v1:${scope.projectReference}:${scope.connectionId}:`;
  const get = storage.getItem.bind(storage),
    set = storage.setItem.bind(storage),
    enumerate = storage.key.bind(storage);

  function parse(intent: unknown, receipt: unknown) {
    try {
      return parseInstanceOwnerRecoveryRecord({
        version: 1,
        scope,
        intent,
        receipt,
      });
    } catch {
      throw platformError("invalid_input");
    }
  }
  function readKey(key: string) {
    let raw: string | null;
    try {
      raw = get(key);
    } catch {
      throw platformError("retry_later");
    }
    if (raw === null) return null;
    if (raw.length > 4096) throw platformError("invalid_input");
    try {
      const record = parseInstanceOwnerRecoveryRecord(JSON.parse(raw));
      if (
        record.scope.projectReference !== scope.projectReference ||
        record.scope.connectionId !== scope.connectionId ||
        key !== prefix + instanceOwnerRecoveryRecordKey(record)
      )
        throw platformError("invalid_input");
      return record;
    } catch {
      throw platformError("invalid_input");
    }
  }
  function read() {
    const keys: string[] = [];
    try {
      for (let index = 0; index < storage.length; index++) {
        const key = enumerate(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
    } catch {
      throw platformError("retry_later");
    }
    const records = new Map<string, InstanceOwnerRecoveryRecord>(),
      originals = new Set<string>();
    for (const key of keys) {
      const record = readKey(key);
      if (record === null) continue;
      const requestId = `${record.intent.instanceId}:${record.intent.requestId}`,
        previous = records.get(requestId);
      if (record.receipt === null) originals.add(requestId);
      try {
        records.set(
          requestId,
          previous
            ? mergeInstanceOwnerRecoveryRecords(previous, record)
            : record,
        );
      } catch {
        throw platformError("invalid_input");
      }
    }
    for (const requestId of records.keys())
      if (!originals.has(requestId)) throw platformError("invalid_input");
    return Object.freeze([...records.values()]);
  }
  function append(record: InstanceOwnerRecoveryRecord) {
    const key = prefix + instanceOwnerRecoveryRecordKey(record);
    if (readKey(key) !== null) return;
    try {
      set(key, JSON.stringify(record));
    } catch {
      throw platformError("retry_later");
    }
  }
  function compatible(record: InstanceOwnerRecoveryRecord) {
    const prior = read().find(
      (entry) =>
        entry.intent.instanceId === record.intent.instanceId &&
        entry.intent.requestId === record.intent.requestId,
    );
    if (prior) {
      try {
        mergeInstanceOwnerRecoveryRecords(prior, record);
      } catch {
        throw platformError("duplicate_request_mismatch");
      }
    }
    return prior;
  }
  return {
    read,
    put(intent) {
      const record = parse(intent, null);
      compatible(record);
      append(record);
    },
    observe(intent, receipt) {
      const record = parse(intent, receipt);
      if (record.receipt === null || !compatible(record))
        throw platformError("invalid_input");
      append(record);
    },
  };
}
