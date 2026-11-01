import { describe, expect, it } from "vitest";
import {
  backupStorageKey,
  backupStorageRequest,
  backupStorageAbsent,
  requireBackupUploadReply,
  type BackupStorageOperation,
} from "../src/server/backup-storage-policy.js";
const id = "00000000-0000-4000-8000-000000000001",
  generationId = "00000000-0000-4000-8000-000000000002",
  reference = "a".repeat(20);
const object = { id, generationId },
  key = `${generationId}/${id}.age`;
describe("private immutable backup Storage policy", () => {
  it("builds only fixed opaque paths with immutable upload/read operations", () => {
    expect(backupStorageKey(object)).toBe(key);
    expect(backupStorageRequest(reference, "read", object)).toEqual({
      url: `https://${reference}.supabase.co/storage/v1/object/authenticated/eb-backups/${key}`,
      method: "GET",
      response: { kind: "storage-read", maximum: 4195512 },
    });
    expect(backupStorageRequest(reference, "upload", object)).toEqual({
      url: `https://${reference}.supabase.co/storage/v1/object/eb-backups/${key}`,
      method: "POST",
      response: { kind: "storage-write" },
    });
    for (const input of [
      null,
      { ...object, path: "../outside" },
      { ...object, id: "../outside" },
      { ...object, generationId: "https://example.invalid" },
    ])
      expect(() => backupStorageKey(input)).toThrow("invalid_input");
    expect(() =>
      backupStorageRequest(
        reference,
        "overwrite" as BackupStorageOperation,
        object,
      ),
    ).toThrow("invalid_input");
    expect(() =>
      backupStorageRequest("example.invalid", "read", object),
    ).toThrow();
  });
  it("requires the exact acknowledged bucket/key, while leaving byte verification separate", () => {
    expect(() =>
      requireBackupUploadReply(object, { Key: `eb-backups/${key}` }),
    ).not.toThrow();
    expect(() =>
      requireBackupUploadReply(object, { Key: `eb-backups/${key}`, Id: id }),
    ).not.toThrow();
    for (const body of [
      null,
      { Key: key },
      { Key: `other/${key}` },
      { Key: `eb-backups/${generationId}/${generationId}.age` },
      { Key: `eb-backups/${key}`, Id: "bad" },
      { Key: "x".repeat(101) },
    ])
      expect(() => requireBackupUploadReply(object, body)).toThrow(
        "transport_outcome_unknown",
      );
  });
  it("recognizes exact modern and legacy object absence without conflating bucket/auth errors", () => {
    for (const [status, body] of [
      [400, { statusCode: "404", error: "not_found" }],
      [404, { statusCode: 404, error: "not_found", code: "NoSuchKey" }],
      [404, { code: "NoSuchKey", message: "absent" }],
    ])
      expect(backupStorageAbsent(status as number, body)).toBe(true);
    for (const body of [
      null,
      {},
      { code: "NoSuchBucket" },
      { code: "AccessDenied" },
      { code: "NoSuchKey", error: "AccessDenied" },
      { code: "NoSuchKey", statusCode: 403 },
      { error: "not_found" },
      { statusCode: "404", error: "not_found", code: "NoSuchBucket" },
    ])
      expect(backupStorageAbsent(404, body)).toBe(false);
    for (const status of [200, 401, 403, 500])
      expect(
        backupStorageAbsent(status, {
          code: "NoSuchKey",
          statusCode: 404,
          error: "not_found",
        }),
      ).toBe(false);
    expect(backupStorageAbsent(400, { code: "NoSuchKey" })).toBe(false);
  });
});
