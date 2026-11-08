import type { SessionContext } from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { portableDataPartSchema } from "@essential-budget/core/portable-manifest";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import {
  restoreAppendRequests,
  restoreProjectionPosition,
  requireRestoreStageResult,
  type RestoreStageRequest,
} from "@essential-budget/core/restore-staging";
import type { RestoreStagingCapability } from "./capability-contracts.js";
import type { HeldRestoreStage } from "./restore-stage-session.js";
import { interruptible } from "./async-request.js";

/** Stream provisional data under an active renewable owner. Only committed replies
 * advance progress; closing a consumer does not publish or discard a selected group. */
export function createRestoreStageWriter(input: {
  context: SessionContext;
  held: HeldRestoreStage;
  staging: RestoreStagingCapability;
}) {
  const { held } = input;
  let busy = false;
  function enter() {
    held.assertActive();
    if (busy) throw platformError("retry_later");
    busy = true;
  }
  async function effect<T>(
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    held.assertActive();
    const owner = new AbortController(),
      stop = () => owner.abort();
    held.signal.addEventListener("abort", stop, { once: true });
    if (held.signal.aborted) stop();
    const deadline = performance.now() + 10000;
    const timer = setTimeout(stop, 10000);
    try {
      const result = await interruptible(
        Promise.resolve().then(() => {
          held.assertActive();
          if (owner.signal.aborted) throw platformError("cancelled");
          return work(owner.signal);
        }),
        owner.signal,
      );
      held.assertActive();
      if (owner.signal.aborted || performance.now() >= deadline)
        throw platformError("transport_outcome_unknown");
      return result;
    } catch (error) {
      held.assertActive();
      if (owner.signal.aborted)
        throw platformError("transport_outcome_unknown");
      const known = platformErrorSchema.safeParse(error);
      throw known.success
        ? known.data
        : platformError("transport_outcome_unknown");
    } finally {
      clearTimeout(timer);
      held.signal.removeEventListener("abort", stop);
      owner.abort();
    }
  }
  function call(request: RestoreStageRequest) {
    return effect(async (signal) =>
      requireRestoreStageResult(
        request,
        await input.staging.stage(input.context, request, { signal }),
      ),
    );
  }
  return {
    async *append(part: unknown, plaintext: Uint8Array) {
      const parsed = portableDataPartSchema.safeParse(part);
      if (
        !parsed.success ||
        !(plaintext instanceof Uint8Array) ||
        plaintext.byteLength !== parsed.data.plaintextBytes
      )
        throw platformError("invalid_input");
      enter();
      let bytes: Uint8Array | undefined;
      const erase = () => bytes?.fill(0);
      held.signal.addEventListener("abort", erase, { once: true });
      try {
        bytes = plaintext.slice();
        const owned = bytes;
        if (
          (await effect(() => portableBytesSha256(owned))) !==
          parsed.data.plaintextSha256
        )
          throw platformError("recovery_invalid");
        for (const request of restoreAppendRequests(
          held.stageId,
          parsed.data,
          bytes,
        )) {
          await call(request);
          yield;
        }
      } finally {
        held.signal.removeEventListener("abort", erase);
        erase();
        busy = false;
      }
    },
    async finish() {
      enter();
      try {
        await call({ operation: "finish", stageId: held.stageId });
      } finally {
        busy = false;
      }
    },
    async *project(selectedStageIds: readonly string[]) {
      enter();
      try {
        const selection = {
          operation: "select" as const,
          stageId: held.stageId,
          selectedStageIds: [...selectedStageIds],
        };
        await call(selection);
        yield;
        const position = restoreProjectionPosition(
          selection,
          await call({ operation: "status", stageId: held.stageId }),
        );
        yield;
        let offset = position.offset;
        for (;;) {
          const projected = await call({
            operation: "project",
            stageId: held.stageId,
            offset,
          });
          if (
            projected.operation !== "project" ||
            projected.rows !== position.rows
          )
            throw platformError("transport_outcome_unknown");
          yield;
          if (projected.state === "projected") break;
          offset = projected.nextOffset;
        }
      } finally {
        busy = false;
      }
    },
    async review() {
      enter();
      try {
        const reviewed = await call({
          operation: "review",
          stageId: held.stageId,
        });
        if (reviewed.operation !== "review")
          throw platformError("transport_outcome_unknown");
        return reviewed;
      } finally {
        busy = false;
      }
    },
  };
}
