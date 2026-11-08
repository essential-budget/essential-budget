import { describe, expect, it, vi } from "vitest";
import { createHostedBackupMaintenance } from "../src/server/hosted-backup-maintenance.js";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const generationId = "00000000-0000-4000-8000-000000000001";
const request = { operation: "purge-snapshot", generationId, limitRows: 1 };
const receipt = {
  state: "snapshot-purged",
  generationId,
  deletedRows: 1,
  purgedRows: 1,
  rowCount: 2,
  complete: false,
};
function harness(reply: unknown = receipt) {
  const controller = new AbortController();
  const fetch = vi.fn(async (url: string, input: RequestInit) => {
    expect(input.method).toBe("POST");
    const response = new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json" },
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  return {
    controller,
    fetch,
    worker: createHostedBackupMaintenance(
      config,
      { fetch, now: () => 0 },
      controller.signal,
    ),
  };
}
describe("bounded hosted backup housekeeping transport", () => {
  it("sends a strict service request and returns exact committed progress", async () => {
    const h = harness();
    expect(await h.worker.purge(request)).toEqual(receipt);
    const [url, input] = h.fetch.mock.calls[0]!;
    expect(url).toBe(
      `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_backup_maintenance`,
    );
    expect(input.method).toBe("POST");
    expect(input.redirect).toBe("error");
    expect(JSON.parse(String(input.body))).toEqual({ request });
    const headers = new Headers(input.headers);
    expect(headers.get("apikey")).toBe(config.secretKey);
    expect(headers.has("authorization")).toBe(false);
    expect(
      await harness({ state: "unavailable" }).worker.purge(request),
    ).toEqual({ state: "unavailable" });
  });
  it("rejects malformed input before effects and rejects mismatched receipts", async () => {
    const h = harness();
    await expect(h.worker.purge({ ...request, limitRows: 0 })).rejects.toThrow(
      "invalid_input",
    );
    expect(h.fetch).not.toHaveBeenCalled();
    for (const reply of [
      null,
      { ...receipt, deletedRows: 2, purgedRows: 2, complete: true },
      { ...receipt, generationId: "00000000-0000-4000-8000-000000000002" },
    ])
      await expect(harness(reply).worker.purge(request)).rejects.toThrow(
        "invalid_input",
      );
  });
  it("bounds uncooperative requests and observes a late failure after cancellation", async () => {
    const h = harness();
    let rejectLate: ((error: Error) => void) | undefined;
    h.fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((_, reject) => {
          rejectLate = reject;
        }),
    );
    const pending = h.worker.purge(request);
    const checked = expect(pending).rejects.toThrow(
      "transport_outcome_unknown",
    );
    h.controller.abort();
    await checked;
    rejectLate!(new Error("Synthetic late private failure"));
    await Promise.resolve();
    await expect(h.worker.purge(request)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("keeps a lost commit outcome unknown and permits a later committed progress receipt", async () => {
    const h = harness();
    h.fetch.mockRejectedValueOnce(new Error("Synthetic private lost reply"));
    await expect(h.worker.purge(request)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(await h.worker.purge(request)).toEqual(receipt);
  });
});

describe("automatic housekeeping service transport", () => {
  const idle = {
    state: "housekeeping",
    expired: { state: "downloads-expired", releasedCount: 0 },
    purge: { state: "idle" },
    retirement: { state: "idle" },
    discard: { state: "idle" },
  };
  it("sends only a bounded service request and validates its committed receipt", async () => {
    const h = harness(idle);
    expect(await h.worker.housekeeping({ limitRows: 1 })).toEqual(idle);
    const [url, input] = h.fetch.mock.calls[0]!;
    expect(url).toBe(
      `https://${config.projectReference}.supabase.co/rest/v1/rpc/fn_backup_housekeeping`,
    );
    expect(input.redirect).toBe("error");
    expect(JSON.parse(String(input.body))).toEqual({
      request: { limitRows: 1 },
    });
    expect(new Headers(input.headers).get("apikey")).toBe(config.secretKey);
  });
  it("rejects malformed input before effects and over-bound or unknown receipts", async () => {
    const h = harness(idle);
    await expect(
      h.worker.housekeeping({ limitRows: 1, actorId: generationId }),
    ).rejects.toThrow("invalid_input");
    expect(h.fetch).not.toHaveBeenCalled();
    for (const reply of [
      null,
      { ...idle, expired: { state: "downloads-expired", releasedCount: 2 } },
    ])
      await expect(
        harness(reply).worker.housekeeping({ limitRows: 1 }),
      ).rejects.toThrow("invalid_input");
  });
  it("keeps lost acknowledgments unknown and prevents use after cancellation", async () => {
    const h = harness(idle);
    h.fetch.mockRejectedValueOnce(
      new Error("Synthetic private lost commit response"),
    );
    await expect(h.worker.housekeeping({ limitRows: 1 })).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(await h.worker.housekeeping({ limitRows: 1 })).toEqual(idle);
    h.controller.abort();
    await expect(h.worker.housekeeping({ limitRows: 1 })).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });
});
