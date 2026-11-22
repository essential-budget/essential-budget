import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { parseInstanceMemberResetIssueRecord } from "@essential-budget/core/instance-member-reset-issue-recovery";

/** Content addressing preserves conflicting concurrent originals instead of overwriting either. */
export function instanceMemberResetIssueRecordKey(input: unknown): string {
  const record = parseInstanceMemberResetIssueRecord(input);
  const digest = bytesToHex(
    sha256(new TextEncoder().encode(JSON.stringify(record))),
  );
  return `${record.intent.requestId}:${digest}`;
}
