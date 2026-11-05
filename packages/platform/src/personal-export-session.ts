import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  personalExportRequestSchema,
  personalExportContextSchema,
  requirePersonalExportResult,
  requirePersonalExportRenewal,
  type PersonalExportContext,
  type PersonalExportRequest,
} from "@essential-budget/core/personal-export";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  CapabilityOptions,
  PersonalExportsCapability,
} from "./capability-contracts.js";
import { createRenewingDataSession } from "./renewing-data-session.js";

export interface HeldPersonalExport {
  readonly capture: Readonly<Omit<PersonalExportContext, "contents">> & {
    readonly contents: Readonly<PersonalExportContext["contents"]>;
  };
  readonly signal: AbortSignal;
  assertActive(): void;
}

/** Own a personal capture through bounded encryption. Exact begin replay is renewed
 * before use; unfinished disposal is left to existing scheduled maintenance. */
export function createPersonalExportSession(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  exports: PersonalExportsCapability;
}) {
  async function call(
    context: SessionContext,
    request: PersonalExportRequest,
    signal: AbortSignal,
  ) {
    return requirePersonalExportResult(
      request,
      await input.exports.execute(context, request, { signal }),
      context.userId,
    );
  }
  const session = createRenewingDataSession({
    ...input,
    renewalMs: 900000,
    validForMs: 3599000,
    parseRequest(value: unknown) {
      const parsed = personalExportRequestSchema.safeParse(value);
      if (!parsed.success || parsed.data.operation !== "begin")
        throw platformError("invalid_input");
      return parsed.data;
    },
    async begin(context, request, signal) {
      const begun = await call(context, request, signal);
      if (begun.operation !== "begin")
        throw platformError("transport_outcome_unknown", request.requestId);
      return begun;
    },
    async renew(
      context,
      admitted: { exportId: string },
      previous: PersonalExportContext | undefined,
      signal,
    ) {
      const reply = await call(
        context,
        { operation: "renew", exportId: admitted.exportId },
        signal,
      );
      if (reply.operation !== "renew")
        throw platformError("transport_outcome_unknown");
      const capture = personalExportContextSchema.strip().parse(reply);
      return previous
        ? requirePersonalExportRenewal(previous, capture)
        : capture;
    },
    async release(context, admitted, _previous, signal) {
      const reply = await call(
        context,
        { operation: "discard", exportId: admitted.exportId },
        signal,
      );
      return reply.operation === "discard" && reply.state === "absent"
        ? "confirmed"
        : "unconfirmed";
    },
    capture(value) {
      return Object.freeze({
        ...value,
        contents: Object.freeze({ ...value.contents }),
      });
    },
  });
  return {
    run<T>(
      context: SessionContext,
      value: unknown,
      work: (held: HeldPersonalExport) => Promise<T>,
      options: CapabilityOptions = {},
    ) {
      return session.run(
        context,
        value,
        (held) =>
          work({
            capture: held.value,
            signal: held.signal,
            assertActive: held.assertActive,
          }),
        options,
      );
    },
  };
}
