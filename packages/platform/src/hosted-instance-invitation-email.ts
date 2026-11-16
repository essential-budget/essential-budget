import {
  hostedConnectionSchema,
  sessionContextSchema,
  type HostedConnection,
  type SessionContext,
} from "@essential-budget/core";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  parseInstanceInvitationEmailRequest,
  instanceInvitationEmailIntent,
  instanceInvitationEmailIntentSchema,
  instanceInvitationEmailReceiptSchema,
  matchesInstanceInvitationEmailReceipt,
  type InstanceInvitationEmailReceipt,
} from "@essential-budget/core/instance-invitation-email";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";
import { hostedUserSession } from "./hosted-user.js";
import { boundedBody } from "./response-body.js";
import { interruptible } from "./async-request.js";
import { databaseFailure } from "./database-errors.js";

export interface InstanceInvitationEmailTransport {
  send(
    input: unknown,
    options: { signal: AbortSignal; dispatched(): void },
  ): Promise<Readonly<InstanceInvitationEmailReceipt>>;
  read(
    input: unknown,
    options: { signal: AbortSignal },
  ): Promise<Readonly<InstanceInvitationEmailReceipt> | null>;
}

/** One established administrator session; original recovery is a read RPC and can never dispatch mail. */
export function createHostedInstanceInvitationEmail(input: {
  connection: HostedConnection;
  context: SessionContext;
  sessionId: string;
  lifetime: AbortSignal;
  credentials(signal: AbortSignal): Promise<unknown>;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
}): InstanceInvitationEmailTransport {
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
    origin = hostedFileOrigin(connection.projectReference);
  async function run(
    value: unknown,
    kind: "send" | "read",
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
        kind === "send" ? parseInstanceInvitationEmailRequest(value) : null;
      const parsed =
        request === null
          ? instanceInvitationEmailIntentSchema.safeParse(value)
          : instanceInvitationEmailIntentSchema.safeParse(
              instanceInvitationEmailIntent(
                request,
                instanceInvitationTokenDigest(request.token),
              ),
            );
      if (!parsed.success) throw platformError("invalid_input");
      const intent = Object.freeze(parsed.data);
      requestId = intent.requestId;
      const url =
        origin +
        (kind === "send"
          ? "/functions/v1/instance-invitation-email"
          : "/rest/v1/rpc/fn_instance_invitation_email_read");
      timer = setTimeout(
        () => {
          timedOut = true;
          cancel();
        },
        kind === "send" ? 40_000 : 10_000,
      );
      const credential = hostedUserSession(
        await interruptible(credentials(controller.signal), controller.signal),
        context.userId,
        connection.projectReference,
      );
      if (credential.sessionId !== sessionId)
        throw platformError("unauthenticated");
      if (controller.signal.aborted) throw platformError("cancelled");
      if (kind === "send") observeDispatch?.();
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
          body: JSON.stringify(kind === "send" ? request : { request: intent }),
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
        (kind === "send" &&
          response.headers.get("cache-control")?.toLowerCase() !== "no-store")
      )
        throw new Error("Unexpected email response");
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
        throw new Error("Interrupted email response");
      if (response.status !== 200) {
        if (kind === "send") {
          const failure = platformErrorSchema.safeParse(body);
          if (
            response.status >= 400 &&
            response.status <= 599 &&
            failure.success &&
            (failure.data.requestId === undefined ||
              failure.data.requestId === requestId)
          )
            throw platformError(failure.data.code, requestId);
        } else {
          if (response.status === 401)
            throw platformError("unauthenticated", requestId);
          if (response.status === 429)
            throw platformError("retry_later", requestId);
          if ([400, 403, 409].includes(response.status))
            throw databaseFailure(body, {
              authority: "user",
              operation: "read",
              requestId,
            });
        }
        throw new Error("Unconfirmed email result");
      }
      if (kind === "read" && body === null) return null;
      if (
        !matchesInstanceInvitationEmailReceipt(
          intent,
          body,
          context.userId,
          context.instanceId,
        )
      )
        throw new Error("Uncorrelated email result");
      return Object.freeze(instanceInvitationEmailReceiptSchema.parse(body));
    } catch (error) {
      if (controller.signal.aborted)
        throw platformError(
          kind === "send" && dispatched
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
        kind === "send" && dispatched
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
  return {
    async send(value, options) {
      const result = await run(value, "send", options);
      if (result === null) throw platformError("transport_outcome_unknown");
      return result;
    },
    read: (value, options) => run(value, "read", options),
  };
}
