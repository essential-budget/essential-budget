import { afterEach, expect, it, vi } from "vitest";
import { sessionContextSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createBudgetExportSetup } from "../src/budget-export-setup.js";
import type { createBrowserBudgetExportWorker } from "../src/browser-budget-export-worker.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context = sessionContextSchema.parse({
  connectionId: id(1),
  instanceId: id(2),
  userId: id(3),
  mode: "hosted",
  generation: 1,
});
const url = "https://example.test/__eb_archive__/" + id(4),
  cleanups: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});
function setup() {
  const lifetime = new AbortController(),
    ports = new MessageChannel();
  let finish!: (
    value: Awaited<
      ReturnType<ReturnType<typeof createBrowserBudgetExportWorker>["run"]>
    >,
  ) => void;
  const archive = vi.fn<
    ReturnType<typeof createBrowserBudgetExportWorker>["run"]
  >(async (_context, _input, deliver, options) => {
    await deliver({ id: id(4), bytes: 1000 }, ports.port2, options!.signal!);
    return new Promise((resolve, reject) => {
      finish = resolve;
      const abort = () => reject(platformError("cancelled"));
      options!.signal!.addEventListener("abort", abort, { once: true });
      if (options!.signal!.aborted) abort();
    });
  });
  const register = vi.fn(async () => url);
  const controller = createBudgetExportSetup({
    context,
    budgetId: id(10),
    lifetime: lifetime.signal,
    archive: { run: archive },
    delivery: { register },
  });
  cleanups.push(() => {
    controller.dispose();
    ports.port1.close();
    ports.port2.close();
  });
  return {
    controller,
    lifetime,
    archive,
    register,
    finish: (delivery: "delivered" | "cancelled" = "delivered") =>
      finish({ delivery, cleanup: "complete", holdRelease: "confirmed" }),
  };
}
it("binds selected generation, registers only a verified offer and waits for delivery", async () => {
  const h = setup(),
    states: unknown[] = [];
  h.controller.subscribe(() => states.push(h.controller.getSnapshot()));
  const run = h.controller.start(id(20));
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot().phase).toBe("ready"),
  );
  expect(h.archive.mock.calls[0]?.[1]).toEqual({
    budgetId: id(10),
    generationId: id(20),
  });
  expect(h.controller.getSnapshot()).toMatchObject({
    url,
    generationId: id(20),
    receipt: null,
  });
  expect(h.controller.beginDownload()).toBe(true);
  expect(h.controller.getSnapshot().phase).toBe("delivering");
  h.finish();
  await run;
  expect(h.controller.getSnapshot()).toMatchObject({
    phase: "complete",
    url: null,
    generationId: id(20),
    receipt: { delivery: "delivered" },
  });
  expect(JSON.stringify(states)).not.toMatch(
    /passphrase|encryptedIdentity|accessToken/,
  );
});
it("retries the same generation after refusal or cancelled delivery", async () => {
  const h = setup();
  h.archive.mockRejectedValueOnce(platformError("file_unavailable"));
  await expect(h.controller.start(id(20))).rejects.toMatchObject({
    code: "file_unavailable",
  });
  expect(h.controller.getSnapshot()).toMatchObject({
    phase: "retry",
    generationId: id(20),
  });
  const retry = h.controller.retry();
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot().phase).toBe("ready"),
  );
  h.finish("cancelled");
  await retry;
  expect(h.controller.getSnapshot().phase).toBe("retry");
  const next = h.controller.retry();
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot().phase).toBe("ready"),
  );
  h.finish();
  await next;
  expect(h.archive.mock.calls.map((call) => call[1])).toEqual(
    Array(3).fill({ budgetId: id(10), generationId: id(20) }),
  );
});
it("refuses overlap and invalid actions and clears selection and offer on cancellation", async () => {
  const h = setup();
  expect(h.controller.beginDownload()).toBe(false);
  await expect(h.controller.retry()).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(h.controller.start("invalid")).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(h.archive).not.toHaveBeenCalled();
  const run = h.controller.start(id(20)),
    checked = expect(run).rejects.toMatchObject({ code: "cancelled" });
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot().phase).toBe("ready"),
  );
  await expect(h.controller.start(id(21))).rejects.toMatchObject({
    code: "retry_later",
  });
  h.controller.cancel();
  await checked;
  expect(h.controller.getSnapshot()).toMatchObject({
    phase: "input",
    url: null,
    generationId: null,
  });
  expect(h.archive.mock.calls[0]?.[3]?.signal?.aborted).toBe(true);
  await expect(h.controller.retry()).rejects.toMatchObject({
    code: "invalid_input",
  });
});
it("invalidates active delivery on sign-out and disposes without replay", async () => {
  const h = setup(),
    run = h.controller.start(id(20)),
    checked = expect(run).rejects.toMatchObject({ code: "cancelled" });
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot().phase).toBe("ready"),
  );
  h.lifetime.abort();
  await checked;
  expect(h.controller.getSnapshot()).toMatchObject({
    phase: "closed",
    url: null,
    generationId: null,
  });
  expect(h.controller.beginDownload()).toBe(false);
  await expect(h.controller.start(id(20))).rejects.toMatchObject({
    code: "cancelled",
  });
});
it("does not let observers change delivery outcomes", async () => {
  const h = setup();
  h.controller.subscribe(() => {
    throw new Error("synthetic observer refusal");
  });
  const run = h.controller.start(id(20));
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot().phase).toBe("ready"),
  );
  h.finish();
  await run;
  expect(h.controller.getSnapshot().phase).toBe("complete");
});
