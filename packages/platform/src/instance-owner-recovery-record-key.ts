import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { parseInstanceOwnerRecoveryRecord } from "@essential-budget/core/instance-owner-recovery-state";

/** Content addressing preserves conflicting concurrent originals instead of overwriting either. */
export function instanceOwnerRecoveryRecordKey(input: unknown): string {
  const record = parseInstanceOwnerRecoveryRecord(input);
  const digest = bytesToHex(
    sha256(new TextEncoder().encode(JSON.stringify(record))),
  );
  return `${record.intent.instanceId}:${record.intent.requestId}:${digest}`;
}
