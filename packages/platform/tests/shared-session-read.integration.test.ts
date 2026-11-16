import { expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createSharedSessionRead } from "../src/shared-session-read.js";
import { deferredAuth } from "./browser-auth-fixture.js";

it("shares an in-flight read and starts fresh work only after settlement", async () => {
  const lifetime = new AbortController(),
    held = deferredAuth<number>();
  const source = vi.fn(async () => held.promise),
    read = createSharedSessionRead(lifetime.signal, source);
  const first = read(),
    second = read();
  await Promise.resolve();
  expect(source).toHaveBeenCalledOnce();
  held.resolve(7);
  expect(await Promise.all([first, second])).toEqual([7, 7]);
  expect(await read()).toBe(7);
  expect(source).toHaveBeenCalledTimes(2);
  lifetime.abort();
});

it("cancels one consumer without aborting another consumer's transport", async () => {
  const lifetime = new AbortController(),
    held = deferredAuth<number>(),
    first = new AbortController();
  let transport: AbortSignal | undefined;
  const source = vi.fn(async (signal: AbortSignal) => {
    transport = signal;
    return held.promise;
  });
  const read = createSharedSessionRead(lifetime.signal, source),
    one = read(first.signal),
    two = read();
  const rejected = expect(one).rejects.toMatchObject({ code: "cancelled" });
  await Promise.resolve();
  first.abort();
  await rejected;
  expect(transport?.aborted).toBe(false);
  held.resolve(9);
  expect(await two).toBe(9);
  expect(transport?.aborted).toBe(true);
  lifetime.abort();
});

it("aborts abandoned work and prevents its late completion from replacing a newer read", async () => {
  const lifetime = new AbortController(),
    held = deferredAuth<number>(),
    fresh = deferredAuth<number>(),
    first = new AbortController();
  const signals: AbortSignal[] = [];
  const source = vi.fn(async (signal: AbortSignal) => {
    signals.push(signal);
    return signals.length === 1 ? held.promise : fresh.promise;
  });
  const read = createSharedSessionRead(lifetime.signal, source),
    one = read(first.signal);
  const rejected = expect(one).rejects.toMatchObject({ code: "cancelled" });
  await Promise.resolve();
  first.abort();
  await rejected;
  expect(signals[0]?.aborted).toBe(true);
  const two = read();
  await Promise.resolve();
  held.resolve(1);
  await Promise.resolve();
  const three = read();
  expect(source).toHaveBeenCalledTimes(2);
  fresh.resolve(2);
  expect(await Promise.all([two, three])).toEqual([2, 2]);
  lifetime.abort();
});

it("retires all consumers immediately with the session and skips already-aborted callers", async () => {
  const lifetime = new AbortController(),
    held = deferredAuth<never>(),
    aborted = new AbortController();
  aborted.abort();
  const source = vi.fn(async () => held.promise),
    read = createSharedSessionRead(lifetime.signal, source);
  await expect(read(aborted.signal)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(source).not.toHaveBeenCalled();
  const first = expect(read()).rejects.toMatchObject({ code: "cancelled" }),
    second = expect(read(new AbortController().signal)).rejects.toMatchObject({
      code: "cancelled",
    });
  await Promise.resolve();
  lifetime.abort();
  await Promise.all([first, second]);
  await expect(read()).rejects.toMatchObject({ code: "cancelled" });
  expect(source).toHaveBeenCalledOnce();
});

it("preserves synchronous and asynchronous read failures and releases their shared slots", async () => {
  const lifetime = new AbortController(),
    source = vi
      .fn<() => Promise<number>>()
      .mockImplementationOnce(() => {
        throw platformError("denied");
      })
      .mockRejectedValueOnce(platformError("retry_later"))
      .mockResolvedValue(3);
  const read = createSharedSessionRead(lifetime.signal, source);
  const first = expect(read()).rejects.toMatchObject({ code: "denied" }),
    second = expect(read()).rejects.toMatchObject({ code: "denied" });
  await Promise.all([first, second]);
  await expect(read()).rejects.toMatchObject({ code: "retry_later" });
  expect(await read()).toBe(3);
  lifetime.abort();
});
