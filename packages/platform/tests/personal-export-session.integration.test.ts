import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  personalExportContextSchema,
  personalExportResultSchema,
} from "@essential-budget/core/personal-export";
import { personalPortableKinds } from "@essential-budget/core/portable-manifest";
import { createAdapterScope } from "../src/adapter-scope.js";
import {
  createPersonalExportSession,
  type HeldPersonalExport,
} from "../src/personal-export-session.js";
import type { PersonalExportsCapability } from "../src/capability-contracts.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request = {
  operation: "begin",
  requestId: id(1),
  devicePreferences: null,
};
const receipt = { operation: "begin", requestId: id(1), exportId: id(2) };
const captured = personalExportContextSchema.parse({
  exportId: id(2),
  sourceId: id(4),
  scope: "personal-assets",
  capturedAt: "2026-11-04T00:00:00.000Z",
  expiresAt: "2026-11-04T01:00:00.000Z",
  rowCount: 1,
  byteCount: 2,
  imageCount: 0,
  contents: Object.fromEntries(
    personalPortableKinds.map((kind) => [
      kind,
      kind === "user-settings" ? 1 : 0,
    ]),
  ),
});
const discarded = {
  operation: "discard",
  exportId: id(2),
  state: "absent",
  removed: 2,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(mode: "hosted" | "local" = "hosted") {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  vi.setSystemTime(new Date("2026-11-04T00:01:00.000Z"));
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(6), mode });
  const session = scope.bind(connection, {
    state: "ready",
    mode,
    instanceId: id(6),
    user: { id: id(4), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  const execute = vi.fn<PersonalExportsCapability["execute"]>(
    async (_context, input) =>
      personalExportResultSchema.parse(
        input.operation === "begin"
          ? receipt
          : input.operation === "discard"
            ? discarded
            : {
                ...captured,
                operation: "renew",
                expiresAt: new Date(Date.now() + 3600000).toISOString(),
              },
      ),
  );
  const coordinator = createPersonalExportSession({
    scope,
    connection,
    exports: { execute },
  });
  return { scope, session, execute, coordinator };
}
afterEach(() => vi.useRealTimers());
describe("renewable current-session personal export", () => {
  it("renews exact admission before work, keeps immutable metadata and releases after long encryption", async () => {
    const h = setup(),
      work = deferred<string>();
    let held: HeldPersonalExport | undefined;
    const running = h.coordinator.run(h.session, request, async (value) => {
      held = value;
      return work.promise;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.execute.mock.calls.map((call) => call[1].operation)).toEqual([
      "begin",
      "renew",
    ]);
    expect(Object.isFrozen(held!.capture)).toBe(true);
    expect(Object.isFrozen(held!.capture.contents)).toBe(true);
    const first = structuredClone(held!.capture);
    await vi.advanceTimersByTimeAsync(1800000);
    expect(
      h.execute.mock.calls.filter((call) => call[1].operation === "renew"),
    ).toHaveLength(3);
    held!.assertActive();
    expect(held!.capture).toEqual(first);
    work.resolve("encrypted");
    expect(await running).toEqual({ value: "encrypted", release: "confirmed" });
    expect(h.execute.mock.calls.at(-1)![1]).toEqual({
      operation: "discard",
      exportId: id(2),
    });
    expect(h.execute.mock.calls.every((call) => call[2]!.signal!.aborted)).toBe(
      true,
    );
    expect(held!.signal.aborted).toBe(true);
    expect(() => held!.assertActive()).toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects invalid input, local execution, early cancellation and overlapping work before effects", async () => {
    const h = setup(),
      callback = vi.fn(async () => "done");
    for (const input of [null, { operation: "context", exportId: id(2) }])
      await expect(
        h.coordinator.run(h.session, input, callback),
      ).rejects.toMatchObject({ code: "invalid_input" });
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(
      h.coordinator.run(h.session, request, callback, {
        signal: cancelled.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.execute).not.toHaveBeenCalled();
    const pending = deferred<string>(),
      running = h.coordinator.run(h.session, request, () => pending.promise);
    await vi.advanceTimersByTimeAsync(0);
    await expect(
      h.coordinator.run(h.session, request, callback),
    ).rejects.toMatchObject({ code: "retry_later" });
    pending.resolve("done");
    await running;
    const local = setup("local");
    await expect(
      local.coordinator.run(local.session, request, callback),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.execute).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
  });
  it("times out uncertain admission and permits an exact retry without leaking timers", async () => {
    const h = setup(),
      callback = vi.fn(async () => "done");
    h.execute.mockImplementationOnce(() => new Promise(() => {}));
    const checked = expect(
      h.coordinator.run(h.session, request, callback),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id(1),
    });
    await vi.advanceTimersByTimeAsync(10000);
    await checked;
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(await h.coordinator.run(h.session, request, callback)).toEqual({
      value: "done",
      release: "confirmed",
    });
    expect(
      h.execute.mock.calls
        .filter((call) => call[1].operation === "begin")
        .map((call) => call[1]),
    ).toEqual([request, request]);
  });
  it("rejects unrelated admission and cleans a known capture after failed initial renewal", async () => {
    const h = setup(),
      callback = vi.fn(async () => "done");
    h.execute.mockResolvedValueOnce(
      personalExportResultSchema.parse({ ...receipt, requestId: id(9) }),
    );
    await expect(
      h.coordinator.run(h.session, request, callback),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id(1),
    });
    expect(h.execute).toHaveBeenCalledTimes(1);
    h.execute
      .mockResolvedValueOnce(personalExportResultSchema.parse(receipt))
      .mockRejectedValueOnce(platformError("recovery_failed"));
    await expect(
      h.coordinator.run(h.session, request, callback),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    expect(h.execute.mock.calls.at(-1)![1].operation).toBe("discard");
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels on sign-out or caller cancellation and isolates cleanup from the cancelled operation", async () => {
    for (const reason of ["sign-out", "caller"]) {
      const h = setup(),
        cancel = new AbortController();
      const checked = expect(
        h.coordinator.run(h.session, request, () => new Promise(() => {}), {
          signal: cancel.signal,
        }),
      ).rejects.toMatchObject({ code: "cancelled" });
      await vi.advanceTimersByTimeAsync(0);
      if (reason === "sign-out") h.scope.clear();
      else cancel.abort();
      await checked;
      expect(
        h.execute.mock.calls.some((call) => call[1].operation === "discard"),
      ).toBe(reason === "caller");
      expect(
        h.execute.mock.calls.every((call) => call[2]!.signal!.aborted),
      ).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("rejects captured content changes during renewal and interrupts its consumer", async () => {
    const h = setup();
    const checked = expect(
      h.coordinator.run(h.session, request, () => new Promise(() => {})),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await vi.advanceTimersByTimeAsync(0);
    h.execute.mockResolvedValueOnce(
      personalExportResultSchema.parse({
        ...captured,
        operation: "renew",
        byteCount: 3,
        expiresAt: "2026-11-04T02:00:00.000Z",
      }),
    );
    await vi.advanceTimersByTimeAsync(900000);
    await checked;
    expect(h.execute.mock.calls.at(-1)![1].operation).toBe("discard");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds a lost renewal reply and still attempts independent disposal", async () => {
    const h = setup();
    const checked = expect(
      h.coordinator.run(h.session, request, () => new Promise(() => {})),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await vi.advanceTimersByTimeAsync(0);
    h.execute.mockImplementationOnce(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(910000);
    await checked;
    expect(h.execute.mock.calls.at(-1)![1].operation).toBe("discard");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("refuses a sleeping or backwards-clock consumer before delayed timers can renew it", async () => {
    for (const shift of [3600000, -1000]) {
      const h = setup(),
        done = deferred<string>();
      let held: HeldPersonalExport | undefined;
      const checked = expect(
        h.coordinator.run(h.session, request, async (value) => {
          held = value;
          return done.promise;
        }),
      ).rejects.toMatchObject({ code: "file_unavailable" });
      await vi.advanceTimersByTimeAsync(0);
      vi.setSystemTime(Date.now() + shift);
      expect(() => held!.assertActive()).toThrowError(
        expect.objectContaining({ code: "file_unavailable" }),
      );
      await checked;
      done.resolve("late");
      expect(
        h.execute.mock.calls.filter((call) => call[1].operation === "renew"),
      ).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("reports bounded scheduled cleanup without discarding successful output", async () => {
    for (const cleanup of ["discarding", "denied", "timeout"]) {
      const h = setup();
      const running = h.coordinator.run(h.session, request, async () => {
        if (cleanup === "discarding")
          h.execute.mockResolvedValueOnce(
            personalExportResultSchema.parse({
              ...discarded,
              state: "discarding",
              removed: 256,
            }),
          );
        else if (cleanup === "denied")
          h.execute.mockRejectedValueOnce(platformError("denied"));
        else h.execute.mockImplementationOnce(() => new Promise(() => {}));
        return "verified archive";
      });
      await vi.advanceTimersByTimeAsync(10000);
      expect(await running).toEqual({
        value: "verified archive",
        release: "unconfirmed",
      });
      expect(
        h.execute.mock.calls.filter((call) => call[1].operation === "discard"),
      ).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("preserves the primary work failure and releases its busy slot after cleanup failure", async () => {
    const h = setup();
    await expect(
      h.coordinator.run(h.session, request, async () => {
        h.execute.mockRejectedValueOnce(platformError("denied"));
        throw platformError("recovery_memory");
      }),
    ).rejects.toMatchObject({ code: "recovery_memory" });
    expect(
      await h.coordinator.run(h.session, request, async () => "retry"),
    ).toEqual({ value: "retry", release: "confirmed" });
    expect(vi.getTimerCount()).toBe(0);
  });
});
