import { expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { createArchiveMaintenanceWorker } from "../src/archive-maintenance-worker.js";
import type { sweepBrowserArchiveJobs } from "../src/browser-archive-sweep.js";
const requestId = "00000000-0000-4000-8000-000000000001";
function fixture(
  sweep: (signal: AbortSignal) => ReturnType<typeof sweepBrowserArchiveJobs>,
) {
  const post = vi.fn(),
    close = vi.fn(),
    worker = createArchiveMaintenanceWorker({ sweep, post, close });
  return { worker, post, close };
}
it("advances one bounded candidate only after its parent's next command", async () => {
  const released = vi.fn(),
    steps = vi.fn();
  const f = fixture(async function* () {
    try {
      for (const state of ["complete", "more", "busy", "foreign"] as const) {
        steps();
        yield { jobId: requestId, state };
      }
    } finally {
      released();
    }
  });
  for (let sequence = 1; sequence <= 4; sequence++) {
    await f.worker.receive({ requestId, sequence });
    expect(steps).toHaveBeenCalledTimes(sequence);
    expect(f.post).toHaveBeenLastCalledWith({
      requestId,
      sequence,
      state: "progress",
      outcome: ["complete", "more", "busy", "foreign"][sequence - 1],
    });
  }
  expect(released).not.toHaveBeenCalled();
  await f.worker.receive({ requestId, sequence: 5 });
  expect(released).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
  expect(f.post).toHaveBeenLastCalledWith({
    requestId,
    sequence: 5,
    state: "complete",
  });
  await f.worker.receive({ requestId, sequence: 6 });
  expect(f.post).toHaveBeenCalledTimes(5);
});
it("closes pending cleanup before reporting and never accumulates another uncertain owner", async () => {
  const released = vi.fn(),
    second = vi.fn();
  const f = fixture(async function* () {
    try {
      yield { jobId: requestId, state: "pending" };
      second();
    } finally {
      released();
    }
  });
  await f.worker.receive({ requestId, sequence: 1 });
  expect(released).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  expect(f.post).toHaveBeenCalledWith({
    requestId,
    sequence: 1,
    state: "progress",
    outcome: "pending",
  });
  expect(f.close).toHaveBeenCalledOnce();
});
it("refuses overlapping commands and fences a late native result after disposal", async () => {
  let resolve!: () => void, observed!: AbortSignal;
  const f = fixture(async function* (signal) {
    observed = signal;
    await new Promise<void>((done) => {
      resolve = done;
    });
    yield { jobId: null, state: "foreign" };
  });
  const pending = f.worker.receive({ requestId, sequence: 1 });
  await f.worker.receive({ requestId, sequence: 2 });
  expect(observed.aborted).toBe(true);
  expect(f.post).toHaveBeenCalledWith(
    expect.objectContaining({
      state: "failed",
      error: expect.objectContaining({ code: "recovery_invalid" }),
    }),
  );
  resolve();
  await pending;
  expect(f.post).toHaveBeenCalledOnce();
  f.worker.dispose();
  expect(f.close).toHaveBeenCalledOnce();
});
it("rejects malformed starts, changed incarnations and skipped acknowledgements", async () => {
  for (const first of [null, { requestId, sequence: 2 }]) {
    const f = fixture(async function* () {
      yield { jobId: null, state: "foreign" };
    });
    await f.worker.receive(first);
    expect(f.close).toHaveBeenCalledOnce();
  }
  for (const next of [
    { requestId: "00000000-0000-4000-8000-000000000002", sequence: 2 },
    { requestId, sequence: 3 },
  ]) {
    const f = fixture(async function* () {
      yield { jobId: null, state: "foreign" };
    });
    await f.worker.receive({ requestId, sequence: 1 });
    await f.worker.receive(next);
    expect(f.post).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: "failed" }),
    );
    expect(f.close).toHaveBeenCalledOnce();
  }
});
it("normalizes native failures and closes on a failed result allocation", async () => {
  const f = fixture(async function* () {
    throw platformError("recovery_storage");
    yield { jobId: null, state: "foreign" };
  });
  await f.worker.receive({ requestId, sequence: 1 });
  expect(f.post).toHaveBeenCalledWith(
    expect.objectContaining({
      state: "failed",
      error: expect.objectContaining({ code: "recovery_storage" }),
    }),
  );
  expect(f.close).toHaveBeenCalledOnce();
  const g = fixture(async function* () {
    yield { jobId: null, state: "foreign" };
  });
  g.post.mockImplementationOnce(() => {
    throw new Error("Synthetic send failure");
  });
  await g.worker.receive({ requestId, sequence: 1 });
  expect(g.close).toHaveBeenCalledOnce();
});
