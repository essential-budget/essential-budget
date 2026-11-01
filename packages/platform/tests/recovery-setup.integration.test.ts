import { describe, expect, it, vi } from "vitest";
import { sessionContextSchema } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  recoveryCryptoRequestSchema,
  type RecoveryCryptoReply,
} from "@essential-budget/core/recovery-keys";
import {
  recoveryKeyRecordSchema,
  type RecoveryKeyReadResult,
} from "@essential-budget/core/recovery-enrollment";
import { createRecoverySetup } from "../src/recovery-setup.js";
import type { RecoveryKeysCapability } from "../src/capability-contracts.js";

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
const key = recoveryKeyRecordSchema.parse({
  ...material,
  budgetId: id,
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
});
const passphrase = "synthetic maple river silver lantern";
const enrollment = {
  passphrase,
  confirmation: passphrase,
  independentRecoveryConfirmed: true,
};
function setup(
  initial: RecoveryKeyReadResult = { state: "missing", budgetId: id },
) {
  const lifetime = new AbortController();
  const read = vi.fn<RecoveryKeysCapability["read"]>(async () => initial);
  const enroll = vi.fn<RecoveryKeysCapability["enroll"]>(
    async (_context, request) => ({
      command: "recovery.enroll",
      requestId: request.requestId,
      scopeRevision: 1,
      key: {
        format: material.format,
        keyId: request.material.keyId,
        recipient: request.material.recipient,
        identitySha256: request.material.identitySha256,
        budgetId: id,
        createdAt: key.createdAt,
        version: 1,
      },
    }),
  );
  const execute = vi.fn(
    async (
      _context: typeof context,
      raw: unknown,
    ): Promise<RecoveryCryptoReply> => {
      const request = recoveryCryptoRequestSchema.parse(raw);
      return request.operation === "prepare"
        ? { requestId: request.requestId, state: "prepared", material }
        : {
            requestId: request.requestId,
            state: "verified",
            keyId: request.input.material.keyId,
            recipient: request.input.material.recipient,
          };
    },
  );
  const controller = createRecoverySetup({
    context,
    budgetId: id,
    lifetime: lifetime.signal,
    keys: { read, enroll },
    crypto: { execute },
  });
  return { controller, lifetime, read, enroll, execute };
}
describe("ephemeral owner recovery setup", () => {
  it("enrolls an absent key and exposes public metadata without publishing any secret or ciphertext", async () => {
    const state = setup();
    const observations: unknown[] = [];
    state.controller.subscribe(() =>
      observations.push(state.controller.getSnapshot()),
    );
    await state.controller.refresh();
    await state.controller.enroll(enrollment);
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "configured",
      verified: true,
      key: { keyId: id },
    });
    expect(state.enroll).toHaveBeenCalledOnce();
    const request = state.enroll.mock.calls[0]?.[1];
    expect(request).toMatchObject({
      command: "recovery.enroll",
      budgetId: id,
      expectedVersion: 0,
      material,
    });
    expect(request).not.toHaveProperty("passphrase");
    expect(JSON.stringify(observations)).not.toContain(passphrase);
    expect(JSON.stringify(observations)).not.toContain(
      material.encryptedIdentity,
    );
    state.controller.dispose();
    expect(state.controller.getSnapshot()).toEqual({
      phase: "closed",
      key: null,
      verified: false,
      error: null,
    });
  });
  it("verifies existing keys and refuses a new enrollment without calling preparation", async () => {
    const state = setup({ state: "ready", key });
    await state.controller.refresh();
    await expect(state.controller.enroll(enrollment)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(state.execute).not.toHaveBeenCalled();
    state.execute.mockImplementationOnce(async (_context, raw) => ({
      requestId: recoveryCryptoRequestSchema.parse(raw).requestId,
      state: "failed",
      code: "recovery_invalid",
    }));
    await expect(state.controller.verify("wrong")).rejects.toMatchObject({
      code: "recovery_invalid",
    });
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "configured",
      verified: false,
      error: { code: "recovery_invalid" },
    });
    await state.controller.verify(passphrase);
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "configured",
      verified: true,
      error: null,
    });
    expect(state.enroll).not.toHaveBeenCalled();
    state.controller.dispose();
  });
  it("keeps an exact encrypted-only request after unknown outcome and never regenerates during retry", async () => {
    const state = setup();
    await state.controller.refresh();
    state.enroll.mockRejectedValueOnce(
      platformError("transport_outcome_unknown"),
    );
    await expect(state.controller.enroll(enrollment)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(state.controller.getSnapshot().phase).toBe("retry");
    await expect(state.controller.refresh()).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(state.controller.enroll(enrollment)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await state.controller.retry();
    expect(state.enroll.mock.calls[0]?.[1]).toBe(
      state.enroll.mock.calls[1]?.[1],
    );
    expect(state.execute).toHaveBeenCalledOnce();
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "configured",
      verified: true,
    });
    state.controller.dispose();
  });
  it("distinguishes unavailable reads from absence and discards stale material after a failed refresh", async () => {
    const state = setup({ state: "ready", key });
    await state.controller.refresh();
    state.read.mockRejectedValueOnce(platformError("retry_later"));
    await expect(state.controller.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "error",
      key: null,
      verified: false,
    });
    await expect(state.controller.enroll(enrollment)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(state.controller.verify(passphrase)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await state.controller.refresh();
    expect(state.controller.getSnapshot().phase).toBe("configured");
    state.controller.dispose();
  });
  for (const code of [
    "version_conflict",
    "denied",
    "membership_required",
    "unauthenticated",
    "duplicate_request_mismatch",
  ] as const)
    it(`requires an authorized reread after ${code}`, async () => {
      const state = setup();
      await state.controller.refresh();
      state.enroll.mockRejectedValueOnce(platformError(code));
      await expect(state.controller.enroll(enrollment)).rejects.toMatchObject({
        code,
      });
      expect(state.controller.getSnapshot()).toMatchObject({
        phase: "error",
        key: null,
      });
      await expect(state.controller.retry()).rejects.toMatchObject({
        code: "invalid_input",
      });
      state.read.mockResolvedValue({ state: "ready", key });
      await state.controller.refresh();
      expect(state.controller.getSnapshot().phase).toBe("configured");
      state.controller.dispose();
    });
  it("rejects invalid secrets before effects and does not save failed crypto preparation", async () => {
    const state = setup();
    await state.controller.refresh();
    for (const value of [
      { ...enrollment, confirmation: "different" },
      { ...enrollment, independentRecoveryConfirmed: false },
      { ...enrollment, passphrase: "short", confirmation: "short" },
    ])
      await expect(state.controller.enroll(value)).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(state.execute).not.toHaveBeenCalled();
    state.execute.mockImplementationOnce(async (_context, raw) => ({
      requestId: recoveryCryptoRequestSchema.parse(raw).requestId,
      state: "failed",
      code: "recovery_memory",
    }));
    await expect(state.controller.enroll(enrollment)).rejects.toMatchObject({
      code: "recovery_memory",
    });
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "missing",
      error: { code: "recovery_memory" },
    });
    expect(state.enroll).not.toHaveBeenCalled();
    state.controller.dispose();
  });
  it("releases a cancelled Worker operation and ignores its late result after session disposal", async () => {
    const state = setup();
    await state.controller.refresh();
    let resolve: (value: RecoveryCryptoReply) => void = () => {};
    state.execute.mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const pending = state.controller.enroll(enrollment);
    const failed = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    state.lifetime.abort();
    const request = recoveryCryptoRequestSchema.parse(
      state.execute.mock.calls[0]?.[1],
    );
    resolve({ requestId: request.requestId, state: "prepared", material });
    await failed;
    expect(state.enroll).not.toHaveBeenCalled();
    expect(state.controller.getSnapshot().phase).toBe("closed");
    await expect(state.controller.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("preserves an uncertain enrollment after caller cancellation and permits exact retry", async () => {
    const state = setup();
    await state.controller.refresh();
    state.enroll.mockImplementationOnce(
      async (_context, _request, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(platformError("transport_outcome_unknown")),
            { once: true },
          );
        }),
    );
    const caller = new AbortController();
    const pending = state.controller.enroll(enrollment, {
      signal: caller.signal,
    });
    const failure = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() => expect(state.enroll).toHaveBeenCalledOnce());
    await expect(state.controller.retry()).rejects.toMatchObject({
      code: "retry_later",
    });
    caller.abort();
    await failure;
    expect(state.controller.getSnapshot().phase).toBe("retry");
    await state.controller.retry();
    expect(state.enroll.mock.calls[0]?.[1]).toBe(
      state.enroll.mock.calls[1]?.[1],
    );
    state.controller.dispose();
  });
  it("does not allow observer failures to change a committed outcome", async () => {
    const state = setup();
    const listener = vi.fn(() => {
      throw new Error("synthetic observer");
    });
    const unsubscribe = state.controller.subscribe(listener);
    await state.controller.refresh();
    await state.controller.enroll(enrollment);
    expect(state.controller.getSnapshot()).toMatchObject({
      phase: "configured",
      verified: true,
    });
    unsubscribe();
    const count = listener.mock.calls.length;
    state.controller.dispose();
    expect(listener).toHaveBeenCalledTimes(count);
  });
});
