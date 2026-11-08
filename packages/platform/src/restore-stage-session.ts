import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  restoreStageRequestSchema,
  requireRestoreStageResult,
  requireRestoreStageLease,
  type RestoreStageRequest,
  type RestoreStageLease,
} from "@essential-budget/core/restore-staging";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  CapabilityOptions,
  RestoreStagingCapability,
} from "./capability-contracts.js";
import { createRenewingDataSession } from "./renewing-data-session.js";

export interface HeldRestoreStage {
  readonly stageId: string;
  readonly signal: AbortSignal;
  assertActive(): void;
}

/** One selected archive's renewable staging ownership. A grouped selection renews
 * together in SQL; other unselected archives keep their own owners until selection.
 * Active durable jobs refuse disposal and remain owned by existing maintenance. */
export function createRestoreStageSession(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  staging: RestoreStagingCapability;
}) {
  async function call(
    context: SessionContext,
    request: RestoreStageRequest,
    signal: AbortSignal,
  ) {
    return requireRestoreStageResult(
      request,
      await input.staging.stage(context, request, { signal }),
    );
  }
  const session = createRenewingDataSession({
    ...input,
    renewalMs: 900000,
    validForMs: 3599000,
    parseRequest(value: unknown) {
      const parsed = restoreStageRequestSchema.safeParse(value);
      if (!parsed.success || parsed.data.operation !== "begin")
        throw platformError("invalid_input");
      return parsed.data;
    },
    async begin(context, request, signal) {
      const admitted = await call(context, request, signal);
      if (admitted.operation !== "begin")
        throw platformError("transport_outcome_unknown", request.requestId);
      return { stageId: admitted.stageId, manifest: request.manifest };
    },
    async renew(
      context,
      admitted,
      previous: RestoreStageLease | undefined,
      signal,
    ) {
      return requireRestoreStageLease(
        admitted.manifest,
        admitted.stageId,
        await call(
          context,
          { operation: "renew", stageId: admitted.stageId },
          signal,
        ),
        previous,
      );
    },
    async release(context, admitted, _previous, signal) {
      const result = await call(
        context,
        { operation: "discard", stageId: admitted.stageId },
        signal,
      );
      return result.operation === "discard" && result.state === "absent"
        ? "confirmed"
        : "unconfirmed";
    },
    capture(value) {
      return structuredClone(value);
    },
  });
  return {
    run<T>(
      context: SessionContext,
      request: unknown,
      work: (held: HeldRestoreStage) => Promise<T>,
      options: CapabilityOptions = {},
    ) {
      return session.run(
        context,
        request,
        (held) =>
          work(
            Object.freeze({
              stageId: held.value.stageId,
              signal: held.signal,
              assertActive: held.assertActive,
            }),
          ),
        options,
      );
    },
  };
}
