import {
  instanceEmailConfigurationRecoveryScopeSchema,
  parseInstanceEmailConfigurationRecord,
  mergeInstanceEmailConfigurationRecords,
  instanceEmailConfigurationRecordKey,
  type InstanceEmailConfigurationRecord,
} from "@essential-budget/core/instance-email-configuration-recovery";
import { platformError } from "@essential-budget/core/errors";
import type { InstanceEmailConfigurationIntent } from "@essential-budget/core/instance-email-configuration";

export interface InstanceEmailConfigurationJournal {
  read(): Readonly<InstanceEmailConfigurationRecord>[];
  put(intent: InstanceEmailConfigurationIntent): void;
  observe(intent: InstanceEmailConfigurationIntent, receipt: unknown): void;
}

/** Immutable original and append-only public observations survive overlapping tabs without credentials. */
export function createBrowserInstanceEmailConfigurationJournal(
  storage: Storage,
  scopeInput: unknown,
): InstanceEmailConfigurationJournal {
  const parsed =
    instanceEmailConfigurationRecoveryScopeSchema.safeParse(scopeInput);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = Object.freeze(parsed.data),
    prefix = `essential-budget:instance-email-configuration:v1:${scope.projectReference}:${scope.instanceId}:${scope.actorId}:`;
  const get = storage.getItem.bind(storage),
    set = storage.setItem.bind(storage),
    enumerate = storage.key.bind(storage);
  function readKey(key: string) {
    const raw = get(key);
    if (raw === null) return null;
    if (raw.length > 8192) throw platformError("invalid_input");
    try {
      const record = parseInstanceEmailConfigurationRecord(JSON.parse(raw));
      if (
        record.scope.projectReference !== scope.projectReference ||
        record.scope.instanceId !== scope.instanceId ||
        record.scope.actorId !== scope.actorId ||
        key !== prefix + instanceEmailConfigurationRecordKey(record)
      )
        throw platformError("invalid_input");
      return record;
    } catch {
      throw platformError("invalid_input");
    }
  }
  function read() {
    const keys: string[] = [],
      records = new Map<string, Readonly<InstanceEmailConfigurationRecord>>();
    for (let index = 0; index < storage.length; index++) {
      const key = enumerate(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      const record = readKey(key);
      if (record === null) continue;
      const previous = records.get(record.intent.requestId);
      try {
        records.set(
          record.intent.requestId,
          previous
            ? mergeInstanceEmailConfigurationRecords(previous, record)
            : record,
        );
      } catch {
        throw platformError("invalid_input");
      }
    }
    return [...records.values()];
  }
  return {
    read,
    put(intent) {
      let record: Readonly<InstanceEmailConfigurationRecord>;
      try {
        record = parseInstanceEmailConfigurationRecord({
          version: 1,
          scope,
          intent,
          receipt: null,
        });
      } catch {
        throw platformError("invalid_input");
      }
      const key = prefix + instanceEmailConfigurationRecordKey(record),
        existing = readKey(key);
      if (existing !== null) {
        try {
          mergeInstanceEmailConfigurationRecords(existing, record);
        } catch {
          throw platformError("duplicate_request_mismatch");
        }
      } else set(key, JSON.stringify(record));
    },
    observe(intent, receipt) {
      let record: Readonly<InstanceEmailConfigurationRecord>,
        original: Readonly<InstanceEmailConfigurationRecord>;
      try {
        record = parseInstanceEmailConfigurationRecord({
          version: 1,
          scope,
          intent,
          receipt,
        });
        original = parseInstanceEmailConfigurationRecord({
          ...record,
          receipt: null,
        });
      } catch {
        throw platformError("invalid_input");
      }
      if (record.receipt === null) throw platformError("invalid_input");
      const existing = readKey(
        prefix + instanceEmailConfigurationRecordKey(original),
      );
      if (existing === null) throw platformError("invalid_input");
      try {
        mergeInstanceEmailConfigurationRecords(existing, record);
        for (const prior of read())
          if (prior.intent.requestId === record.intent.requestId)
            mergeInstanceEmailConfigurationRecords(prior, record);
      } catch {
        throw platformError("duplicate_request_mismatch");
      }
      const key = prefix + instanceEmailConfigurationRecordKey(record),
        prior = readKey(key);
      if (prior === null) set(key, JSON.stringify(record));
      else {
        try {
          mergeInstanceEmailConfigurationRecords(prior, record);
        } catch {
          throw platformError("duplicate_request_mismatch");
        }
      }
    },
  };
}
