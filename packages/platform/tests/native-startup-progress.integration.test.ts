import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createNativeStartupProgress } from "../src/native-startup-progress.js";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const reply = (value: unknown, callId = id) =>
  JSON.stringify({ protocolVersion: 1, callId, status: "ok", value });
function harness(
  invoke = vi
    .fn<Parameters<typeof createNativeStartupProgress>[0]["invoke"]>()
    .mockResolvedValue(reply({ stage: "recovering" })),
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode: "local" });
  const input = {
    connection,
    scope,
    invoke,
    callId: () => id,
    timeoutMs: 1000,
  };
  return { ...input, reader: createNativeStartupProgress(input) };
}
afterEach(() => vi.useRealTimers());

it("reads a sanitized stage while every data slot is occupied", async () => {
  const state = harness();
  const held = Array.from({ length: 4 }, () =>
    state.scope.acquireData(state.connection),
  );
  await expect(state.reader.read(state.connection)).resolves.toEqual({
    stage: "recovering",
  });
  expect(state.invoke.mock.calls[0]?.[0]).toBe("local_startup_progress");
  expect(JSON.parse(state.invoke.mock.calls[0]?.[1].payload ?? "null")).toEqual(
    {
      protocolVersion: 1,
      callId: id,
      operation: "bootstrap",
      context: state.connection,
      request: null,
    },
  );
  held.forEach((lease) => lease.release());
});

it.each([
  reply({ stage: "ready" }),
  reply({ stage: "recovering", path: "private" }),
  reply({ stage: "recovering" }, other),
  "{",
  null,
])("refuses malformed or uncorrelated progress", async (raw) => {
  const state = harness(vi.fn().mockResolvedValue(raw));
  await expect(state.reader.read(state.connection)).rejects.toEqual(
    platformError("retry_later"),
  );
});

it("validates local scope and refuses mismatched or already cancelled reads before invoking", async () => {
  const state = harness();
  expect(() =>
    createNativeStartupProgress({
      ...state,
      connection: { ...state.connection, mode: "hosted" },
    }),
  ).toThrow();
  expect(() =>
    createNativeStartupProgress({
      ...state,
      connection: { ...state.connection, generation: 0 },
    }),
  ).toThrow();
  await expect(
    state.reader.read({ ...state.connection, generation: 0 }),
  ).rejects.toEqual(platformError("invalid_input"));
  await expect(
    state.reader.read({ ...state.connection, connectionId: other }),
  ).rejects.toEqual(platformError("cancelled"));
  await expect(
    state.reader.read(state.connection, { signal: AbortSignal.abort() }),
  ).rejects.toEqual(platformError("cancelled"));
  state.scope.clear();
  await expect(state.reader.read(state.connection)).rejects.toEqual(
    platformError("cancelled"),
  );
  expect(state.invoke).not.toHaveBeenCalled();
});

it.each(["caller", "scope", "timeout"] as const)(
  "bounds an unfinished read and discards late results after %s interruption",
  async (reason) => {
    vi.useFakeTimers();
    const pending = deferred<unknown>();
    const state = harness(
      vi
        .fn()
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValue(reply({ stage: "recovery-required" })),
    );
    const controller = new AbortController();
    const result = expect(
      state.reader.read(state.connection, { signal: controller.signal }),
    ).rejects.toEqual(
      platformError(reason === "timeout" ? "retry_later" : "cancelled"),
    );
    await Promise.resolve();
    if (reason === "caller") controller.abort();
    else if (reason === "scope")
      state.scope.select({ connectionId: id, mode: "local" });
    else await vi.advanceTimersByTimeAsync(1000);
    await result;
    if (reason !== "scope")
      await expect(state.reader.read(state.connection)).rejects.toEqual(
        platformError("retry_later"),
      );
    expect(state.invoke).toHaveBeenCalledTimes(1);
    pending.resolve(reply({ stage: "initializing" }));
    await vi.advanceTimersByTimeAsync(0);
    if (reason !== "scope")
      await expect(state.reader.read(state.connection)).resolves.toEqual({
        stage: "recovery-required",
      });
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("sanitizes failures, releases admission after synchronous throws and observes late rejection", async () => {
  const state = harness(
    vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error("private");
      })
      .mockResolvedValueOnce(
        JSON.stringify({
          protocolVersion: 1,
          callId: id,
          status: "error",
          error: platformError("capability_unavailable"),
        }),
      )
      .mockResolvedValue(reply({ stage: "waiting" })),
  );
  await expect(state.reader.read(state.connection)).rejects.toEqual(
    platformError("retry_later"),
  );
  await expect(state.reader.read(state.connection)).rejects.toEqual(
    platformError("capability_unavailable"),
  );
  await expect(state.reader.read(state.connection)).resolves.toEqual({
    stage: "waiting",
  });
  const pending = deferred<unknown>();
  state.invoke.mockReturnValueOnce(pending.promise);
  const controller = new AbortController();
  const result = expect(
    state.reader.read(state.connection, { signal: controller.signal }),
  ).rejects.toEqual(platformError("cancelled"));
  await Promise.resolve();
  controller.abort();
  await result;
  pending.reject(new Error("private late failure"));
  await Promise.resolve();
});
