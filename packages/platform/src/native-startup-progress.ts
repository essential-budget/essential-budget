import {
  connectionContextSchema,
  sameConnection,
  localStartupProgressSchema,
  platformError,
  platformErrorSchema,
  type ConnectionContext,
} from "@essential-budget/core";
import type { AdapterScope } from "./adapter-scope.js";
import type { LocalStartupProgressCapability } from "./capability-contracts.js";
import { interruptible } from "./async-request.js";
import { dataTimeout } from "./data-policy.js";
import {
  encodeNativeDataRequest,
  decodeNativeDataReply,
} from "./native-data-policy.js";

/** Separate from data admission so startup cannot starve its own progress. */
export function createNativeStartupProgress(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  callId(): string;
  invoke(
    command: "local_startup_progress",
    arguments_: { payload: string },
  ): Promise<unknown>;
  timeoutMs?: number;
}): LocalStartupProgressCapability {
  const parsed = connectionContextSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  if (parsed.data.mode !== "local")
    throw platformError("capability_unavailable");
  const bound = Object.freeze(parsed.data);
  input.scope.captureConnection(bound);
  const timeoutMs = dataTimeout(input.timeoutMs);
  let pending = false;
  return {
    async read(context, options = {}) {
      const controller = new AbortController();
      const abort = () => controller.abort();
      const signals: AbortSignal[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      try {
        const expected = connectionContextSchema.safeParse(context);
        if (!expected.success) throw platformError("invalid_input");
        if (!sameConnection(bound, expected.data))
          throw platformError("cancelled");
        signals.push(input.scope.captureConnection(bound).signal);
        if (options.signal) signals.push(options.signal);
        for (const signal of signals) {
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) controller.abort();
        }
        if (controller.signal.aborted) throw platformError("cancelled");
        if (pending) throw platformError("retry_later");
        const callId = input.callId();
        const payload = encodeNativeDataRequest({
          protocolVersion: 1,
          callId,
          operation: "bootstrap",
          context: bound,
          request: null,
        });
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
        pending = true;
        // Hold this reader's admission until native settlement, including after cancellation.
        const invocation = Promise.resolve().then(() => {
          if (controller.signal.aborted) throw platformError("cancelled");
          return input.invoke("local_startup_progress", { payload });
        });
        const result = await interruptible(
          invocation.finally(() => {
            pending = false;
          }),
          controller.signal,
        );
        if (controller.signal.aborted) throw platformError("cancelled");
        input.scope.captureConnection(bound);
        const reply = decodeNativeDataReply(result, callId);
        if (reply.status === "error") throw reply.error;
        return localStartupProgressSchema.parse(reply.value);
      } catch (error) {
        if (controller.signal.aborted)
          throw platformError(timedOut ? "retry_later" : "cancelled");
        const failure = platformErrorSchema.safeParse(error);
        throw platformError(
          failure.success ? failure.data.code : "retry_later",
        );
      } finally {
        clearTimeout(timer);
        signals.forEach((signal) => signal.removeEventListener("abort", abort));
        controller.abort();
      }
    },
  };
}
