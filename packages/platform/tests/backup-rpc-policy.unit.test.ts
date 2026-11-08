import { describe, expect, it } from "vitest";
import { backupRpcRequest } from "../src/server/backup-rpc-policy.js";
const id = "00000000-0000-4000-8000-000000000001";
const claim = { jobId: id, claimToken: id, claimFence: 1 };
describe("fixed scoped backup RPC plans", () => {
  it("uses one canonical endpoint and distinct bounded response sizes", () => {
    for (const request of [
      { ...claim, operation: "context" },
      { ...claim, operation: "catalog-prepare" },
      {
        ...claim,
        operation: "read",
        cursor: { row: 1, byte: 0 },
        limitBytes: 4194304,
      },
    ]) {
      const plan = backupRpcRequest("a".repeat(20), request);
      expect(JSON.parse(plan.body)).toEqual({ request });
      expect(plan).toEqual({
        url:
          "https://" +
          "a".repeat(20) +
          ".supabase.co/rest/v1/rpc/fn_backup_worker",
        method: "POST",
        contentType: "application/json",
        body: expect.any(String),
        response: {
          kind: "worker",
          status: 200,
          format: "json",
          maximum:
            request.operation === "read"
              ? 6291456
              : request.operation === "catalog-prepare"
                ? 524288
                : 16384,
        },
      });
    }
  });
  it("rejects malformed claims, unknown operations and arbitrary endpoints", () => {
    for (const request of [
      null,
      { ...claim, operation: "sql" },
      { ...claim, operation: "context", url: "https://invalid.example" },
    ])
      expect(() => backupRpcRequest("a".repeat(20), request)).toThrow(
        "invalid_input",
      );
    expect(() =>
      backupRpcRequest("invalid.example", { ...claim, operation: "context" }),
    ).toThrow();
  });
});
