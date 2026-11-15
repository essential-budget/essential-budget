import {
  hostedConnectionSchema,
  acceptedInstanceAdmissionRecord,
  parseInstanceAdmissionRecord,
  parseInstanceAdmissionIntent,
  sameInstanceAdmissionRecord,
  sameInstanceAdmissionIntent,
  uuidSchema,
  type InstanceAdmissionIntent,
  type InstanceAdmissionRecord,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

export interface InstanceAdmissionJournal {
  read(): unknown[];
  put(intent: InstanceAdmissionIntent): void;
  accept(intent: InstanceAdmissionIntent, receipt: unknown): void;
  remove(requestId: string): void;
}

/** Distinct original requests survive concurrent tabs; only their exact keys can be retired. */
export function createBrowserInstanceAdmissionJournal(
  storage: Storage,
  connectionInput: unknown,
  userInput: string | null,
): InstanceAdmissionJournal {
  const parsed = hostedConnectionSchema.safeParse(connectionInput);
  const user = uuidSchema.nullable().safeParse(userInput);
  if (!parsed.success || !user.success) throw platformError("invalid_input");
  const connection = parsed.data,
    userId = user.data;
  const prefix = `essential-budget:instance-admission:v1:${connection.projectReference}:${connection.id}:${userId ?? "new"}:`;
  const get = storage.getItem.bind(storage),
    set = storage.setItem.bind(storage),
    remove = storage.removeItem.bind(storage),
    enumerate = storage.key.bind(storage);
  function validate(input: unknown) {
    try {
      const intent = parseInstanceAdmissionIntent(input);
      if (
        intent.projectReference !== connection.projectReference ||
        intent.connectionId !== connection.id ||
        (intent.kind === "existing-account"
          ? intent.userId !== userId
          : userId !== null)
      )
        throw platformError("invalid_input");
      return intent;
    } catch {
      throw platformError("invalid_input");
    }
  }
  function readKey(key: string) {
    const raw = get(key);
    if (raw === null) return null;
    if (raw.length > 4096) throw platformError("invalid_input");
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw platformError("invalid_input");
    }
    let record: Readonly<InstanceAdmissionRecord>;
    try {
      record = parseInstanceAdmissionRecord(value);
    } catch {
      throw platformError("invalid_input");
    }
    validate(record.intent);
    if (key !== prefix + record.intent.requestId)
      throw platformError("invalid_input");
    return record;
  }
  return {
    read() {
      const keys: string[] = [],
        values: Readonly<InstanceAdmissionRecord>[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = enumerate(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const record = readKey(key);
        if (record !== null) values.push(record);
      }
      return values;
    },
    put(input) {
      const intent = validate(input),
        key = prefix + intent.requestId,
        existing = readKey(key);
      if (
        existing !== null &&
        !sameInstanceAdmissionIntent(intent, existing.intent)
      )
        throw platformError("duplicate_request_mismatch");
      // A replay must never erase a confirmed receipt or rewrite a legacy original.
      if (existing === null)
        set(key, JSON.stringify(parseInstanceAdmissionRecord(intent)));
    },
    accept(input, receipt) {
      const intent = validate(input),
        key = prefix + intent.requestId;
      const existing = readKey(key);
      if (
        existing === null ||
        !sameInstanceAdmissionIntent(intent, existing.intent)
      )
        throw platformError("duplicate_request_mismatch");
      let accepted: Readonly<InstanceAdmissionRecord>;
      try {
        accepted = acceptedInstanceAdmissionRecord(intent, receipt);
      } catch {
        throw platformError("invalid_input");
      }
      if (
        existing.receipt !== null &&
        !sameInstanceAdmissionRecord(existing, accepted)
      )
        throw platformError("duplicate_request_mismatch");
      if (existing.receipt === null) set(key, JSON.stringify(accepted));
    },
    remove(requestId) {
      const parsed = uuidSchema.safeParse(requestId);
      if (!parsed.success) throw platformError("invalid_input");
      remove(prefix + parsed.data);
    },
  };
}
