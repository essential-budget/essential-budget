import { describe, expect, it } from "vitest";
import {
  backupCleanupRpcRequest,
  backupCleanupDeleteRequest,
  requireBackupCleanupDelete,
} from "../src/server/backup-object-cleanup-policy.js";
const reference = "a".repeat(20),
  origin = `https://${reference}.supabase.co`;
const object = {
  generationId: "00000000-0000-4000-8000-000000000001",
  id: "00000000-0000-4000-8000-000000000002",
};
const key = `${object.generationId}/${object.id}.age`;
const response = {
  kind: "worker",
  status: 200,
  format: "json",
  maximum: 16384,
};
describe("fixed private backup cleanup destinations", () => {
  it("uses exact own-project RPC and one canonical deletion prefix", () => {
    expect(backupCleanupRpcRequest(reference, { operation: "claim" })).toEqual({
      url: origin + "/rest/v1/rpc/fn_backup_object_cleanup",
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify({ request: { operation: "claim" } }),
      response,
    });
    expect(backupCleanupDeleteRequest(reference, object)).toEqual({
      url: origin + "/storage/v1/object/eb-backups",
      method: "DELETE",
      contentType: "application/json",
      body: JSON.stringify({ prefixes: [key] }),
      response,
    });
    expect(() =>
      backupCleanupRpcRequest(reference, {
        operation: "claim",
        url: "https://example.invalid",
      }),
    ).toThrow("invalid_input");
    expect(() =>
      backupCleanupRpcRequest("bad", { operation: "claim" }),
    ).toThrow("invalid_input");
    expect(() =>
      backupCleanupDeleteRequest(reference, { ...object, prefix: "../" }),
    ).toThrow("invalid_input");
    expect(() => backupCleanupDeleteRequest("bad", object)).toThrow(
      "invalid_input",
    );
  });
  it("accepts only empty or exact-key deletion acknowledgements before independent readback", () => {
    expect(() => requireBackupCleanupDelete(object, [])).not.toThrow();
    expect(() =>
      requireBackupCleanupDelete(object, [{ name: key }]),
    ).not.toThrow();
    expect(() =>
      requireBackupCleanupDelete(object, [
        { name: key, bucket_id: "eb-backups", metadata: { size: 500 } },
      ]),
    ).not.toThrow();
    for (const reply of [
      null,
      {},
      [{ name: object.id }],
      [{ name: key, bucket_id: "eb-images" }],
      [{ name: key }, { name: key }],
      [{ name: "../" + key }],
    ])
      expect(() => requireBackupCleanupDelete(object, reply)).toThrow(
        "transport_outcome_unknown",
      );
    expect(() => requireBackupCleanupDelete(null, [])).toThrow("invalid_input");
  });
});
