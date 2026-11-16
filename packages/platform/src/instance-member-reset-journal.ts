import {
  instanceMemberResetRecoveryScopeSchema,
  parseInstanceMemberResetRecord,
  mergeInstanceMemberResetRecords,
  type InstanceMemberResetRecord,
} from "@essential-budget/core/instance-member-reset-recovery";
import { platformError } from "@essential-budget/core/errors";
import { instanceMemberResetRecordKey } from "./instance-member-reset-record-key.js";

export interface InstanceMemberResetJournal {
  read(): readonly InstanceMemberResetRecord[];
  put(intent: unknown): void;
  observe(intent: unknown, outcome: unknown): void;
}

/** Append-only originals and observations; storage never authenticates recovery or authorizes retry. */
export function createBrowserInstanceMemberResetJournal(
  storage: Storage,
  scopeInput: unknown,
): InstanceMemberResetJournal {
  const parsed = instanceMemberResetRecoveryScopeSchema.safeParse(scopeInput);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = parsed.data,
    prefix = `essential-budget:instance-member-reset:v1:${scope.projectReference}:${scope.connectionId}:${scope.userId ?? "signed-out"}:`;
  const get = storage.getItem.bind(storage),
    set = storage.setItem.bind(storage),
    enumerate = storage.key.bind(storage);

  function parse(intent: unknown, outcome: unknown) {
    try {
      return parseInstanceMemberResetRecord({
        version: 1,
        scope,
        intent,
        outcome,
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
      const record = parseInstanceMemberResetRecord(JSON.parse(raw));
      if (
        record.scope.projectReference !== scope.projectReference ||
        record.scope.connectionId !== scope.connectionId ||
        record.scope.userId !== scope.userId ||
        key !== prefix + instanceMemberResetRecordKey(record)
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
    const records = new Map<string, InstanceMemberResetRecord>(),
      originals = new Set<string>();
    for (const key of keys) {
      const record = readKey(key);
      if (record === null) continue;
      const requestId = record.intent.requestId,
        previous = records.get(requestId);
      if (record.outcome === null) originals.add(requestId);
      try {
        records.set(
          requestId,
          previous ? mergeInstanceMemberResetRecords(previous, record) : record,
        );
      } catch {
        throw platformError("invalid_input");
      }
    }
    for (const requestId of records.keys())
      if (!originals.has(requestId)) throw platformError("invalid_input");
    return Object.freeze([...records.values()]);
  }
  function append(record: InstanceMemberResetRecord) {
    const key = prefix + instanceMemberResetRecordKey(record);
    if (readKey(key) !== null) return;
    try {
      set(key, JSON.stringify(record));
    } catch {
      throw platformError("retry_later");
    }
  }
  function compatible(record: InstanceMemberResetRecord) {
    const prior = read().find(
      (entry) => entry.intent.requestId === record.intent.requestId,
    );
    if (prior) {
      try {
        mergeInstanceMemberResetRecords(prior, record);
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
    observe(intent, outcome) {
      const record = parse(intent, outcome);
      if (record.outcome === null || !compatible(record))
        throw platformError("invalid_input");
      append(record);
    },
  };
}
