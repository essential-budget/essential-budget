import { describe, expect, it, vi } from "vitest";
import {
  dispatchDelivery,
  type DeliveryDispatchPorts,
} from "../src/server/delivery-dispatch.js";
import { deliveryFixture } from "./delivery-fixture.js";
function fixture() {
  const controller = new AbortController();
  const ports = {
    claim: vi
      .fn<DeliveryDispatchPorts["claim"]>()
      .mockResolvedValue({ state: "idle" }),
    publish: vi
      .fn<DeliveryDispatchPorts["publish"]>()
      .mockResolvedValue(undefined),
    finish: vi
      .fn<DeliveryDispatchPorts["finish"]>()
      .mockImplementation(async (request) => ({
        accepted: request.outcome === "accepted" ? request.claims.length : 0,
        retrying: request.outcome === "retry" ? request.claims.length : 0,
        leaseLost: 0,
      })),
  };
  let time = 0;
  const run = () =>
    dispatchDelivery(ports, {
      startedAt: 0,
      now: () => time,
      signal: controller.signal,
    });
  return {
    ports,
    controller,
    run,
    setTime: (value: number) => {
      time = value;
    },
  };
}
describe("bounded acknowledged delivery runner", () => {
  it("does no publication or settlement for an idle claim", async () => {
    const f = fixture();
    expect(await f.run()).toEqual({ state: "idle", batches: 0, accepted: 0 });
    expect(f.ports.publish).not.toHaveBeenCalled();
    expect(f.ports.finish).not.toHaveBeenCalled();
  });
  it("publishes before exact fenced acceptance and then checks for more work", async () => {
    const f = fixture();
    const batch = deliveryFixture(4);
    f.ports.claim.mockResolvedValueOnce(batch);
    expect(await f.run()).toEqual({ state: "idle", batches: 1, accepted: 4 });
    expect(f.ports.publish).toHaveBeenCalledExactlyOnceWith(batch);
    expect(f.ports.finish).toHaveBeenCalledExactlyOnceWith({
      outcome: "accepted",
      claims: batch.claims.map(
        ({ scope, revision, claimToken, claimFence }) => ({
          scope,
          revision,
          claimToken,
          claimFence,
        }),
      ),
    });
    expect(f.ports.publish.mock.invocationCallOrder[0]).toBeLessThan(
      f.ports.finish.mock.invocationCallOrder[0] ?? 0,
    );
  });
  it("bounds continuous work at eight batches", async () => {
    const f = fixture();
    f.ports.claim.mockResolvedValue(deliveryFixture(4));
    expect(await f.run()).toEqual({
      state: "bounded",
      batches: 8,
      accepted: 32,
    });
    expect(f.ports.claim).toHaveBeenCalledTimes(8);
    expect(f.ports.publish).toHaveBeenCalledTimes(8);
    expect(f.ports.finish).toHaveBeenCalledTimes(8);
  });
  it("includes request-body time in the reservation for the final calls", async () => {
    const f = fixture();
    f.setTime(9000);
    let finished = 0;
    f.ports.claim.mockResolvedValue(deliveryFixture());
    f.ports.finish.mockImplementation(async () => {
      finished++;
      f.setTime(9000 + 9000 * finished);
      return { accepted: 1, retrying: 0, leaseLost: 0 };
    });
    expect(await f.run()).toEqual({
      state: "bounded",
      batches: 2,
      accepted: 2,
    });
  });
  it("records a bounded retry after an uncertain publication without republishing", async () => {
    const f = fixture();
    f.ports.claim.mockResolvedValue(deliveryFixture());
    f.ports.publish.mockRejectedValue(
      new Error("Synthetic private publication diagnostic"),
    );
    expect(await f.run()).toEqual({
      state: "retrying",
      batches: 1,
      accepted: 0,
    });
    expect(f.ports.claim).toHaveBeenCalledTimes(1);
    expect(f.ports.publish).toHaveBeenCalledTimes(1);
    expect(f.ports.finish.mock.calls[0]?.[0].outcome).toBe("retry");
  });
  it("does not repeat a claim whose reply is lost", async () => {
    const f = fixture();
    f.ports.claim.mockRejectedValue(
      new Error("Synthetic private claim diagnostic"),
    );
    expect(await f.run()).toEqual({
      state: "interrupted",
      batches: 0,
      accepted: 0,
    });
    expect(f.ports.claim).toHaveBeenCalledTimes(1);
    expect(f.ports.publish).not.toHaveBeenCalled();
    expect(f.ports.finish).not.toHaveBeenCalled();
  });
  it("does not republish or repeat settlement after a lost finish reply", async () => {
    const f = fixture();
    f.ports.claim.mockResolvedValue(deliveryFixture());
    f.ports.finish.mockRejectedValue(
      new Error("Synthetic private settlement diagnostic"),
    );
    expect(await f.run()).toEqual({
      state: "interrupted",
      batches: 1,
      accepted: 0,
    });
    expect(f.ports.claim).toHaveBeenCalledTimes(1);
    expect(f.ports.publish).toHaveBeenCalledTimes(1);
    expect(f.ports.finish).toHaveBeenCalledTimes(1);
  });
  it("refuses an uncorrelated message before publication", async () => {
    const f = fixture();
    const batch = deliveryFixture();
    f.ports.claim.mockResolvedValue({
      ...batch,
      claims: batch.claims.map((claim) => ({
        ...claim,
        message: { ...claim.message, topic: "unrelated" },
      })),
    });
    expect(await f.run()).toEqual({
      state: "interrupted",
      batches: 0,
      accepted: 0,
    });
    expect(f.ports.publish).not.toHaveBeenCalled();
  });
  it("stops on a replaced lease or mismatched acknowledgement count", async () => {
    for (const reply of [
      { accepted: 0, retrying: 0, leaseLost: 1 },
      { accepted: 2, retrying: 0, leaseLost: 0 },
    ]) {
      const f = fixture();
      f.ports.claim.mockResolvedValue(deliveryFixture());
      f.ports.finish.mockResolvedValue(reply);
      expect(await f.run()).toEqual({
        state: reply.leaseLost ? "lease-lost" : "interrupted",
        batches: 1,
        accepted: 0,
      });
      expect(f.ports.claim).toHaveBeenCalledTimes(1);
    }
  });
  it("refuses an accepted reply to a retry request", async () => {
    const f = fixture();
    f.ports.claim.mockResolvedValue(deliveryFixture());
    f.ports.publish.mockRejectedValue(new Error("unknown"));
    f.ports.finish.mockResolvedValue({
      accepted: 1,
      retrying: 0,
      leaseLost: 0,
    });
    expect(await f.run()).toEqual({
      state: "interrupted",
      batches: 1,
      accepted: 0,
    });
  });
  it("stops immediately when already aborted or outside the time reservation", async () => {
    const aborted = fixture();
    aborted.controller.abort();
    expect(await aborted.run()).toEqual({
      state: "interrupted",
      batches: 0,
      accepted: 0,
    });
    expect(aborted.ports.claim).not.toHaveBeenCalled();
    const late = fixture();
    late.setTime(25000);
    expect(await late.run()).toEqual({
      state: "bounded",
      batches: 0,
      accepted: 0,
    });
    expect(late.ports.claim).not.toHaveBeenCalled();
  });
  it("interrupts an uncooperative publisher without starting settlement", async () => {
    const f = fixture();
    f.ports.claim.mockResolvedValue(deliveryFixture());
    f.ports.publish.mockImplementation(() => {
      f.controller.abort();
      return new Promise(() => {});
    });
    expect(await f.run()).toEqual({
      state: "interrupted",
      batches: 1,
      accepted: 0,
    });
    expect(f.ports.finish).not.toHaveBeenCalled();
  });
});
