import {
  hostedConnectionSchema,
  instanceAdmissionIntent,
  instanceAdmissionReceiptSchema,
  matchesPublicInstanceAdmissionReceipt,
  parseInstanceAdmissionRequest,
  uuidSchema,
  type HostedConnection,
  type InstanceAdmissionReceipt,
} from "@essential-budget/core";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { hostedUserSession } from "./hosted-user.js";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";

export interface InstanceAdmissionTransport {
  execute(
    request: unknown,
    options: { signal: AbortSignal; dispatched(): void },
  ): Promise<Readonly<InstanceAdmissionReceipt>>;
}

/** Pre-membership transport: a selected project and optional Auth session own its lifetime. */
export function createHostedInstanceAdmission(input: {
  connection: HostedConnection;
  lifetime: AbortSignal;
  auth: null | {
    userId: string;
    sessionId: string;
    credentials(signal: AbortSignal): Promise<unknown>;
  };
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
}): InstanceAdmissionTransport {
  const parsed = hostedConnectionSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  const connection = Object.freeze(parsed.data),
    lifetime = input.lifetime;
  const fetch = input.fetch.bind(input);
  if (
    input.auth !== null &&
    (!uuidSchema.safeParse(input.auth.userId).success ||
      !uuidSchema.safeParse(input.auth.sessionId).success)
  )
    throw platformError("invalid_input");
  const auth =
    input.auth === null
      ? null
      : {
          userId: input.auth.userId,
          sessionId: input.auth.sessionId,
          credentials: input.auth.credentials.bind(input.auth),
        };
  const url =
    hostedFileOrigin(connection.projectReference) +
    "/functions/v1/instance-admission";
  return {
    async execute(value, options) {
      const observeDispatch = options.dispatched.bind(options);
      const controller = new AbortController(),
        cancel = () => controller.abort();
      const signals = [lifetime, options.signal];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let response: Response | undefined;
      let dispatched = false;
      let timedOut = false;
      let requestId: string | undefined;
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        if (controller.signal.aborted) throw platformError("cancelled");
        const request = parseInstanceAdmissionRequest(value);
        requestId = request.requestId;
        if ((request.kind === "existing-account") !== (auth !== null))
          throw platformError("unauthenticated");
        const intent = instanceAdmissionIntent(
          request,
          connection,
          instanceInvitationTokenDigest(request.token),
          auth?.userId ?? null,
        );
        timer = setTimeout(() => {
          timedOut = true;
          cancel();
        }, 10_000);
        const headers: Record<string, string> = {
          apikey: connection.publishableKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        };
        if (auth) {
          const credentials = await interruptible(
            auth.credentials(controller.signal),
            controller.signal,
          );
          const session = hostedUserSession(
            credentials,
            auth.userId,
            connection.projectReference,
          );
          if (session.sessionId !== auth.sessionId)
            throw platformError("unauthenticated");
          headers.Authorization = `Bearer ${session.accessToken}`;
        }
        if (controller.signal.aborted) throw platformError("cancelled");
        observeDispatch();
        if (controller.signal.aborted) throw platformError("cancelled");
        dispatched = true;
        response = await interruptible<Response>(
          fetch(url, {
            method: "POST",
            headers,
            body: JSON.stringify(request),
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
            referrerPolicy: "no-referrer",
            signal: controller.signal,
          }).then((reply) => {
            if (controller.signal.aborted)
              void reply.body?.cancel().catch(() => {});
            return reply;
          }),
          controller.signal,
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
          throw platformError("transport_outcome_unknown");
        const bytes = await boundedBody(response, 16384, controller.signal);
        let body: unknown;
        try {
          body = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(bytes),
          );
        } finally {
          bytes.fill(0);
        }
        if (controller.signal.aborted)
          throw platformError("transport_outcome_unknown");
        if (response.status !== 200) {
          const error = platformErrorSchema.safeParse(body);
          if (
            response.status >= 400 &&
            response.status <= 599 &&
            error.success &&
            (error.data.requestId === undefined ||
              error.data.requestId === request.requestId)
          )
            throw platformError(error.data.code, request.requestId);
          throw platformError("transport_outcome_unknown");
        }
        if (!matchesPublicInstanceAdmissionReceipt(intent, body))
          throw platformError("transport_outcome_unknown");
        return Object.freeze(instanceAdmissionReceiptSchema.parse(body));
      } catch (error) {
        if (controller.signal.aborted)
          throw platformError(
            dispatched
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
          dispatched ? "transport_outcome_unknown" : "retry_later",
          requestId,
        );
      } finally {
        clearTimeout(timer);
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        controller.abort();
        if (response?.body && !response.body.locked)
          void response.body.cancel().catch(() => {});
      }
    },
  };
}
