import { expect, it, vi } from "vitest";
import {
  sessionContextSchema,
  initialPreferences,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  recoveryCryptoRequestSchema,
  type RecoveryCryptoReply,
} from "@essential-budget/core/recovery-keys";
import { createPersonalExportSetup } from "../src/personal-export-setup.js";
import type { createBrowserPersonalExportWorker } from "../src/browser-personal-export-worker.js";
const id = "00000000-0000-4000-8000-000000000001";
const context = sessionContextSchema.parse({
  connectionId: id,
  mode: "hosted",
  generation: 1,
  instanceId: id,
  userId: id,
});
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const material = {
  format: "essential-budget-recovery-key-v1" as const,
  keyId: id,
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: btoa(header + "x".repeat(107)),
  identitySha256: "a".repeat(64),
};
const defaultPreferences = initialPreferences(undefined, "en");
const passphrase = "synthetic maple river silver lantern";
const enrollment = {
  passphrase,
  confirmation: passphrase,
  independentRecoveryConfirmed: true,
};
const url = "https://example.test/__eb_archive__/" + id;
function setup() {
  const lifetime = new AbortController(),
    ports = new MessageChannel();
  let finish!: (
    value: Awaited<
      ReturnType<ReturnType<typeof createBrowserPersonalExportWorker>["run"]>
    >,
  ) => void;
  const execute = vi.fn(
    async (
      _context: typeof context,
      value: unknown,
    ): Promise<RecoveryCryptoReply> => ({
      requestId: recoveryCryptoRequestSchema.parse(value).requestId,
      state: "prepared",
      material,
    }),
  );
  const run = vi.fn<
    ReturnType<typeof createBrowserPersonalExportWorker>["run"]
  >(async (_context, _value, deliver, options) => {
    await deliver({ id, bytes: 10 }, ports.port2, options!.signal!);
    return new Promise((resolve, reject) => {
      finish = resolve;
      const abort = () => reject(platformError("cancelled"));
      options!.signal!.addEventListener("abort", abort, { once: true });
      if (options!.signal!.aborted) abort();
    });
  });
  const register = vi.fn(async () => url);
  const controller = createPersonalExportSetup({
    context,
    lifetime: lifetime.signal,
    crypto: { execute },
    archive: { run },
    delivery: { register },
  });
  return {
    controller,
    lifetime,
    execute,
    run,
    register,
    finish: (
      delivery: "delivered" | "cancelled" = "delivered",
      cleanup: "complete" | "pending" | "foreign" = "complete",
    ) => finish({ delivery, cleanup, captureRelease: "confirmed" }),
    close: () => {
      controller.dispose();
      ports.port1.close();
      ports.port2.close();
    },
  };
}
it("prepares a verified key, honors explicit device inclusion and publishes no secrets", async () => {
  const s = setup(),
    states: unknown[] = [];
  s.controller.subscribe(() => states.push(s.controller.getSnapshot()));
  const pending = s.controller.start(enrollment, defaultPreferences);
  await vi.waitFor(() =>
    expect(s.controller.getSnapshot().phase).toBe("ready"),
  );
  expect(s.run.mock.calls[0]?.[1]).toEqual({
    material,
    devicePreferences: defaultPreferences,
  });
  expect(JSON.stringify(states)).not.toContain(passphrase);
  expect(JSON.stringify(states)).not.toContain(material.encryptedIdentity);
  expect(s.controller.beginDownload()).toBe(true);
  expect(s.controller.getSnapshot()).toMatchObject({
    phase: "delivering",
    url: null,
  });
  expect(s.controller.beginDownload()).toBe(false);
  s.finish();
  await pending;
  expect(s.controller.getSnapshot()).toMatchObject({
    phase: "complete",
    receipt: { delivery: "delivered", cleanup: "complete" },
  });
  await expect(s.controller.retry()).rejects.toMatchObject({
    code: "invalid_input",
  });
  s.close();
});
it("retries an expired offer with a fresh archive and the same encrypted material", async () => {
  const s = setup();
  const pending = s.controller.start(enrollment, null);
  await vi.waitFor(() =>
    expect(s.controller.getSnapshot().phase).toBe("ready"),
  );
  s.finish("cancelled", "pending");
  await pending;
  expect(s.controller.getSnapshot()).toMatchObject({
    phase: "retry",
    url: null,
    receipt: { cleanup: "pending" },
  });
  const retry = s.controller.retry();
  await vi.waitFor(() =>
    expect(s.controller.getSnapshot().phase).toBe("ready"),
  );
  expect(s.run).toHaveBeenCalledTimes(2);
  expect(s.execute).toHaveBeenCalledOnce();
  expect(s.run.mock.calls[1]?.[1]).toEqual({
    material,
    devicePreferences: null,
  });
  s.finish("delivered", "foreign");
  await retry;
  expect(s.controller.getSnapshot().receipt?.cleanup).toBe("foreign");
  s.close();
});
it("refuses malformed input, preparation failures and unrelated crypto replies before capture", async () => {
  const s = setup();
  await expect(
    s.controller.start({ ...enrollment, confirmation: "wrong" }, null),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    s.controller.start(enrollment, { secret: true }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  expect(s.execute).not.toHaveBeenCalled();
  s.execute.mockImplementationOnce(async (_context, value) => ({
    requestId: recoveryCryptoRequestSchema.parse(value).requestId,
    state: "failed",
    code: "recovery_memory",
  }));
  await expect(s.controller.start(enrollment, null)).rejects.toMatchObject({
    code: "recovery_memory",
  });
  s.execute.mockImplementationOnce(async () => ({
    requestId: id,
    state: "prepared",
    material,
  }));
  await expect(s.controller.start(enrollment, null)).rejects.toMatchObject({
    code: "recovery_invalid",
  });
  expect(s.run).not.toHaveBeenCalled();
  s.close();
});
it("clears ready URLs and prepared keys on cancellation, sign-out and disposal", async () => {
  for (const mode of ["cancel", "signout", "dispose"] as const) {
    const s = setup();
    const pending = s.controller.start(enrollment, null);
    const failed = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() =>
      expect(s.controller.getSnapshot().phase).toBe("ready"),
    );
    await expect(s.controller.start(enrollment, null)).rejects.toMatchObject({
      code: "retry_later",
    });
    if (mode === "cancel") s.controller.cancel();
    else if (mode === "signout") s.lifetime.abort();
    else s.controller.dispose();
    expect(s.controller.getSnapshot().url).toBeNull();
    expect(s.controller.beginDownload()).toBe(false);
    await failed;
    expect(s.controller.getSnapshot().phase).toBe(
      mode === "cancel" ? "input" : "closed",
    );
    await expect(s.controller.retry()).rejects.toMatchObject({
      code: "invalid_input",
    });
    s.close();
  }
});
it("rejects stale preparation after sign-out and retries registration failures without re-derivation", async () => {
  const s = setup();
  s.register.mockRejectedValueOnce(platformError("retry_later"));
  await expect(s.controller.start(enrollment, null)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(s.controller.getSnapshot()).toMatchObject({
    phase: "retry",
    url: null,
  });
  const pending = s.controller.retry();
  await vi.waitFor(() =>
    expect(s.controller.getSnapshot().phase).toBe("ready"),
  );
  s.finish();
  await pending;
  expect(s.execute).toHaveBeenCalledOnce();
  s.close();
  const stale = setup();
  let resolve!: (value: RecoveryCryptoReply) => void;
  stale.execute.mockImplementationOnce(
    () =>
      new Promise((yes) => {
        resolve = yes;
      }),
  );
  const waiting = stale.controller.start(enrollment, null);
  const failed = expect(waiting).rejects.toMatchObject({ code: "cancelled" });
  stale.lifetime.abort();
  resolve({
    requestId: recoveryCryptoRequestSchema.parse(
      stale.execute.mock.calls[0]![1],
    ).requestId,
    state: "prepared",
    material,
  });
  await failed;
  expect(stale.run).not.toHaveBeenCalled();
  expect(stale.controller.getSnapshot().phase).toBe("closed");
  stale.close();
});
