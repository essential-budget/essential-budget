import { describe, expect, it } from "vitest";
import { createReadBatches } from "../src/read-batches.js";
import { deferredAuth } from "./browser-auth-fixture.js";

describe("session reconciliation read batches", () => {
  it("preserves an active collection's terminal failure when that failure triggers teardown", async () => {
    const batches = createReadBatches();
    const owner = new AbortController();
    const gate = deferredAuth<void>();
    const failure = { code: "denied" };
    const operation = batches.run(() => gate.promise, owner.signal, {
      interruptRunning: false,
    });
    const rejected = expect(operation).rejects.toBe(failure);
    owner.abort();
    gate.reject(failure);
    await rejected;
    expect(await batches.run(async () => 2, new AbortController().signal)).toBe(
      2,
    );
  });
  it("keeps independent reads concurrent inside a batch and orders later batches", async () => {
    const batches = createReadBatches();
    const signal = new AbortController().signal;
    const gates = [
      deferredAuth<number>(),
      deferredAuth<number>(),
      deferredAuth<number>(),
    ];
    const started: number[] = [];
    const first = batches.run(
      () =>
        Promise.all(
          gates.map((gate, index) => {
            started.push(index);
            return gate.promise;
          }),
        ),
      signal,
    );
    const second = batches.run(async () => {
      started.push(3);
      return 4;
    }, signal);
    const third = batches.run(async () => {
      started.push(4);
      return 5;
    }, signal);
    expect(started).toEqual([0, 1, 2]);
    gates[0]!.resolve(1);
    gates[1]!.resolve(2);
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    gates[2]!.resolve(3);
    expect(await first).toEqual([1, 2, 3]);
    expect(await second).toBe(4);
    expect(await third).toBe(5);
    expect(started).toEqual([0, 1, 2, 3, 4]);
  });
  it("bounds waiting work and frees canceled queued slots without starting them", async () => {
    const batches = createReadBatches(),
      active = deferredAuth<void>();
    const first = batches.run(
      () => active.promise,
      new AbortController().signal,
    );
    let calls = 0;
    const owners = Array.from({ length: 6 }, () => new AbortController());
    const queued = owners.map((owner) =>
      batches
        .run(async () => {
          calls++;
        }, owner.signal)
        .catch((error: unknown) => error),
    );
    await expect(
      batches.run(async () => {}, new AbortController().signal),
    ).rejects.toMatchObject({ code: "retry_later" });
    owners[2]!.abort();
    expect(await queued[2]).toMatchObject({ code: "cancelled" });
    const replacement = batches.run(async () => {
      calls++;
    }, new AbortController().signal);
    active.resolve();
    await first;
    await Promise.all(queued);
    await replacement;
    expect(calls).toBe(6);
  });
  it("rejects an aborted active caller but retains its slot until the effect settles", async () => {
    const batches = createReadBatches(),
      active = deferredAuth<void>();
    const owner = new AbortController();
    const first = batches.run(() => active.promise, owner.signal);
    let called = false;
    const second = batches.run(async () => {
      called = true;
      return 2;
    }, new AbortController().signal);
    owner.abort();
    await expect(first).rejects.toMatchObject({ code: "cancelled" });
    expect(called).toBe(false);
    active.resolve();
    expect(await second).toBe(2);
  });
  it("observes failed effects, accepts later work and never starts already canceled work", async () => {
    const batches = createReadBatches();
    const owner = new AbortController();
    owner.abort();
    let called = false;
    await expect(
      batches.run(async () => {
        called = true;
      }, owner.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(called).toBe(false);
    const error = new Error("synthetic read failure");
    await expect(
      batches.run(() => {
        throw error;
      }, new AbortController().signal),
    ).rejects.toBe(error);
    expect(await batches.run(async () => 3, new AbortController().signal)).toBe(
      3,
    );
  });
});
