import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionContextSchema } from "@essential-budget/core";
import {
  recoveryCryptoRequestSchema,
  type RecoveryCryptoReply,
} from "@essential-budget/core/recovery-keys";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { createReportExportSetup } from "../src/report-export-setup.js";
import type { createBrowserReportExportWorker } from "../src/browser-report-export-worker.js";
import type { createBrowserRecoveryCrypto } from "../src/browser-recovery-crypto.js";
import { interruptible } from "../src/async-request.js";
import { workbookFixtureTable } from "./report-workbook-fixture.js";
const id = "00000000-0000-4000-8000-000000000001";
const context = sessionContextSchema.parse({
  connectionId: id,
  mode: "hosted",
  generation: 1,
  instanceId: id,
  userId: id,
});
const material = {
  format: "essential-budget-recovery-key-v1" as const,
  keyId: id,
  recipient: "age1" + "q".repeat(58),
  identitySha256: "a".repeat(64),
  encryptedIdentity: btoa(
    `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
      "x".repeat(40),
  ),
};
const passphrase = "synthetic maple river silver lantern";
const enrollment = {
  passphrase,
  confirmation: passphrase,
  independentRecoveryConfirmed: true,
};
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});
function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup() {
  const lifetime = new AbortController(),
    ports = new MessageChannel();
  let finish: (
    receipt: Awaited<
      ReturnType<ReturnType<typeof createBrowserReportExportWorker>["run"]>
    >,
  ) => void = () => {
    throw new Error("No active fixture delivery");
  };
  const scopes: Array<{
    controller: AbortController;
    failure: PlatformError | null;
    dispose: ReturnType<typeof vi.fn<() => void>>;
  }> = [];
  const captureRead = vi.fn(() => {
    const current = {
      controller: new AbortController(),
      failure: null as PlatformError | null,
      dispose: vi.fn<() => void>(),
    };
    current.dispose.mockImplementation(() => current.controller.abort());
    scopes.push(current);
    return {
      signal: current.controller.signal,
      assertActive() {
        if (current.failure) throw current.failure;
        if (current.controller.signal.aborted) throw platformError("cancelled");
      },
      dispose: current.dispose,
    };
  });
  const execute = vi.fn<
    ReturnType<typeof createBrowserRecoveryCrypto>["execute"]
  >(async (_context, value) => ({
    requestId: recoveryCryptoRequestSchema.parse(value).requestId,
    state: "prepared",
    material,
  }));
  const run = vi.fn<ReturnType<typeof createBrowserReportExportWorker>["run"]>(
    async (_context, _report, _key, deliver, options) => {
      await deliver(
        { id, bytes: 1000, kind: "report" },
        ports.port2,
        options!.signal!,
      );
      return new Promise((resolve, reject) => {
        const signal = options!.signal!;
        const abort = () => reject(platformError("cancelled"));
        signal.addEventListener("abort", abort, { once: true });
        finish = (receipt) => {
          signal.removeEventListener("abort", abort);
          resolve(receipt);
        };
        if (signal.aborted) abort();
      });
    },
  );
  const register = vi.fn(
    async () => `https://example.test/__eb_archive__/${id}`,
  );
  const controller = createReportExportSetup({
    context,
    lifetime: lifetime.signal,
    captureRead,
    crypto: { execute },
    archive: { run },
    delivery: { register },
    createId: () => id,
  });
  cleanups.push(() => {
    controller.dispose();
    ports.port1.close();
    ports.port2.close();
  });
  const report = () => ({
    kind: "csv",
    budgetId: id,
    scopeRevision: 4,
    table: workbookFixtureTable(),
  });
  const complete = (delivery: "delivered" | "cancelled" = "delivered") =>
    finish({ delivery, cleanup: "complete", bytes: 1000 });
  return {
    controller,
    lifetime,
    captureRead,
    scopes,
    execute,
    run,
    register,
    report,
    complete,
  };
}
describe("ephemeral protected report setup", () => {
  it("holds a committed read before key preparation, publishes no secrets or report rows and completes explicit delivery", async () => {
    const f = setup(),
      states: unknown[] = [];
    f.controller.subscribe(() => states.push(f.controller.getSnapshot()));
    f.execute.mockImplementationOnce(async (_context, value) => {
      expect(f.captureRead).toHaveBeenCalledOnce();
      return {
        requestId: recoveryCryptoRequestSchema.parse(value).requestId,
        state: "prepared",
        material,
      };
    });
    const report = f.report();
    const pending = f.controller.start(enrollment, report);
    report.table.rows = [];
    await vi.waitFor(() =>
      expect(f.controller.getSnapshot().phase).toBe("ready"),
    );
    expect(f.run.mock.calls[0]![1]).toMatchObject({
      table: { rows: workbookFixtureTable().rows },
    });
    expect(f.run.mock.calls[0]![2]).toEqual(material);
    for (const secret of [
      passphrase,
      material.encryptedIdentity,
      "Café",
      "Synthetic workbook",
    ])
      expect(JSON.stringify(states)).not.toContain(secret);
    expect(f.controller.beginDownload()).toBe(true);
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "delivering",
      url: null,
    });
    expect(f.controller.beginDownload()).toBe(false);
    f.complete();
    await pending;
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "complete",
      receipt: { delivery: "delivered", bytes: 1000 },
    });
    expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
    await expect(f.controller.retry()).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
  it("rejects malformed enrollment/capture and concurrent preparation without replacing a running capture", async () => {
    const f = setup();
    await expect(f.controller.start({}, f.report())).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(f.controller.start(enrollment, {})).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f.execute).not.toHaveBeenCalled();
    const pending = f.controller.start(enrollment, f.report());
    const rejected = expect(pending).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(
      f.controller.start(enrollment, f.report()),
    ).rejects.toMatchObject({ code: "retry_later" });
    f.controller.cancel();
    await rejected;
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "input",
      error: null,
    });
  });
  it("retries exact captured values and the same key without retaining or requesting the passphrase again", async () => {
    const f = setup(),
      report = f.report();
    f.run.mockRejectedValueOnce(platformError("retry_later"));
    await expect(f.controller.start(enrollment, report)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.controller.getSnapshot().phase).toBe("retry");
    report.table.rows = [];
    const retry = f.controller.retry();
    await vi.waitFor(() =>
      expect(f.controller.getSnapshot().phase).toBe("ready"),
    );
    expect(f.execute).toHaveBeenCalledOnce();
    expect(f.captureRead).toHaveBeenCalledOnce();
    expect(f.run.mock.calls[1]![1]).toEqual(f.run.mock.calls[0]![1]);
    expect(f.run.mock.calls[1]![2]).toEqual(material);
    f.complete();
    await retry;
  });
  it("drops an idle retry capture when its read scope changes", async () => {
    const f = setup();
    f.run.mockRejectedValueOnce(platformError("retry_later"));
    await expect(
      f.controller.start(enrollment, f.report()),
    ).rejects.toMatchObject({ code: "retry_later" });
    f.scopes[0]!.failure = platformError("denied");
    f.scopes[0]!.controller.abort();
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "input",
      url: null,
      error: platformError("denied"),
    });
    await expect(f.controller.retry()).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
  });
  it("cancels cryptography on read invalidation and ignores a late prepared key", async () => {
    const f = setup(),
      keyReady = gate<RecoveryCryptoReply>();
    let signal: AbortSignal | undefined;
    f.execute.mockImplementationOnce(async (_context, _request, options) => {
      signal = options!.signal!;
      return interruptible(keyReady.promise, signal);
    });
    const pending = f.controller.start(enrollment, f.report());
    const rejected = expect(pending).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.controller.getSnapshot().phase).toBe("preparing");
    f.scopes[0]!.failure = platformError("retry_later");
    f.scopes[0]!.controller.abort();
    await rejected;
    expect(signal?.aborted).toBe(true);
    keyReady.resolve({ requestId: id, state: "prepared", material });
    await Promise.resolve();
    expect(f.run).not.toHaveBeenCalled();
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "input",
      error: platformError("retry_later"),
    });
  });
  it.each(["scope", "lifetime", "cancel"] as const)(
    "clears a ready URL and stops delivery after %s invalidation",
    async (boundary) => {
      const f = setup(),
        pending = f.controller.start(enrollment, f.report());
      const rejected = expect(pending).rejects.toMatchObject({
        code: boundary === "scope" ? "denied" : "cancelled",
      });
      await vi.waitFor(() =>
        expect(f.controller.getSnapshot().phase).toBe("ready"),
      );
      if (boundary === "scope") {
        f.scopes[0]!.failure = platformError("denied");
        f.scopes[0]!.controller.abort();
      } else if (boundary === "lifetime") f.lifetime.abort();
      else f.controller.cancel();
      await rejected;
      expect(f.controller.getSnapshot().url).toBeNull();
      expect(f.controller.beginDownload()).toBe(false);
      expect(f.controller.getSnapshot().phase).toBe(
        boundary === "lifetime" ? "closed" : "input",
      );
      expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
    },
  );
  it("rechecks read eligibility on download initiation even before a scope notification", async () => {
    const f = setup(),
      pending = f.controller.start(enrollment, f.report());
    const rejected = expect(pending).rejects.toMatchObject({ code: "denied" });
    await vi.waitFor(() =>
      expect(f.controller.getSnapshot().phase).toBe("ready"),
    );
    f.scopes[0]!.failure = platformError("denied");
    expect(f.controller.beginDownload()).toBe(false);
    await rejected;
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "input",
      url: null,
      error: platformError("denied"),
    });
  });
  it("keeps interrupted one-use delivery retryable while preserving the captured revision", async () => {
    const f = setup(),
      pending = f.controller.start(enrollment, f.report());
    await vi.waitFor(() =>
      expect(f.controller.getSnapshot().phase).toBe("ready"),
    );
    f.complete("cancelled");
    await pending;
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "retry",
      receipt: { delivery: "cancelled" },
    });
    expect(f.scopes[0]!.dispose).not.toHaveBeenCalled();
    f.controller.cancel();
    expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
  });
  it("rejects mismatched or failed key replies without preparing an archive", async () => {
    for (const reply of [
      { requestId: id, state: "failed", code: "recovery_memory" },
      {
        requestId: id,
        state: "verified",
        keyId: id,
        recipient: material.recipient,
      },
      {
        requestId: "00000000-0000-4000-8000-000000000009",
        state: "prepared",
        material,
      },
    ] as const) {
      const f = setup();
      f.execute.mockResolvedValueOnce(reply);
      await expect(
        f.controller.start(enrollment, f.report()),
      ).rejects.toMatchObject({
        code: reply.state === "failed" ? "recovery_memory" : "recovery_invalid",
      });
      expect(f.run).not.toHaveBeenCalled();
      expect(f.controller.getSnapshot().phase).toBe("input");
      expect(f.scopes[0]!.dispose).toHaveBeenCalledOnce();
    }
  });
  it("isolates observer exceptions and rejects further work after disposal", async () => {
    const f = setup();
    f.controller.subscribe(() => {
      throw new Error("Synthetic observer detail");
    });
    const pending = f.controller.start(enrollment, f.report());
    await vi.waitFor(() =>
      expect(f.controller.getSnapshot().phase).toBe("ready"),
    );
    f.complete();
    await pending;
    f.controller.dispose();
    await expect(
      f.controller.start(enrollment, f.report()),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(f.controller.getSnapshot().phase).toBe("closed");
  });
});
