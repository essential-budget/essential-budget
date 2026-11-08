import { describe, expect, it } from "vitest";
import { backupJobRequest } from "../src/server/backup-job-policy.js";
const reference = "a".repeat(20);
const request = {
  operation: "next",
  jobId: "00000000-0000-4000-8000-000000000001",
  claimToken: "00000000-0000-4000-8000-000000000002",
  claimFence: 1,
};
describe("fixed backup scheduler service destination", () => {
  it("binds next and known failure requests to one own-project bounded RPC", () => {
    for (const input of [
      request,
      { ...request, operation: "fail", errorCode: "invalid_image" },
    ]) {
      const plan = backupJobRequest(reference, input);
      expect({ ...plan, body: JSON.parse(plan.body) }).toEqual({
        url: `https://${reference}.supabase.co/rest/v1/rpc/fn_backup_job`,
        method: "POST",
        contentType: "application/json",
        body: { request: input },
        response: {
          kind: "worker",
          status: 200,
          format: "json",
          maximum: 16384,
        },
      });
    }
  });
  it("refuses malformed requests and destinations before credentials enter effects", () => {
    for (const input of [
      null,
      {},
      { ...request, url: "https://example.invalid" },
      { ...request, operation: "publish" },
    ])
      expect(() => backupJobRequest(reference, input)).toThrow("invalid_input");
    expect(() => backupJobRequest("bad", request)).toThrow("invalid_input");
  });
});
