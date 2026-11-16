import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { parseInstanceMemberResetRecord } from "@essential-budget/core/instance-member-reset-recovery";

/** Content addressing preserves conflicting overlapping observations instead of overwriting them. */
export function instanceMemberResetRecordKey(input: unknown): string {
  const record = parseInstanceMemberResetRecord(input);
  const digest = bytesToHex(
    sha256(new TextEncoder().encode(JSON.stringify(record))),
  );
  return `${record.intent.requestId}:${digest}`;
}
