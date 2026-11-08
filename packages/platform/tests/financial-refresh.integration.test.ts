import { expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { refreshFinancialCollections } from "../src/financial-refresh.js";
import { deferredAuth } from "./browser-auth-fixture.js";

it("starts independent reads together and retries only a transient refusal after the admitted reads settle", async () => {
  const admitted = deferredAuth<void>();
  const first = { refresh: vi.fn(() => admitted.promise) };
  const second = {
    refresh: vi
      .fn()
      .mockRejectedValueOnce(platformError("retry_later"))
      .mockResolvedValue(undefined),
  };
  const third = { refresh: vi.fn().mockResolvedValue(undefined) };
  const pending = refreshFinancialCollections(
    [first, second, third],
    new AbortController().signal,
  );
  await vi.waitFor(() => expect(third.refresh).toHaveBeenCalledTimes(1));
  expect(second.refresh).toHaveBeenCalledTimes(1);
  admitted.resolve();
  await pending;
  expect(first.refresh).toHaveBeenCalledTimes(1);
  expect(second.refresh).toHaveBeenCalledTimes(2);
  expect(third.refresh).toHaveBeenCalledTimes(1);
});
it("bounds persistent refusals and does not retry denial or unknown failures", async () => {
  for (const error of [
    platformError("retry_later"),
    platformError("denied"),
    new Error("read failed"),
  ]) {
    const collection = { refresh: vi.fn().mockRejectedValue(error) };
    await expect(
      refreshFinancialCollections([collection], new AbortController().signal),
    ).rejects.toBe(error);
    expect(collection.refresh).toHaveBeenCalledTimes(
      "code" in error && error.code === "retry_later" ? 2 : 1,
    );
  }
});
it("cancels waiting without retrying or forgetting the settlement of shared reads", async () => {
  const owner = new AbortController(),
    held = deferredAuth<void>();
  const collection = { refresh: vi.fn(() => held.promise) };
  const pending = refreshFinancialCollections([collection], owner.signal);
  const rejected = expect(pending).rejects.toThrow("request_interrupted");
  await vi.waitFor(() => expect(collection.refresh).toHaveBeenCalledTimes(1));
  owner.abort();
  await rejected;
  held.reject(platformError("retry_later"));
  await expect(
    refreshFinancialCollections([collection], owner.signal),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(collection.refresh).toHaveBeenCalledTimes(1);
});
