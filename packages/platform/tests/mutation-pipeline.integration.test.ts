import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createMutationPipeline } from "../src/mutation-pipeline.js";
import { deferredAuth } from "./browser-auth-fixture.js";

describe("scoped mutation request pipeline", () => {
  it("applies optimistic state immediately, serializes one resource and runs independent resources concurrently", async () => {
    const pipeline = createMutationPipeline(new AbortController().signal);
    const first = deferredAuth<number>();
    const order: string[] = [];
    const one = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      optimisticUpdate: () => order.push("optimistic-one"),
      apiCall: () => {
        order.push("api-one");
        return first.promise;
      },
      rollback: vi.fn(),
    });
    const two = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      optimisticUpdate: () => order.push("optimistic-two"),
      apiCall: async () => {
        order.push("api-two");
        return 2;
      },
      rollback: vi.fn(),
    });
    const other = pipeline.executeMutation("budget", "other", {
      operation: "rename",
      optimisticUpdate: () => order.push("optimistic-other"),
      apiCall: async () => {
        order.push("api-other");
        return 3;
      },
      rollback: vi.fn(),
    });
    expect(order).toEqual([
      "optimistic-one",
      "optimistic-two",
      "optimistic-other",
    ]);
    await expect(other).resolves.toBe(3);
    expect(order).toContain("api-one");
    expect(order).not.toContain("api-two");
    expect(pipeline.getPendingCount()).toBe(2);
    first.resolve(1);
    await expect(one).resolves.toBe(1);
    await expect(two).resolves.toBe(2);
    expect(pipeline.isPending("budget", "one")).toBe(false);
    expect(pipeline.getPendingCount()).toBe(0);
  });
  it("does not roll an older failed request over a newer optimistic change", async () => {
    const pipeline = createMutationPipeline(new AbortController().signal);
    const first = deferredAuth<number>();
    const rollback = vi.fn();
    const settled = vi.fn();
    const one = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      optimisticUpdate: () => 1,
      apiCall: () => first.promise,
      rollback,
      onSettled: settled,
    });
    const failed = expect(one).rejects.toMatchObject({ code: "denied" });
    const two = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      optimisticUpdate: () => 2,
      apiCall: async () => 2,
      rollback,
      onSettled: settled,
    });
    first.reject(platformError("denied"));
    await failed;
    await expect(two).resolves.toBe(2);
    expect(rollback).not.toHaveBeenCalled();
    expect(settled).toHaveBeenCalledTimes(2);
  });
  it("rolls back genuine rejection and cleans validation failures even when callbacks throw", async () => {
    const pipeline = createMutationPipeline(new AbortController().signal);
    for (const validation of ["reject", "throw", "accept"] as const) {
      const rollback = vi.fn(() => {
        throw new Error("synthetic observer failure");
      });
      const settled = vi.fn(() => {
        throw new Error("synthetic cleanup failure");
      });
      const call = vi.fn(async () => {
        throw platformError("version_conflict");
      });
      await expect(
        pipeline.executeMutation("budget", "one", {
          operation: "rename",
          optimisticUpdate: () => 1,
          validate: () => {
            if (validation === "throw")
              throw new Error("private validation details");
            return validation === "accept";
          },
          apiCall: call,
          rollback,
          onSettled: settled,
        }),
      ).rejects.toMatchObject({
        code: validation === "accept" ? "version_conflict" : "invalid_input",
      });
      expect(rollback).toHaveBeenCalledOnce();
      expect(settled).toHaveBeenCalledOnce();
      expect(call).toHaveBeenCalledTimes(validation === "accept" ? 1 : 0);
      expect(pipeline.getPendingCount()).toBe(0);
    }
  });
  it("does not turn cleanup failure into rejection of a committed result", async () => {
    const pipeline = createMutationPipeline(new AbortController().signal);
    const rollback = vi.fn();
    await expect(
      pipeline.executeMutation("budget", "one", {
        operation: "create",
        optimisticUpdate: () => 1,
        apiCall: async () => 42,
        rollback,
        onSettled: () => {
          throw new Error("observer");
        },
      }),
    ).resolves.toBe(42);
    expect(rollback).not.toHaveBeenCalled();
    expect(pipeline.getPendingCount()).toBe(0);
  });
  it("keeps uncertain writes from rolling back and releases scoped work on sign-out", async () => {
    const lifetime = new AbortController();
    const pipeline = createMutationPipeline(lifetime.signal);
    const started = deferredAuth<void>();
    const effect = deferredAuth<number>();
    const rollback = vi.fn();
    const settled = vi.fn();
    const active = pipeline.executeMutation("budget", "one", {
      operation: "create",
      optimisticUpdate: () => 1,
      apiCall: () => {
        started.resolve();
        return effect.promise;
      },
      rollback,
      onSettled: settled,
    });
    const rejected = expect(active).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await started.promise;
    const queued = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      optimisticUpdate: () => 2,
      apiCall: async () => 2,
      rollback,
      onSettled: settled,
    });
    const cancelled = expect(queued).rejects.toMatchObject({
      code: "cancelled",
    });
    lifetime.abort();
    await rejected;
    await cancelled;
    effect.resolve(1);
    expect(rollback).not.toHaveBeenCalled();
    expect(settled).toHaveBeenCalledTimes(2);
    expect(pipeline.getPendingCount()).toBe(0);
  });
  it("keeps an interrupted dispatched call ahead of later work until the effect settles", async () => {
    const pipeline = createMutationPipeline(new AbortController().signal);
    const caller = new AbortController();
    const effect = deferredAuth<number>();
    const started = deferredAuth<void>();
    const first = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      signal: caller.signal,
      optimisticUpdate: () => 1,
      rollback: vi.fn(),
      apiCall: () => {
        started.resolve();
        return effect.promise;
      },
    });
    const rejected = expect(first).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await started.promise;
    caller.abort();
    await rejected;
    const nextCall = vi.fn(async () => 2);
    const next = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      optimisticUpdate: () => 2,
      rollback: vi.fn(),
      apiCall: nextCall,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(nextCall).not.toHaveBeenCalled();
    effect.resolve(1);
    await expect(next).resolves.toBe(2);
    expect(pipeline.getPendingCount()).toBe(0);
  });
  it("reserves the resource before a subscriber submits another optimistic mutation", async () => {
    const pipeline = createMutationPipeline(new AbortController().signal);
    const order: number[] = [];
    let nested: Promise<number> | undefined;
    const first = pipeline.executeMutation("budget", "one", {
      operation: "rename",
      rollback: vi.fn(),
      optimisticUpdate: () => {
        nested = pipeline.executeMutation("budget", "one", {
          operation: "rename",
          optimisticUpdate: () => 2,
          rollback: vi.fn(),
          apiCall: async () => {
            order.push(2);
            return 2;
          },
        });
      },
      apiCall: async () => {
        order.push(1);
        return 1;
      },
    });
    await first;
    await nested;
    expect(order).toEqual([1, 2]);
  });
});
