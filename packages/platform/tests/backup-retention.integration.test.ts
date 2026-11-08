import { describe, expect, it, vi } from "vitest";
import { createHostedBackupRetention } from "../src/server/hosted-backup-retention.js";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const generationId = "00000000-0000-4000-8000-000000000001";
const operations = ["retire", "expire", "discard"] as const;
const request = {
  retire: { generationId, limitRows: 1 },
  expire: { limitRows: 1 },
  discard: { generationId, limitRows: 1 },
};
const receipt = {
  retire: {
    state: "retirement-progress",
    generationId,
    phase: "data",
    removedCount: 1,
  },
  expire: { state: "downloads-expired", releasedCount: 1 },
  discard: {
    state: "discard-progress",
    generationId,
    phase: "staging",
    removedCount: 1,
  },
};
function response(url: string, value: unknown, status = 200) {
  const result = new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
  Object.defineProperty(result, "url", { value: url });
  return result;
}
function harness(reply: unknown) {
  const controller = new AbortController();
  const fetch = vi.fn(async (url: string, input: RequestInit) => {
    expect(input.method).toBe("POST");
    return response(url, reply);
  });
  return {
    controller,
    fetch,
    worker: createHostedBackupRetention(
      config,
      { fetch, now: () => 0 },
      controller.signal,
    ),
  };
}
describe("bounded service retirement and download-expiry transport", () => {
  for (const operation of operations) {
    it(`uses fixed own-project ${operation} authority and validates exact committed progress`, async () => {
      const h = harness(receipt[operation]);
      expect(await h.worker[operation](request[operation])).toEqual(
        receipt[operation],
      );
      const [url, input] = h.fetch.mock.calls[0]!;
      expect(url).toBe(
        `https://${config.projectReference}.supabase.co/rest/v1/rpc/${{ retire: "fn_backup_retire", expire: "fn_backup_download_expire", discard: "fn_backup_discard" }[operation]}`,
      );
      expect(input.redirect).toBe("error");
      expect(JSON.parse(String(input.body))).toEqual({
        request: request[operation],
      });
      const headers = new Headers(input.headers);
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("authorization")).toBe(false);
    });
    it(`refuses malformed ${operation} input before effects and rejects forged progress`, async () => {
      const h = harness(receipt[operation]);
      await expect(
        h.worker[operation]({ ...request[operation], actorId: generationId }),
      ).rejects.toThrow("invalid_input");
      expect(h.fetch).not.toHaveBeenCalled();
      for (const reply of [
        null,
        { ...receipt[operation], unexpected: true },
        operation !== "expire"
          ? {
              ...receipt[operation],
              generationId: "00000000-0000-4000-8000-000000000002",
            }
          : { ...receipt.expire, releasedCount: 2 },
      ])
        await expect(
          harness(reply).worker[operation](request[operation]),
        ).rejects.toThrow("invalid_input");
    });
    it(`interrupts uncooperative ${operation} transport and observes late failures`, async () => {
      const h = harness(receipt[operation]);
      let rejectLate: ((error: Error) => void) | undefined;
      h.fetch.mockImplementationOnce(
        () =>
          new Promise<Response>((_, reject) => {
            rejectLate = reject;
          }),
      );
      const pending = h.worker[operation](request[operation]);
      const checked = expect(pending).rejects.toThrow(
        "transport_outcome_unknown",
      );
      h.controller.abort();
      await checked;
      rejectLate!(new Error("Synthetic private late failure"));
      await Promise.resolve();
      await expect(h.worker[operation](request[operation])).rejects.toThrow(
        "transport_outcome_unknown",
      );
      expect(h.fetch).toHaveBeenCalledTimes(1);
    });
  }
  it("keeps lost retirement acknowledgement unknown and resumes at the next committed phase", async () => {
    const h = harness({ ...receipt.retire, phase: "catalogs" });
    h.fetch.mockRejectedValueOnce(new Error("Synthetic lost committed phase"));
    await expect(h.worker.retire(request.retire)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(await h.worker.retire(request.retire)).toEqual({
      ...receipt.retire,
      phase: "catalogs",
    });
    expect(
      await harness({
        state: "generation-unlinked",
        generationId,
      }).worker.retire(request.retire),
    ).toEqual({ state: "generation-unlinked", generationId });
  });
  it("refuses redirects, denied replies and oversized response bodies without retrying", async () => {
    for (const operation of operations)
      for (const mode of ["redirect", "denied", "oversized"]) {
        const h = harness(receipt[operation]);
        h.fetch.mockImplementationOnce(async (url) =>
          response(
            mode === "redirect" ? "https://example.invalid" : url,
            mode === "oversized" ? "x".repeat(16385) : receipt[operation],
            mode === "denied" ? 403 : 200,
          ),
        );
        await expect(h.worker[operation](request[operation])).rejects.toThrow(
          "transport_outcome_unknown",
        );
        expect(h.fetch).toHaveBeenCalledTimes(1);
      }
  });
});
