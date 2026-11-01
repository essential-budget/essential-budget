import { describe, expect, it } from "vitest";
import { backupRetentionRequest } from "../src/server/backup-retention-policy.js";
const reference = "a".repeat(20),
  generationId = "00000000-0000-4000-8000-000000000001";
describe("fixed hosted retention destinations", () => {
  it("constructs bounded retirement and expired-download requests", () => {
    for (const [operation, rpc, request] of [
      ["retire", "fn_backup_retire", { generationId, limitRows: 256 }],
      ["expire", "fn_backup_download_expire", { limitRows: 1 }],
      ["discard", "fn_backup_discard", { generationId, limitRows: 256 }],
    ] as const)
      expect(backupRetentionRequest(reference, operation, request)).toEqual({
        url: `https://${reference}.supabase.co/rest/v1/rpc/${rpc}`,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ request }),
        response: {
          kind: "worker",
          status: 200,
          format: "json",
          maximum: 16384,
        },
      });
  });
  it("refuses malformed authority, operation, target, limits and project references", () => {
    for (const operation of [null, "delete", "fn_backup_retire"])
      expect(() => backupRetentionRequest(reference, operation, {})).toThrow(
        "invalid_input",
      );
    for (const operation of ["retire", "expire", "discard"])
      for (const input of [
        null,
        {},
        { limitRows: 257 },
        { generationId, limitRows: 1, url: "https://example.invalid" },
      ])
        expect(() =>
          backupRetentionRequest(reference, operation, input),
        ).toThrow("invalid_input");
    expect(() =>
      backupRetentionRequest("bad", "expire", { limitRows: 1 }),
    ).toThrow("invalid_input");
  });
});
