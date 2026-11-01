import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  matchesRecoveryReply,
  recoveryCryptoReplySchema,
  recoveryCryptoRequestSchema,
  type RecoveryCryptoReply,
  type RecoveryCryptoRequest,
} from "@essential-budget/core/recovery-keys";
import type { AdapterScope } from "./adapter-scope.js";
import type { CapabilityOptions } from "./capability-contracts.js";
export type { RecoveryKeyMaterial } from "@essential-budget/core/recovery-keys";

export interface RecoveryWorkerPort {
  post(request: RecoveryCryptoRequest): void;
  listen(observer: {
    message(value: unknown): void;
    error(): void;
  }): () => void;
  terminate(): void;
}

/** Own one expensive derivation at a time, within the selected user's lifetime. */
export function createBrowserRecoveryCrypto(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  createWorker(): RecoveryWorkerPort;
}) {
  const bound = Object.freeze({ ...input.connection });
  input.scope.captureConnection(bound);
  let busy = false;

  return {
    async execute(
      context: SessionContext,
      value: unknown,
      options: CapabilityOptions = {},
    ): Promise<RecoveryCryptoReply> {
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      const parsed = recoveryCryptoRequestSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      if (lifetime.aborted || options.signal?.aborted)
        throw platformError("cancelled");
      if (busy) throw platformError("retry_later");
      busy = true;
      const request = parsed.data;
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      let worker: RecoveryWorkerPort | undefined;
      let stop: (() => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let abort = () => {};
      try {
        const reply = await new Promise<RecoveryCryptoReply>(
          (resolve, reject) => {
            let settled = false;
            const finish = (result: RecoveryCryptoReply) => {
              if (settled) return;
              settled = true;
              resolve(result);
            };
            const failed = () =>
              finish({
                requestId: request.requestId,
                state: "failed",
                code: "recovery_failed",
              });
            abort = () => {
              if (settled) return;
              settled = true;
              reject(platformError("cancelled"));
            };
            for (const signal of signals)
              signal.addEventListener("abort", abort, { once: true });
            try {
              worker = input.createWorker();
              stop = worker.listen({
                message(value) {
                  const result = recoveryCryptoReplySchema.safeParse(value);
                  if (
                    !result.success ||
                    !matchesRecoveryReply(request, result.data)
                  )
                    return failed();
                  finish(result.data);
                },
                error: failed,
              });
              // A lost Worker cannot hold the UI or its expensive-operation slot.
              timer = setTimeout(failed, 120000);
              if (signals.some((signal) => signal.aborted)) return abort();
              worker.post(request);
            } catch (error) {
              finish({
                requestId: request.requestId,
                state: "failed",
                code:
                  error instanceof RangeError
                    ? "recovery_memory"
                    : "recovery_failed",
              });
            }
          },
        );
        // Invalidation can occur after message delivery but before this resumes.
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (options.signal?.aborted) throw platformError("cancelled");
        return reply;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        for (const signal of signals)
          signal.removeEventListener("abort", abort);
        try {
          stop?.();
        } finally {
          try {
            worker?.terminate();
          } finally {
            busy = false;
          }
        }
      }
    },
  };
}
