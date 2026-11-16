import {
  instanceInvitationEmailRecoveryScopeSchema,
  parseInstanceInvitationEmailRecord,
  mergeInstanceInvitationEmailRecords,
  instanceInvitationEmailRecordKey,
  type InstanceInvitationEmailRecord,
} from "@essential-budget/core/instance-invitation-email-recovery";
import { platformError } from "@essential-budget/core/errors";
import type { InstanceInvitationEmailIntent } from "@essential-budget/core/instance-invitation-email";

export interface InstanceInvitationEmailJournal {
  read(): Readonly<InstanceInvitationEmailRecord>[];
  put(intent: InstanceInvitationEmailIntent): void;
  observe(intent: InstanceInvitationEmailIntent, receipt: unknown): void;
}

/** Immutable original and append-only public observations survive overlapping tabs without raw tokens. */
export function createBrowserInstanceInvitationEmailJournal(
  storage: Storage,
  scopeInput: unknown,
): InstanceInvitationEmailJournal {
  const parsed =
    instanceInvitationEmailRecoveryScopeSchema.safeParse(scopeInput);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = Object.freeze(parsed.data),
    prefix = `essential-budget:instance-invitation-email:v1:${scope.projectReference}:${scope.instanceId}:${scope.actorId}:`;
  const get = storage.getItem.bind(storage),
    set = storage.setItem.bind(storage),
    enumerate = storage.key.bind(storage);
  function readKey(key: string) {
    const raw = get(key);
    if (raw === null) return null;
    if (raw.length > 4096) throw platformError("invalid_input");
    try {
      const record = parseInstanceInvitationEmailRecord(JSON.parse(raw));
      if (
        record.scope.projectReference !== scope.projectReference ||
        record.scope.instanceId !== scope.instanceId ||
        record.scope.actorId !== scope.actorId ||
        key !== prefix + instanceInvitationEmailRecordKey(record)
      )
        throw platformError("invalid_input");
      return record;
    } catch {
      throw platformError("invalid_input");
    }
  }
  function read() {
    const keys: string[] = [],
      records = new Map<string, Readonly<InstanceInvitationEmailRecord>>();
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
            ? mergeInstanceInvitationEmailRecords(previous, record)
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
      let record: Readonly<InstanceInvitationEmailRecord>;
      try {
        record = parseInstanceInvitationEmailRecord({
          version: 1,
          scope,
          intent,
          receipt: null,
        });
      } catch {
        throw platformError("invalid_input");
      }
      const key = prefix + instanceInvitationEmailRecordKey(record),
        existing = readKey(key);
      if (existing !== null) {
        try {
          mergeInstanceInvitationEmailRecords(existing, record);
        } catch {
          throw platformError("duplicate_request_mismatch");
        }
      } else set(key, JSON.stringify(record));
    },
    observe(intent, receipt) {
      let record: Readonly<InstanceInvitationEmailRecord>,
        original: Readonly<InstanceInvitationEmailRecord>;
      try {
        record = parseInstanceInvitationEmailRecord({
          version: 1,
          scope,
          intent,
          receipt,
        });
        original = parseInstanceInvitationEmailRecord({
          ...record,
          receipt: null,
        });
      } catch {
        throw platformError("invalid_input");
      }
      if (record.receipt === null) throw platformError("invalid_input");
      const existing = readKey(
        prefix + instanceInvitationEmailRecordKey(original),
      );
      if (existing === null) throw platformError("invalid_input");
      try {
        mergeInstanceInvitationEmailRecords(existing, record);
        for (const prior of read())
          if (prior.intent.requestId === record.intent.requestId)
            mergeInstanceInvitationEmailRecords(prior, record);
      } catch {
        throw platformError("duplicate_request_mismatch");
      }
      const key = prefix + instanceInvitationEmailRecordKey(record),
        prior = readKey(key);
      if (prior === null) set(key, JSON.stringify(record));
      else {
        try {
          mergeInstanceInvitationEmailRecords(prior, record);
        } catch {
          throw platformError("duplicate_request_mismatch");
        }
      }
    },
  };
}
