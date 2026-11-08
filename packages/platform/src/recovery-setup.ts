import type { SessionContext } from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import {
  recoveryEnrollmentInputSchema,
  recoveryVerificationInputSchema,
  recoveryRewrapInputSchema,
} from "@essential-budget/core/recovery-keys";
import type { RecoveryKeyRotation } from "@essential-budget/core/recovery-rotation";
import type {
  RecoveryKeyEnrollment,
  RecoveryKeyRecord,
} from "@essential-budget/core/recovery-enrollment";
import type {
  RecoveryKeysCapability,
  CapabilityOptions,
} from "./capability-contracts.js";
import type { createBrowserRecoveryCrypto } from "./browser-recovery-crypto.js";

type Phase =
  | "loading"
  | "missing"
  | "configured"
  | "preparing"
  | "saving"
  | "verifying"
  | "retry"
  | "error"
  | "closed";
export type RecoverySetupState = Readonly<{
  phase: Phase;
  key: Readonly<Omit<RecoveryKeyRecord, "encryptedIdentity">> | null;
  verified: boolean;
  error: PlatformError | null;
}>;

/** Ephemeral setup coordination. Only public metadata enters observable state. */
export function createRecoverySetup(input: {
  context: SessionContext;
  budgetId: string;
  lifetime: AbortSignal;
  keys: RecoveryKeysCapability;
  crypto: Pick<ReturnType<typeof createBrowserRecoveryCrypto>, "execute">;
}) {
  const listeners = new Set<() => void>();
  let state: RecoverySetupState = Object.freeze({
    phase: "loading",
    key: null,
    verified: false,
    error: null,
  });
  let material: RecoveryKeyRecord | undefined;
  let attempt: RecoveryKeyEnrollment | RecoveryKeyRotation | undefined;
  let active: AbortController | undefined;
  let closed = false;

  function publish(
    phase: Phase,
    error: PlatformError | null = null,
    verified = state.verified,
  ) {
    if (closed) return;
    const key = material
      ? {
          format: material.format,
          budgetId: material.budgetId,
          keyId: material.keyId,
          recipient: material.recipient,
          identitySha256: material.identitySha256,
          version: material.version,
          createdAt: material.createdAt,
        }
      : null;
    state = Object.freeze({
      phase,
      key: key ? Object.freeze(key) : null,
      verified,
      error,
    });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observers cannot change an operation outcome. */
      }
    }
  }
  async function run(
    phase: Phase,
    work: (signal: AbortSignal) => Promise<void>,
    options: CapabilityOptions,
  ) {
    if (closed || input.lifetime.aborted || options.signal?.aborted)
      throw platformError("cancelled");
    if (active) throw platformError("retry_later");
    const controller = new AbortController();
    active = controller;
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    publish(phase);
    try {
      await work(controller.signal);
      if (closed || controller.signal.aborted) throw platformError("cancelled");
    } catch (failure) {
      const parsed = platformErrorSchema.safeParse(failure);
      const error = parsed.success
        ? parsed.data
        : platformError(
            state.phase === "saving"
              ? "transport_outcome_unknown"
              : phase === "loading"
                ? "retry_later"
                : "recovery_failed",
          );
      if (
        error.code === "version_conflict" ||
        error.code === "denied" ||
        error.code === "membership_required" ||
        error.code === "unauthenticated" ||
        error.code === "duplicate_request_mismatch" ||
        phase === "loading"
      ) {
        attempt = undefined;
        material = undefined;
        publish("error", error, false);
      } else
        publish(
          attempt ? "retry" : material ? "configured" : "missing",
          error,
          false,
        );
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      controller.abort();
      if (active === controller) active = undefined;
    }
  }
  async function save(signal: AbortSignal) {
    if (!attempt) throw platformError("invalid_input");
    const command = attempt;
    publish("saving");
    const receipt =
      command.command === "recovery.enroll"
        ? await input.keys.enroll(input.context, command, { signal })
        : await input.keys.rotate(input.context, command, { signal });
    if (closed || signal.aborted)
      throw platformError("transport_outcome_unknown", command.requestId);
    material = {
      ...receipt.key,
      encryptedIdentity: command.material.encryptedIdentity,
    };
    attempt = undefined;
    publish("configured", null, true);
  }
  function dispose() {
    if (closed) return;
    closed = true;
    active?.abort();
    active = undefined;
    material = undefined;
    attempt = undefined;
    input.lifetime.removeEventListener("abort", dispose);
    state = Object.freeze({
      phase: "closed",
      key: null,
      verified: false,
      error: null,
    });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observers cannot change an operation outcome. */
      }
    }
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async refresh(options: CapabilityOptions = {}) {
      if (attempt)
        throw platformError("transport_outcome_unknown", attempt.requestId);
      await run(
        "loading",
        async (signal) => {
          const result = await input.keys.read(
            input.context,
            { budgetId: input.budgetId },
            { signal },
          );
          if (closed || signal.aborted) throw platformError("cancelled");
          material = result.state === "ready" ? result.key : undefined;
          publish(material ? "configured" : "missing", null, false);
        },
        options,
      );
    },
    async enroll(value: unknown, options: CapabilityOptions = {}) {
      const parsed = recoveryEnrollmentInputSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      if (state.phase !== "missing" || material || attempt)
        throw platformError("invalid_input");
      await run(
        "preparing",
        async (signal) => {
          const result = await input.crypto.execute(
            input.context,
            {
              requestId: crypto.randomUUID(),
              operation: "prepare",
              input: parsed.data,
            },
            { signal },
          );
          if (closed || signal.aborted) throw platformError("cancelled");
          if (result.state === "failed") throw platformError(result.code);
          if (result.state !== "prepared")
            throw platformError("recovery_failed");
          attempt = {
            command: "recovery.enroll",
            requestId: crypto.randomUUID(),
            budgetId: input.budgetId,
            expectedVersion: 0,
            material: result.material,
          };
          await save(signal);
        },
        options,
      );
    },
    async rotate(
      passphrase: unknown,
      replacement: unknown,
      options: CapabilityOptions = {},
    ) {
      if (!material || attempt || state.phase !== "configured")
        throw platformError("invalid_input");
      const current = material;
      const parsed = recoveryRewrapInputSchema.safeParse({
        material: {
          format: current.format,
          keyId: current.keyId,
          recipient: current.recipient,
          encryptedIdentity: current.encryptedIdentity,
          identitySha256: current.identitySha256,
        },
        passphrase,
        replacement,
      });
      if (!parsed.success || current.version >= Number.MAX_SAFE_INTEGER)
        throw platformError("invalid_input");
      await run(
        "preparing",
        async (signal) => {
          const result = await input.crypto.execute(
            input.context,
            {
              requestId: crypto.randomUUID(),
              operation: "rewrap",
              input: parsed.data,
            },
            { signal },
          );
          if (closed || signal.aborted) throw platformError("cancelled");
          if (result.state === "failed") throw platformError(result.code);
          if (result.state !== "rewrapped")
            throw platformError("recovery_failed");
          attempt = {
            command: "recovery.rotate",
            requestId: crypto.randomUUID(),
            budgetId: input.budgetId,
            expectedVersion: current.version,
            material: result.material,
          };
          await save(signal);
        },
        options,
      );
    },
    async retry(options: CapabilityOptions = {}) {
      if (!attempt) throw platformError("invalid_input");
      await run("saving", save, options);
    },
    async verify(passphrase: unknown, options: CapabilityOptions = {}) {
      if (!material || attempt) throw platformError("invalid_input");
      const parsed = recoveryVerificationInputSchema.safeParse({
        material: {
          format: material.format,
          keyId: material.keyId,
          recipient: material.recipient,
          encryptedIdentity: material.encryptedIdentity,
          identitySha256: material.identitySha256,
        },
        passphrase,
      });
      if (!parsed.success) throw platformError("invalid_input");
      await run(
        "verifying",
        async (signal) => {
          const result = await input.crypto.execute(
            input.context,
            {
              requestId: crypto.randomUUID(),
              operation: "verify",
              input: parsed.data,
            },
            { signal },
          );
          if (closed || signal.aborted) throw platformError("cancelled");
          if (result.state === "failed") throw platformError(result.code);
          if (result.state !== "verified")
            throw platformError("recovery_failed");
          publish("configured", null, true);
        },
        options,
      );
    },
    cancel() {
      active?.abort();
    },
    dispose,
  };
}
export type RecoverySetup = ReturnType<typeof createRecoverySetup>;
