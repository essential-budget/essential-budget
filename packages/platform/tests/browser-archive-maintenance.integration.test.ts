import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  createBrowserArchiveMaintenance,
  type ArchiveMaintenanceWorkerPort,
} from "../src/browser-archive-maintenance.js";
const id = "00000000-0000-4000-8000-000000000001";
afterEach(() => vi.useRealTimers());
function fixture() {
  let observer!: Parameters<ArchiveMaintenanceWorkerPort["listen"]>[0];
  const remove = vi.fn(),
    post = vi.fn<ArchiveMaintenanceWorkerPort["post"]>(),
    terminate = vi.fn();
  const createWorker = vi.fn(() => ({
    post,
    terminate,
    listen(value: typeof observer) {
      observer = value;
      return remove;
    },
  }));
  const controller = createBrowserArchiveMaintenance({
    createWorker,
    createId: () => id,
  });
  const reply = (value: object) =>
    observer.message({ ...post.mock.calls.at(-1)![0], ...value });
  return {
    controller,
    createWorker,
    post,
    terminate,
    remove,
    reply,
    observer: () => observer,
  };
}
it("permits one cursor step per validated result and preserves active jobs", async () => {
  const f = fixture(),
    changed = vi.fn(),
    unsubscribe = f.controller.subscribe(changed);
  const pending = f.controller.start();
  expect(f.controller.start()).toBe(pending);
  expect(f.post).toHaveBeenCalledOnce();
  for (const outcome of ["complete", "more", "busy", "complete"])
    f.reply({ state: "progress", outcome });
  expect(f.post.mock.calls.map((call) => call[0].sequence)).toEqual([
    1, 2, 3, 4, 5,
  ]);
  f.reply({ state: "complete" });
  await pending;
  expect(f.controller.getSnapshot()).toMatchObject({
    phase: "complete",
    busy: true,
    foreign: false,
  });
  expect(f.terminate).toHaveBeenCalledOnce();
  expect(f.remove).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalled();
  unsubscribe();
  f.controller.dispose();
});
it("stops pending cleanup and uses a new Worker for explicit retry", async () => {
  const f = fixture(),
    pending = f.controller.start();
  f.reply({ state: "progress", outcome: "pending" });
  await pending;
  expect(f.post).toHaveBeenCalledOnce();
  expect(f.controller.getSnapshot().phase).toBe("pending");
  f.controller.dismiss();
  expect(f.controller.getSnapshot().dismissed).toBe(true);
  const retry = f.controller.start();
  f.reply({ state: "complete" });
  await retry;
  expect(f.createWorker).toHaveBeenCalledTimes(2);
  expect(f.terminate).toHaveBeenCalledTimes(2);
  expect(f.controller.getSnapshot()).toMatchObject({
    phase: "complete",
    dismissed: false,
  });
  f.controller.dispose();
});
it("preserves foreign contents and reports that verification remains incomplete", async () => {
  const f = fixture(),
    pending = f.controller.start();
  f.reply({ state: "progress", outcome: "foreign" });
  f.reply({ state: "complete" });
  await pending;
  expect(f.controller.getSnapshot()).toMatchObject({
    phase: "pending",
    foreign: true,
  });
  f.controller.dispose();
});
it("terminates stale, malformed or failed peers without sending another step", async () => {
  for (const reply of [
    { state: "complete", requestId: "00000000-0000-4000-8000-000000000002" },
    { state: "progress", outcome: "complete", sequence: 2 },
    { state: "failed", error: platformError("recovery_storage") },
    { state: "unknown" },
  ]) {
    const f = fixture(),
      pending = f.controller.start();
    f.reply(reply);
    await pending;
    expect(f.controller.getSnapshot().phase).toBe("failed");
    expect(f.post).toHaveBeenCalledOnce();
    expect(f.terminate).toHaveBeenCalledOnce();
    f.controller.dispose();
  }
});
it("bounds an unresponsive Worker and clears timers on cancel and page disposal", async () => {
  vi.useFakeTimers();
  const f = fixture(),
    pending = f.controller.start();
  await vi.advanceTimersByTimeAsync(60000);
  await pending;
  expect(f.controller.getSnapshot()).toMatchObject({
    phase: "failed",
    error: { code: "retry_later" },
  });
  const second = f.controller.start(),
    stale = f.observer();
  f.controller.cancel();
  await second;
  stale.message({ requestId: id, sequence: 1, state: "complete" });
  expect(f.controller.getSnapshot().phase).toBe("idle");
  const third = f.controller.start();
  f.controller.dispose();
  await third;
  await f.controller.start();
  expect(f.createWorker).toHaveBeenCalledTimes(3);
  expect(f.terminate).toHaveBeenCalledTimes(3);
  expect(f.controller.getSnapshot().phase).toBe("closed");
  expect(vi.getTimerCount()).toBe(0);
});
it("handles constructor, send and runtime errors with bounded cleanup", async () => {
  const f = fixture();
  f.createWorker.mockImplementationOnce(() => {
    throw platformError("recovery_memory");
  });
  await f.controller.start();
  expect(f.controller.getSnapshot()).toMatchObject({
    phase: "failed",
    error: { code: "recovery_memory" },
  });
  f.post.mockImplementationOnce(() => {
    throw new Error("Synthetic send failure");
  });
  await f.controller.start();
  expect(f.terminate).toHaveBeenCalledOnce();
  const pending = f.controller.start();
  f.observer().error();
  await pending;
  expect(f.controller.getSnapshot()).toMatchObject({
    phase: "failed",
    error: { code: "recovery_failed" },
  });
  f.controller.dispose();
});
