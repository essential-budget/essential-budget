import {
  hostedConnectionSchema,
  type HostedConnection,
} from "@essential-budget/core/hosted-connection";
import {
  DomainError,
  domainErrorCodeSchema,
  uuidSchema,
} from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  instanceMemberResetIntentSchema,
  instanceMemberResetOutcomeSchema,
  matchesInstanceMemberResetOutcome,
  parseInstanceMemberResetRedeem,
  parseInstanceMemberResetRecovery,
  type InstanceMemberResetOutcome,
} from "@essential-budget/core/instance-member-reset";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";

type ReadOptions = { signal: AbortSignal; instanceId?: string };
export interface InstanceMemberResetTransport {
  redeem(
    request: unknown,
    options: ReadOptions & { dispatched(): void },
  ): Promise<Readonly<InstanceMemberResetOutcome>>;
  recover(
    request: unknown,
    options: ReadOptions,
  ): Promise<Readonly<InstanceMemberResetOutcome>>;
}

/** A selected project owns transient redemption and separate original-only recovery. */
export function createHostedInstanceMemberReset(input: {
  connection: HostedConnection;
  lifetime: AbortSignal;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
}): InstanceMemberResetTransport {
  const parsed = hostedConnectionSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  const connection = Object.freeze(parsed.data),
    lifetime = input.lifetime,
    fetch = input.fetch.bind(input),
    url =
      hostedFileOrigin(connection.projectReference) +
      "/functions/v1/instance-member-reset";
  async function run(
    value: unknown,
    kind: "redeem" | "recover",
    options: ReadOptions & { dispatched?: () => void },
  ) {
    const cleanup = new AbortController(),
      deadline = AbortSignal.timeout(kind === "redeem" ? 30_000 : 10_000),
      signal = AbortSignal.any([
        lifetime,
        options.signal,
        deadline,
        cleanup.signal,
      ]),
      observeDispatch = options.dispatched?.bind(options);
    let response: Response | undefined,
      requestId: string | undefined,
      dispatched = false;
    try {
      if (signal.aborted) throw platformError("cancelled");
      const request =
        kind === "redeem"
          ? parseInstanceMemberResetRedeem(value)
          : parseInstanceMemberResetRecovery(value);
      requestId = request.requestId;
      const instance = uuidSchema.optional().safeParse(options.instanceId);
      if (!instance.success) throw platformError("invalid_input");
      const original = instanceMemberResetIntentSchema.parse({
        resetId: request.resetId,
        requestId,
        tokenDigest: instanceInvitationTokenDigest(request.token),
      });
      if (kind === "redeem") observeDispatch?.();
      if (signal.aborted) throw platformError("cancelled");
      dispatched = true;
      response = await interruptible<Response>(
        fetch(url, {
          method: "POST",
          headers: {
            apikey: connection.publishableKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(request),
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal,
        }).then((received) => {
          if (signal.aborted) void received.body?.cancel().catch(() => {});
          return received;
        }),
        signal,
      );
      if (
        response.redirected ||
        response.url !== url ||
        response.headers.get("cache-control")?.toLowerCase() !== "no-store" ||
        response.headers
          .get("content-type")
          ?.split(";")[0]
          ?.trim()
          .toLowerCase() !== "application/json"
      )
        throw new Error("Unconfirmed reset response");
      const bytes = await boundedBody(response, 16384, signal);
      let body: unknown;
      try {
        body = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
      } finally {
        bytes.fill(0);
      }
      if (signal.aborted) throw new Error("Interrupted reset response");
      if (response.status !== 200) {
        const failure = platformErrorSchema.safeParse(body);
        if (
          response.status >= 400 &&
          response.status <= 599 &&
          failure.success &&
          (failure.data.requestId === undefined ||
            failure.data.requestId === requestId)
        )
          throw platformError(failure.data.code, requestId);
        throw new Error("Unconfirmed reset outcome");
      }
      const outcome = instanceMemberResetOutcomeSchema.safeParse(body);
      if (
        !outcome.success ||
        (kind === "redeem" && outcome.data.state === "absent") ||
        !matchesInstanceMemberResetOutcome(
          original,
          outcome.data,
          instance.data ?? outcome.data.instanceId,
        )
      )
        throw new Error("Uncorrelated reset outcome");
      return outcome.data;
    } catch (error) {
      if (signal.aborted)
        throw platformError(
          kind === "redeem" && dispatched
            ? "transport_outcome_unknown"
            : deadline.aborted && signal.reason === deadline.reason
              ? "retry_later"
              : "cancelled",
          requestId,
        );
      const failure = platformErrorSchema.safeParse(error);
      if (failure.success) throw platformError(failure.data.code, requestId);
      if (!dispatched && error instanceof DomainError) {
        const code = domainErrorCodeSchema.safeParse(error.code);
        if (code.success) throw platformError(code.data, requestId);
      }
      throw platformError(
        kind === "redeem" && dispatched
          ? "transport_outcome_unknown"
          : "retry_later",
        requestId,
      );
    } finally {
      cleanup.abort();
      if (response?.body && !response.body.locked)
        void response.body.cancel().catch(() => {});
    }
  }
  const transport: InstanceMemberResetTransport = {
    redeem: (request, options) => run(request, "redeem", options),
    recover: (request, options) => run(request, "recover", options),
  };
  return Object.freeze(transport);
}
