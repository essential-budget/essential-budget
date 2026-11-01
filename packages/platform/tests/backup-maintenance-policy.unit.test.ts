import { describe, expect, it } from "vitest";
import { backupMaintenanceRequest } from "../src/server/backup-maintenance-policy.js";
const request = {
  operation: "purge-snapshot",
  generationId: "00000000-0000-4000-8000-000000000001",
  limitRows: 256,
};
describe("service housekeeping request boundary", () => {
  it("uses one fixed own-project operation with a bounded receipt", () => {
    expect(backupMaintenanceRequest("a".repeat(20), request)).toEqual({
      url: `https://${"a".repeat(20)}.supabase.co/rest/v1/rpc/fn_backup_maintenance`,
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify({ request }),
      response: { kind: "worker", status: 200, format: "json", maximum: 16384 },
    });
    expect(() => backupMaintenanceRequest("bad", request)).toThrow(
      "invalid_input",
    );
    for (const input of [
      null,
      { ...request, url: "https://example.invalid" },
      { ...request, limitRows: 257 },
    ])
      expect(() => backupMaintenanceRequest("a".repeat(20), input)).toThrow(
        "invalid_input",
      );
  });
});
