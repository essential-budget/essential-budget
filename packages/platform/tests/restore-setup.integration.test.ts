import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { restoreSetupFixture } from "./restore-setup-fixture.js";
const choices = {
  settings: "keep-current",
  notifications: "use-backup",
  device: "use-backup",
};
afterEach(() => vi.useRealTimers());
it("requires review, journals before admission and adopts only exact durable publication", async () => {
  const f = restoreSetupFixture(),
    setup = f.create(),
    states: unknown[] = [];
  setup.subscribe(() => states.push(setup.getSnapshot()));
  f.read.mockImplementationOnce(async () => {
    expect(f.journal.read()).toEqual([f.record]);
    expect(f.adopt).not.toHaveBeenCalled();
    return f.complete;
  });
  const pending = setup.start({
    entries: [
      {
        file: new File(["secret rows"], "budget.zip"),
        passphrase: "synthetic secret",
      },
    ],
  });
  expect(setup.getSnapshot().phase).toBe("review");
  expect(f.read).not.toHaveBeenCalled();
  expect(() => setup.confirm({})).toThrow();
  setup.confirm(choices);
  await pending;
  expect(setup.getSnapshot().phase).toBe("complete");
  expect(f.adopt).toHaveBeenCalledOnce();
  expect(f.adopt).toHaveBeenCalledWith(
    f.devicePreferences,
    expect.any(AbortSignal),
  );
  expect(f.published).toHaveBeenCalledOnce();
  expect(f.journal.read()).toEqual([]);
  expect(JSON.stringify(states)).not.toContain("synthetic secret");
  expect(JSON.stringify(states)).not.toContain("secret rows");
  expect(JSON.stringify(states)).not.toContain("budget.zip");
  setup.reset();
  expect(setup.getSnapshot().phase).toBe("input");
  setup.dispose();
});
it("reconciles a lost receipt after reload with identical admission and no archive replay", async () => {
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  const first = f.create();
  f.commit.mockRejectedValueOnce(
    platformError("transport_outcome_unknown", f.request.requestId),
  );
  await expect(first.check(f.request.requestId)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(first.getSnapshot().phase).toBe("pending");
  first.dispose();
  f.resolve.mockResolvedValueOnce({
    state: "submitted",
    requestId: f.request.requestId,
    stageId: f.request.stageId,
    receipt: f.receipt,
  });
  const reopened = f.create();
  await reopened.check(f.request.requestId);
  expect(f.commit.mock.calls.map((call) => call[1])).toEqual([f.request]);
  expect(f.archive).not.toHaveBeenCalled();
  expect(reopened.getSnapshot().phase).toBe("complete");
  reopened.dispose();
});
it("preserves unknown submissions and refuses changed counts before device adoption", async () => {
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  f.journal.acknowledge(f.intent, f.receipt);
  f.read.mockResolvedValueOnce({
    ...f.complete,
    publication: { ...f.complete.publication, images: 2 },
  });
  const setup = f.create();
  await expect(setup.check(f.request.requestId)).rejects.toThrow();
  expect(f.adopt).not.toHaveBeenCalled();
  expect(f.journal.read()).toEqual([f.record]);
  expect(setup.getSnapshot()).toMatchObject({ phase: "pending", result: null });
  await setup.check(f.request.requestId);
  expect(setup.getSnapshot().phase).toBe("complete");
  setup.dispose();
});
it("retries only unfinished completion work when device or refresh effects fail", async () => {
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  f.journal.acknowledge(f.intent, f.receipt);
  f.adopt.mockRejectedValueOnce(platformError("retry_later"));
  const setup = f.create();
  await expect(setup.check(f.request.requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(setup.getSnapshot().phase).toBe("finish-retry");
  expect(f.published).not.toHaveBeenCalled();
  f.published.mockRejectedValueOnce(platformError("retry_later"));
  await expect(setup.finish()).rejects.toMatchObject({ code: "retry_later" });
  await setup.finish();
  expect(f.adopt).toHaveBeenCalledTimes(2);
  expect(f.read).toHaveBeenCalledOnce();
  expect(f.commit).not.toHaveBeenCalled();
  expect(f.journal.read()).toEqual([]);
  setup.dispose();
});
it("ends automatic polling after a bounded batch and enforces a stalled-read deadline", async () => {
  vi.useFakeTimers();
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  f.journal.acknowledge(f.intent, f.receipt);
  f.read.mockResolvedValue(f.pending);
  const setup = f.create(),
    pending = setup.check(f.request.requestId);
  await vi.advanceTimersByTimeAsync(7000);
  await pending;
  expect(f.read).toHaveBeenCalledTimes(8);
  expect(setup.getSnapshot().phase).toBe("pending");
  expect(f.adopt).not.toHaveBeenCalled();
  f.read.mockImplementationOnce(() => new Promise(() => {}));
  const blocked = setup.check(f.request.requestId),
    failed = expect(blocked).rejects.toMatchObject({ code: "retry_later" });
  await vi.advanceTimersByTimeAsync(10000);
  await failed;
  expect(vi.getTimerCount()).toBe(0);
  expect(f.journal.read()).toEqual([f.record]);
  setup.dispose();
});
it("clears review on cancel and fences late publication after sign-out", async () => {
  const f = restoreSetupFixture(),
    setup = f.create();
  const pending = setup.start({}),
    rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  await expect(setup.start({})).rejects.toMatchObject({ code: "retry_later" });
  setup.cancel();
  await rejected;
  expect(setup.getSnapshot()).toMatchObject({ phase: "input", review: null });
  expect(f.journal.read()).toEqual([]);
  f.journal.put(f.intent);
  f.journal.acknowledge(f.intent, f.receipt);
  let resolve!: (value: typeof f.complete) => void;
  f.read.mockImplementationOnce(
    () =>
      new Promise((yes) => {
        resolve = yes;
      }),
  );
  const reading = setup.check(f.request.requestId),
    failed = expect(reading).rejects.toMatchObject({ code: "cancelled" });
  f.lifetime.abort();
  resolve(f.complete);
  await failed;
  expect(f.adopt).not.toHaveBeenCalled();
  expect(f.journal.read()).toEqual([f.record]);
  expect(setup.getSnapshot()).toMatchObject({
    phase: "closed",
    review: null,
    pending: [],
    result: null,
  });
});
it("retains a confirmed terminal failure until acknowledged and never adopts preferences", async () => {
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  f.journal.acknowledge(f.intent, f.receipt);
  f.read.mockResolvedValueOnce({
    ...f.pending,
    job: {
      ...f.pending.job,
      state: "failed",
      finishedAt: f.pending.job.createdAt,
      error: platformError("recovery_failed"),
    },
  });
  const setup = f.create();
  await setup.check(f.request.requestId);
  expect(setup.getSnapshot().phase).toBe("failed");
  expect(f.adopt).not.toHaveBeenCalled();
  expect(f.journal.read()).toEqual([f.record]);
  setup.reset();
  expect(f.journal.read()).toEqual([]);
  expect(setup.getSnapshot().phase).toBe("input");
  setup.dispose();
});
it("stops before admission when durable tracking cannot be written", async () => {
  const f = restoreSetupFixture(),
    setup = f.create();
  vi.spyOn(f.storage, "setItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  const pending = setup.start({}),
    failed = expect(pending).rejects.toMatchObject({
      code: "recovery_storage",
    });
  setup.confirm(choices);
  await failed;
  expect(f.read).not.toHaveBeenCalled();
  expect(f.adopt).not.toHaveBeenCalled();
  expect(setup.getSnapshot().phase).toBe("input");
  setup.dispose();
});

it("clears an unsubmitted restore only after correlated authoritative absence and explicit acknowledgement", async () => {
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  const setup = f.create();
  f.resolve.mockRejectedValueOnce(platformError("denied"));
  await expect(setup.check(f.request.requestId)).rejects.toMatchObject({
    code: "denied",
  });
  expect(setup.getSnapshot().phase).toBe("pending");
  expect(() => setup.reset()).toThrow();
  expect(f.journal.read()).toHaveLength(1);
  f.resolve.mockResolvedValueOnce({
    state: "absent",
    requestId: f.request.requestId,
    stageId: f.request.stageId,
  });
  await setup.check(f.request.requestId);
  expect(setup.getSnapshot().phase).toBe("not-submitted");
  expect(f.journal.read()).toHaveLength(1);
  expect(f.commit).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  expect(f.adopt).not.toHaveBeenCalled();
  setup.reset();
  expect(f.journal.read()).toEqual([]);
  expect(setup.getSnapshot().phase).toBe("input");
  setup.dispose();
});
it("retains tracking after a foreign absence reply and discovers another tab's pending request before preparation", async () => {
  const f = restoreSetupFixture(),
    setup = f.create();
  f.journal.put(f.intent);
  await expect(setup.start({})).rejects.toMatchObject({ code: "retry_later" });
  expect(setup.getSnapshot()).toMatchObject({
    phase: "pending",
    pending: [{ intent: f.intent }],
  });
  expect(f.archive).not.toHaveBeenCalled();
  f.resolve.mockResolvedValueOnce({
    state: "absent",
    requestId: f.request.requestId,
    stageId: f.receipt.jobId,
  });
  await expect(setup.check(f.request.requestId)).rejects.toThrow();
  expect(f.journal.read()).toHaveLength(1);
  expect(() => setup.reset()).toThrow();
  setup.dispose();
});

it("retains completion context when storage reread fails after journal removal", async () => {
  const f = restoreSetupFixture();
  f.journal.put(f.intent);
  f.journal.acknowledge(f.intent, f.receipt);
  const setup = f.create(),
    remove = f.journal.remove;
  vi.spyOn(f.journal, "remove").mockImplementationOnce((intent) => {
    remove(intent);
    vi.spyOn(f.journal, "read").mockImplementationOnce(() => {
      throw platformError("recovery_storage");
    });
  });
  await expect(setup.check(f.request.requestId)).rejects.toMatchObject({
    code: "recovery_storage",
  });
  expect(setup.getSnapshot().phase).toBe("finish-retry");
  expect(f.journal.read()).toEqual([]);
  await setup.finish();
  expect(setup.getSnapshot().phase).toBe("complete");
  expect(f.adopt).toHaveBeenCalledOnce();
  expect(f.read).toHaveBeenCalledOnce();
  expect(f.commit).not.toHaveBeenCalled();
  setup.dispose();
});
