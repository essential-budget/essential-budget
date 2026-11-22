import {
  hostedConnectionSchema,
  type HostedConnection,
} from "@essential-budget/core/hosted-connection";
import {
  DomainError,
  domainErrorCodeSchema,
} from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  instanceOwnerRecoveryIntent,
  matchesInstanceOwnerRecoveryLookup,
  matchesInstanceOwnerRecoveryReceipt,
  parseInstanceOwnerRecoveryLookupResult,
  parseInstanceOwnerRecoveryReceipt,
  parseInstanceOwnerRecoveryRequest,
  type InstanceOwnerRecoveryLookupResult,
  type InstanceOwnerRecoveryReceipt,
} from "@essential-budget/core/instance-owner-recovery";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";

type ReadOptions = { signal: AbortSignal };
type IssueOptions = ReadOptions & { dispatched(): void };
export interface InstanceOwnerRecoveryTransport {
  lookup(
    request: unknown,
    options: ReadOptions,
  ): Promise<InstanceOwnerRecoveryLookupResult>;
  issue(
    request: unknown,
    options: IssueOptions,
  ): Promise<InstanceOwnerRecoveryReceipt>;
  read(
    request: unknown,
    options: ReadOptions,
  ): Promise<InstanceOwnerRecoveryReceipt | null>;
}

/** One selected project owns transient Management requests; no application session grants authority. */
export function createHostedInstanceOwnerRecovery(input: {
  connection: HostedConnection;
  lifetime: AbortSignal;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
}): InstanceOwnerRecoveryTransport {
  const parsed = hostedConnectionSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  const connection = Object.freeze(parsed.data),
    lifetime = input.lifetime,
    fetch = input.fetch.bind(input),
    url =
      hostedFileOrigin(connection.projectReference) +
      "/functions/v1/instance-owner-recovery";

  function run(
    value: unknown,
    kind: "lookup",
    options: ReadOptions,
  ): Promise<InstanceOwnerRecoveryLookupResult>;
  function run(
    value: unknown,
    kind: "issue",
    options: IssueOptions,
  ): Promise<InstanceOwnerRecoveryReceipt>;
  function run(
    value: unknown,
    kind: "read",
    options: ReadOptions,
  ): Promise<InstanceOwnerRecoveryReceipt | null>;
  async function run(
    value: unknown,
    kind: "lookup" | "issue" | "read",
    options: ReadOptions & { dispatched?: () => void },
  ) {
    const cleanup = new AbortController(),
      deadline = AbortSignal.timeout(15_000),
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
      const request = parseInstanceOwnerRecoveryRequest(
        value,
        connection.projectReference,
      );
      if (request.command !== `instance-owner-recovery.${kind}`)
        throw platformError("invalid_input");
      requestId = request.requestId;
      const body = JSON.stringify(request),
        bytes = new TextEncoder().encode(body);
      const oversized = bytes.byteLength > 16_384;
      bytes.fill(0);
      if (oversized) throw platformError("invalid_input", requestId);
      if (kind === "issue") observeDispatch?.();
      if (signal.aborted) throw platformError("cancelled", requestId);
      dispatched = true;
      response = await interruptible<Response>(
        fetch(url, {
          method: "POST",
          headers: {
            apikey: connection.publishableKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body,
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
        throw new Error("Unconfirmed recovery response");
      const resultBytes = await boundedBody(response, 16_384, signal);
      let result: unknown;
      try {
        result = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(resultBytes),
        );
      } finally {
        resultBytes.fill(0);
      }
      if (signal.aborted) throw new Error("Interrupted recovery response");
      if (response.status !== 200) {
        const failure = platformErrorSchema.safeParse(result);
        if (
          response.status >= 400 &&
          response.status <= 599 &&
          failure.success &&
          (failure.data.requestId === undefined ||
            failure.data.requestId === requestId)
        )
          throw platformError(failure.data.code, requestId);
        throw new Error("Unconfirmed recovery outcome");
      }
      if (request.command === "instance-owner-recovery.lookup") {
        const lookup = parseInstanceOwnerRecoveryLookupResult(result);
        if (!matchesInstanceOwnerRecoveryLookup(request, lookup))
          throw new Error("Uncorrelated recovery lookup");
        return lookup;
      }
      if (kind === "read" && result === null) return null;
      const receipt = parseInstanceOwnerRecoveryReceipt(result),
        original = instanceOwnerRecoveryIntent(
          request,
          connection.projectReference,
        );
      if (!matchesInstanceOwnerRecoveryReceipt(original, receipt))
        throw new Error("Uncorrelated recovery receipt");
      return receipt;
    } catch (error) {
      if (signal.aborted)
        throw platformError(
          kind === "issue" && dispatched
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
        kind === "issue" && dispatched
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
  return Object.freeze({
    lookup: (request, options) => run(request, "lookup", options),
    issue: (request, options) => run(request, "issue", options),
    read: (request, options) => run(request, "read", options),
  } satisfies InstanceOwnerRecoveryTransport);
}
