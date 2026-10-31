import { describe, expect, it } from "vitest";
import { workerPostRequest } from "../src/server/worker-post-policy.js";
import { deliveryFixture } from "./delivery-fixture.js";
const reference = "abcdefghijklmnopqrst";
const base = `https://${reference}.supabase.co`;
const id = "00000000-0000-4000-8000-000000000001";
const job = { jobId: id, claimToken: id, claimFence: 1 };
describe("fixed privileged worker destinations", () => {
  it("pins one bounded maintenance RPC and rejects caller-selected retention settings", () => {
    expect(workerPostRequest(reference, "change-prune", {})).toEqual({
      url: base + "/rest/v1/rpc/fn_changes_prune",
      body: '{"request":{}}',
      status: 200,
      responseBytes: 16384,
      format: "json",
    });
    expect(() =>
      workerPostRequest(reference, "change-prune", { before: "tomorrow" }),
    ).toThrow();
    expect(() =>
      workerPostRequest(reference, "change-prune", { limit: 100000 }),
    ).toThrow();
  });

  it("preserves the three exact job RPC contracts", () => {
    for (const [operation, input, name] of [
      ["job-claim", {}, "claim"],
      ["job-run", { ...job, batchSize: 200 }, "run"],
      ["job-yield", job, "yield"],
    ] as const) {
      expect(workerPostRequest(reference, operation, input)).toEqual({
        url: `${base}/rest/v1/rpc/fn_job_${name}`,
        body: JSON.stringify({ request: input }),
        status: 200,
        responseBytes: 16384,
        format: "json",
      });
    }
  });
  it("separates bounded delivery claims, finishes and private Broadcast", () => {
    const claim = deliveryFixture();
    const request = {
      claims: claim.claims.map(
        ({ scope, revision, claimToken, claimFence }) => ({
          scope,
          revision,
          claimToken,
          claimFence,
        }),
      ),
      outcome: "accepted",
    };
    expect(workerPostRequest(reference, "delivery-claim", {})).toEqual({
      url: base + "/rest/v1/rpc/fn_change_delivery_claim",
      body: '{"request":{}}',
      status: 200,
      responseBytes: 262144,
      format: "json",
    });
    expect(workerPostRequest(reference, "delivery-finish", request)).toEqual({
      url: base + "/rest/v1/rpc/fn_change_delivery_finish",
      body: JSON.stringify({ request }),
      status: 200,
      responseBytes: 16384,
      format: "json",
    });
    expect(workerPostRequest(reference, "broadcast", claim)).toEqual({
      url: base + "/realtime/v1/api/broadcast",
      body: JSON.stringify({
        messages: claim.claims.map((entry) => entry.message),
      }),
      status: 202,
      responseBytes: 0,
      format: "empty",
    });
  });
  it("fits the maximum encoded hint batch and excludes worker credentials", () => {
    const batch = deliveryFixture(4, 200);
    const request = workerPostRequest(reference, "broadcast", batch);
    expect(new TextEncoder().encode(request.body).byteLength).toBeLessThan(
      262144,
    );
    expect(request.body).not.toContain("claimToken");
    expect(request.body).not.toContain("claimFence");
    expect(request.body).not.toContain("leaseExpiresAt");
    expect(JSON.parse(request.body)).toEqual({
      messages: batch.claims.map((claim) => claim.message),
    });
  });
  it("refuses arbitrary operations, destinations, idle publications and malformed inputs", () => {
    expect(() =>
      workerPostRequest(reference, "arbitrary" as never, {}),
    ).toThrow();
    expect(() =>
      workerPostRequest("https://untrusted.invalid", "delivery-claim", {}),
    ).toThrow();
    expect(() =>
      workerPostRequest(reference, "broadcast", { state: "idle" }),
    ).toThrow();
    expect(() =>
      workerPostRequest(reference, "delivery-claim", { actorId: id }),
    ).toThrow();
    expect(() =>
      workerPostRequest(reference, "delivery-finish", {
        claims: [],
        outcome: "accepted",
      }),
    ).toThrow();
  });
});
