import {
  hostedConnectionSchema,
  sessionContextSchema,
  type HostedConnection,
  type SessionContext,
} from "@essential-budget/core";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  parseInstanceEmailConfigurationRequest,
  parseInstanceEmailConfigurationIntent,
  instanceEmailConfigurationIntent,
  parseInstanceEmailConfigurationStatus,
  parseInstanceEmailConfigurationReceipt,
  matchesInstanceEmailConfigurationReceipt,
  type InstanceEmailConfigurationStatus,
  type InstanceEmailConfigurationReceipt,
} from "@essential-budget/core/instance-email-configuration";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { hostedUserSession } from "./hosted-user.js";
import { boundedBody } from "./response-body.js";
import { interruptible } from "./async-request.js";

type ReadOptions = { signal: AbortSignal };
type WriteOptions = ReadOptions & { dispatched(): void };
export interface InstanceEmailConfigurationTransport {
  write(
    input: unknown,
    options: WriteOptions,
  ): Promise<Readonly<InstanceEmailConfigurationReceipt>>;
  status(
    options: ReadOptions,
  ): Promise<Readonly<InstanceEmailConfigurationStatus>>;
  read(
    input: unknown,
    options: ReadOptions,
  ): Promise<Readonly<InstanceEmailConfigurationReceipt> | null>;
}

/** One established administrator lifetime owns transient writes and public-only original reads. */
export function createHostedInstanceEmailConfiguration(input: {
  connection: HostedConnection;
  context: SessionContext;
  sessionId: string;
  lifetime: AbortSignal;
  credentials(signal: AbortSignal): Promise<unknown>;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
}): InstanceEmailConfigurationTransport {
  const selected = hostedConnectionSchema.safeParse(input.connection),
    owner = sessionContextSchema.safeParse(input.context),
    session = uuidSchema.safeParse(input.sessionId);
  if (
    !selected.success ||
    !owner.success ||
    !session.success ||
    owner.data.mode !== "hosted" ||
    owner.data.connectionId !== selected.data.id
  )
    throw platformError("invalid_input");
  const connection = Object.freeze(selected.data),
    context = Object.freeze(owner.data),
    sessionId = session.data,
    lifetime = input.lifetime;
  const credentials = input.credentials.bind(input),
    fetch = input.fetch.bind(input),
    url =
      hostedFileOrigin(connection.projectReference) +
      "/functions/v1/instance-email-configuration";
  function run(
    value: unknown,
    kind: "write",
    options: WriteOptions,
  ): Promise<Readonly<InstanceEmailConfigurationReceipt>>;
  function run(
    value: unknown,
    kind: "read",
    options: ReadOptions,
  ): Promise<Readonly<InstanceEmailConfigurationReceipt> | null>;
  function run(
    value: unknown,
    kind: "status",
    options: ReadOptions,
  ): Promise<Readonly<InstanceEmailConfigurationStatus>>;
  async function run(
    value: unknown,
    kind: "write" | "read" | "status",
    options: { signal: AbortSignal; dispatched?: () => void },
  ) {
    const controller = new AbortController(),
      cancel = () => controller.abort(),
      signals = [lifetime, options.signal];
    const observeDispatch = options.dispatched?.bind(options);
    let responseForCleanup: Response | undefined,
      timer: ReturnType<typeof setTimeout> | undefined;
    let dispatched = false,
      timedOut = false,
      requestId: string | undefined;
    try {
      for (const signal of signals) {
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
      }
      if (controller.signal.aborted) throw platformError("cancelled");
      const request =
        kind === "write" ? parseInstanceEmailConfigurationRequest(value) : null;
      const intent =
        request !== null
          ? instanceEmailConfigurationIntent(request)
          : kind === "read"
            ? parseInstanceEmailConfigurationIntent(value)
            : null;
      requestId = intent?.requestId;
      const operation =
        request ??
        (intent === null
          ? { command: "instance-email.status" }
          : { command: "instance-email.read", intent });
      const body = JSON.stringify(operation),
        bytes = new TextEncoder().encode(body);
      const oversized = bytes.byteLength > 32768;
      bytes.fill(0);
      if (oversized) throw platformError("invalid_input", requestId);
      timer = setTimeout(
        () => {
          timedOut = true;
          cancel();
        },
        kind === "write" ? 40_000 : 10_000,
      );
      const credential = hostedUserSession(
        await interruptible(credentials(controller.signal), controller.signal),
        context.userId,
        connection.projectReference,
      );
      if (credential.sessionId !== sessionId)
        throw platformError("unauthenticated");
      if (controller.signal.aborted) throw platformError("cancelled");
      if (kind === "write") observeDispatch?.();
      if (controller.signal.aborted) throw platformError("cancelled");
      dispatched = true;
      const response = await interruptible(
        fetch(url, {
          method: "POST",
          headers: {
            apikey: connection.publishableKey,
            Authorization: `Bearer ${credential.accessToken}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body,
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        }).then((received) => {
          if (controller.signal.aborted)
            void received.body?.cancel().catch(() => {});
          return received;
        }),
        controller.signal,
      );
      responseForCleanup = response;
      if (
        response.redirected ||
        response.url !== url ||
        (response.status >= 300 && response.status < 400) ||
        response.headers
          .get("content-type")
          ?.split(";")[0]
          ?.trim()
          .toLowerCase() !== "application/json" ||
        response.headers.get("cache-control")?.toLowerCase() !== "no-store"
      )
        throw new Error("Unexpected configuration response");
      const resultBytes = await boundedBody(response, 16384, controller.signal);
      let result: unknown;
      try {
        result = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(resultBytes),
        );
      } finally {
        resultBytes.fill(0);
      }
      if (controller.signal.aborted)
        throw new Error("Interrupted configuration response");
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
        throw new Error("Unconfirmed configuration result");
      }
      if (kind === "status") {
        const status = parseInstanceEmailConfigurationStatus(result);
        if (
          status.actorId !== context.userId ||
          status.instanceId !== context.instanceId
        )
          throw new Error("Uncorrelated configuration status");
        return status;
      }
      if (kind === "read" && result === null) return null;
      if (
        !matchesInstanceEmailConfigurationReceipt(
          intent,
          result,
          context.userId,
          context.instanceId,
        )
      )
        throw new Error("Uncorrelated configuration result");
      return parseInstanceEmailConfigurationReceipt(result);
    } catch (error) {
      if (controller.signal.aborted)
        throw platformError(
          kind === "write" && dispatched
            ? "transport_outcome_unknown"
            : timedOut
              ? "retry_later"
              : "cancelled",
          requestId,
        );
      const parsed = platformErrorSchema.safeParse(error);
      if (parsed.success) throw platformError(parsed.data.code, requestId);
      if (!dispatched && error instanceof DomainError)
        throw platformError(error.code, requestId);
      throw platformError(
        kind === "write" && dispatched
          ? "transport_outcome_unknown"
          : "retry_later",
        requestId,
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
      for (const signal of signals) signal.removeEventListener("abort", cancel);
      if (responseForCleanup?.body && !responseForCleanup.body.locked)
        void responseForCleanup.body.cancel().catch(() => {});
    }
  }
  return Object.freeze({
    write: (value: unknown, options: WriteOptions) =>
      run(value, "write", options),
    read: (value: unknown, options: ReadOptions) => run(value, "read", options),
    status: (options: ReadOptions) => run(undefined, "status", options),
  });
}
