import {
  instanceMemberResetIssueRecoveryScopeSchema,
  parseInstanceMemberResetIssueRecord,
  mergeInstanceMemberResetIssueRecords,
  type InstanceMemberResetIssueRecord,
} from "@essential-budget/core/instance-member-reset-issue-recovery";
import { platformError } from "@essential-budget/core/errors";
import { instanceMemberResetIssueRecordKey } from "./instance-member-reset-issue-record-key.js";

export interface InstanceMemberResetIssueJournal {
  read(): readonly InstanceMemberResetIssueRecord[];
  put(intent: unknown): void;
  observe(intent: unknown, receipt: unknown): void;
}

/** Append-only exact originals and historical receipts; raw reset material never enters storage. */
export function createBrowserInstanceMemberResetIssueJournal(
  storage: Storage,
  scopeInput: unknown,
): InstanceMemberResetIssueJournal {
  const parsed =
    instanceMemberResetIssueRecoveryScopeSchema.safeParse(scopeInput);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = parsed.data,
    prefix = `essential-budget:instance-member-reset-issue:v1:${scope.projectReference}:${scope.instanceId}:${scope.actorId}:`;
  const get = storage.getItem.bind(storage),
    set = storage.setItem.bind(storage),
    enumerate = storage.key.bind(storage);

  function parse(intent: unknown, receipt: unknown) {
    try {
      return parseInstanceMemberResetIssueRecord({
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
      const record = parseInstanceMemberResetIssueRecord(JSON.parse(raw));
      if (
        record.scope.projectReference !== scope.projectReference ||
        record.scope.instanceId !== scope.instanceId ||
        record.scope.actorId !== scope.actorId ||
        key !== prefix + instanceMemberResetIssueRecordKey(record)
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
    const records = new Map<string, InstanceMemberResetIssueRecord>(),
      originals = new Set<string>();
    for (const key of keys) {
      const record = readKey(key);
      if (record === null) continue;
      const requestId = record.intent.requestId,
        previous = records.get(requestId);
      if (record.receipt === null) originals.add(requestId);
      try {
        records.set(
          requestId,
          previous
            ? mergeInstanceMemberResetIssueRecords(previous, record)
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
  function append(record: InstanceMemberResetIssueRecord) {
    const key = prefix + instanceMemberResetIssueRecordKey(record);
    if (readKey(key) !== null) return;
    try {
      set(key, JSON.stringify(record));
    } catch {
      throw platformError("retry_later");
    }
  }
  function compatible(record: InstanceMemberResetIssueRecord) {
    const prior = read().find(
      (entry) => entry.intent.requestId === record.intent.requestId,
    );
    if (prior) {
      try {
        mergeInstanceMemberResetIssueRecords(prior, record);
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
