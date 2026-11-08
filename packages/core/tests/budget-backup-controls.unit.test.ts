import { describe, expect, it } from "vitest";
import {
  budgetBackupPageRequest,
  budgetBackupIntentSchema,
  requireBudgetBackupReceipt,
  requireBudgetBackupJob,
  requireBudgetBackupCancellation,
  budgetBackupKeyState,
} from "../src/budget-backup-controls.js";
const id = "00000000-0000-4000-8000-000000000001";
const now = "2026-10-18T00:00:00.000Z";
const job = {
  id,
  scope: { kind: "budget", id },
  kind: "backup.generate",
  state: "queued",
  attempts: 0,
  maxAttempts: 5,
  nextRunAt: now,
  progressDone: 0,
  progressTotal: null,
  cancelRequestedAt: null,
  finishedAt: null,
  error: null,
  createdAt: now,
  updatedAt: now,
  version: 1,
};

const other = "00000000-0000-4000-8000-000000000002";
const intent = { requestId: id, budgetId: id },
  receipt = { requestId: id, jobId: id };
const key = {
  format: "essential-budget-recovery-key-v1",
  keyId: id,
  budgetId: id,
  recipient: "age1" + "q".repeat(58),
  identitySha256: "a".repeat(64),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(107),
  ),
  version: 1,
  createdAt: now,
};
describe("current-budget backup controls", () => {
  it("retains only nonsecret request identity and binds the committed receipt", () => {
    expect(budgetBackupIntentSchema.parse(intent)).toEqual(intent);
    for (const extra of [{ passphrase: "synthetic" }, { rows: [] }, { key }])
      expect(
        budgetBackupIntentSchema.safeParse({ ...intent, ...extra }).success,
      ).toBe(false);
    expect(requireBudgetBackupReceipt(intent, receipt)).toEqual(receipt);
    for (const value of [
      null,
      { ...receipt, requestId: other },
      { ...receipt, jobId: "invalid" },
    ])
      expect(() => requireBudgetBackupReceipt(intent, value)).toThrow();
  });
  it("requires the exact budget generation job instead of accepting another authorized job", () => {
    expect(requireBudgetBackupJob(job, id, id)).toEqual(job);
    for (const change of [
      { id: other },
      { kind: "backup.restore" },
      { scope: { kind: "personal", id } },
      { scope: { kind: "budget", id: other } },
    ])
      expect(() =>
        requireBudgetBackupJob({ ...job, ...change }, id, id),
      ).toThrow();
    expect(() => requireBudgetBackupJob(job, "invalid", id)).toThrow();
    expect(() => requireBudgetBackupJob(job, id, "invalid")).toThrow();
  });
  it("correlates cancellation without declaring a running job cancelled", () => {
    const request = { requestId: id, jobId: id, expectedVersion: 1 },
      reply = { requestId: id, job };
    expect(requireBudgetBackupCancellation(reply, id, request)).toEqual(job);
    expect(() =>
      requireBudgetBackupCancellation(
        { ...reply, requestId: other },
        id,
        request,
      ),
    ).toThrow();
    expect(() =>
      requireBudgetBackupCancellation(
        { ...reply, job: { ...job, id: other } },
        id,
        request,
      ),
    ).toThrow();
  });
  it("distinguishes missing setup from configured material and rejects a different budget", () => {
    expect(budgetBackupKeyState({ state: "missing", budgetId: id }, id)).toBe(
      "missing",
    );
    expect(budgetBackupKeyState({ state: "ready", key }, id)).toBe("ready");
    for (const value of [
      null,
      { state: "missing", budgetId: other },
      { state: "ready", key: { ...key, budgetId: other } },
    ])
      expect(() => budgetBackupKeyState(value, id)).toThrow();
  });
  it("binds bounded history pages to an explicit budget and cursor", () => {
    expect(budgetBackupPageRequest(id)).toEqual({
      budgetId: id,
      limit: 50,
      cursor: null,
    });
    const cursor = { id: other, createdAt: now };
    expect(budgetBackupPageRequest(id, cursor)).toEqual({
      budgetId: id,
      limit: 50,
      cursor,
    });
    expect(() => budgetBackupPageRequest("invalid")).toThrow();
    expect(() =>
      budgetBackupPageRequest(id, { ...cursor, createdAt: "invalid" }),
    ).toThrow();
  });
});
