import { describe, expect, it } from "vitest";
import {
  backupDownloadLeaseRequestSchema,
  backupDownloadLeaseResultSchema,
  requireBackupDownloadLease,
  requireBackupDownloadExpiry,
  requireBackupDownloadRenewal,
} from "../src/backup-download-lease.js";
import { id } from "./fixtures.js";
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id(4),
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: btoa(header + "x".repeat(107)),
  identitySha256: "a".repeat(64),
};
const begin = {
  operation: "begin",
  requestId: id(1),
  budgetId: id(2),
  generationId: id(3),
};
const ready = {
  state: "download-ready",
  requestId: id(1),
  downloadId: id(5),
  budgetId: id(2),
  generationId: id(3),
  capturedAt: "2026-11-01T12:00:00.000Z",
  expiresAt: "2026-11-01T12:02:00.000Z",
  rowCount: 3,
  byteCount: 300,
  imageCount: 1,
  material,
  root: { id: id(6), ciphertextBytes: 512, ciphertextSha256: "b".repeat(64) },
};
const ended = { state: "download-ended", downloadId: id(5), requestId: id(1) };
describe("owner-scoped hosted download lease contracts", () => {
  it("validates exact request/result correlation through begin, inspection, renewal and release", () => {
    expect(requireBackupDownloadLease(begin, ready)).toEqual(ready);
    expect(requireBackupDownloadLease(begin, ended)).toEqual(ended);
    for (const operation of ["inspect", "renew"]) {
      expect(
        requireBackupDownloadLease({ operation, downloadId: id(5) }, ready),
      ).toEqual(ready);
      expect(
        requireBackupDownloadLease({ operation, downloadId: id(5) }, ended),
      ).toEqual(ended);
    }
    expect(
      requireBackupDownloadLease(
        { operation: "release", downloadId: id(5) },
        ended,
      ),
    ).toEqual(ended);
    expect(
      requireBackupDownloadLease(begin, { state: "download-unavailable" }),
    ).toEqual({ state: "download-unavailable" });
  });
  it("rejects forged authority, destinations, plaintext and inconsistent captured counts", () => {
    for (const input of [
      null,
      {},
      { ...begin, actorId: id(9) },
      { ...begin, requestId: "bad" },
      { operation: "inspect", downloadId: id(5), budgetId: id(2) },
      { operation: "delete", downloadId: id(5) },
    ])
      expect(backupDownloadLeaseRequestSchema.safeParse(input).success).toBe(
        false,
      );
    for (const value of [
      { ...ready, imageCount: 4 },
      { ...ready, rowCount: 0 },
      { ...ready, byteCount: 2 },
      { ...ready, capturedAt: ready.expiresAt },
      { ...ready, expiresAt: "bad" },
      { ...ready, rows: [{ balance: 500 }] },
      { ...ready, material: { ...material, privateIdentity: "private" } },
      { ...ready, root: { ...ready.root, ciphertextBytes: 1 } },
    ])
      expect(backupDownloadLeaseResultSchema.safeParse(value).success).toBe(
        false,
      );
  });
  it("refuses mismatched committed identity and unexpected release metadata", () => {
    expect(() => requireBackupDownloadLease(null, ready)).toThrow(
      "invalid_input",
    );
    for (const reply of [
      null,
      { ...ready, requestId: id(8) },
      { ...ready, budgetId: id(8) },
      { ...ready, generationId: id(8) },
      { ...ended, requestId: id(8) },
    ])
      expect(() => requireBackupDownloadLease(begin, reply)).toThrow(
        "invalid_input",
      );
    expect(() =>
      requireBackupDownloadLease(
        { operation: "inspect", downloadId: id(8) },
        ready,
      ),
    ).toThrow("invalid_input");
    expect(() =>
      requireBackupDownloadLease(
        { operation: "release", downloadId: id(5) },
        ready,
      ),
    ).toThrow("invalid_input");
  });
  it("bounds expiry work and ties its receipt to the requested maximum", () => {
    for (const releasedCount of [0, 256])
      expect(
        requireBackupDownloadExpiry(
          { limitRows: 256 },
          { state: "downloads-expired", releasedCount },
        ),
      ).toEqual({ state: "downloads-expired", releasedCount });
    for (const request of [
      null,
      { limitRows: 0 },
      { limitRows: 257 },
      { limitRows: 1.5 },
      { limitRows: 1, actorId: id(1) },
    ])
      expect(() =>
        requireBackupDownloadExpiry(request, {
          state: "downloads-expired",
          releasedCount: 0,
        }),
      ).toThrow("invalid_input");
    for (const reply of [
      null,
      { state: "downloads-expired", releasedCount: 257 },
      { state: "downloads-expired", releasedCount: 2 },
    ])
      expect(() =>
        requireBackupDownloadExpiry({ limitRows: 1 }, reply),
      ).toThrow("invalid_input");
  });
  it("renews only the expiry of an immutable captured download", () => {
    const renewed = { ...ready, expiresAt: "2026-11-01T12:03:00.000Z" };
    expect(requireBackupDownloadRenewal(ready, renewed)).toEqual(renewed);
    expect(requireBackupDownloadRenewal(ready, ready)).toEqual(ready);
    expect(() => requireBackupDownloadRenewal(null, ready)).toThrow(
      "invalid_input",
    );
    expect(() => requireBackupDownloadRenewal(ended, ready)).toThrow(
      "invalid_input",
    );
    for (const change of [
      null,
      ended,
      { state: "download-unavailable" },
      { ...ready, expiresAt: "2026-11-01T12:01:00.000Z" },
      { ...ready, downloadId: id(8) },
      { ...ready, requestId: id(8) },
      { ...ready, budgetId: id(8) },
      { ...ready, generationId: id(8) },
      { ...ready, capturedAt: "2026-11-01T11:59:00.000Z" },
      { ...ready, rowCount: 4 },
      { ...ready, byteCount: 301 },
      { ...ready, imageCount: 2 },
      { ...ready, material: { ...material, keyId: id(8) } },
      { ...ready, root: { ...ready.root, ciphertextSha256: "c".repeat(64) } },
    ])
      expect(() => requireBackupDownloadRenewal(ready, change)).toThrow(
        "invalid_input",
      );
  });
});
