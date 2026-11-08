import { DomainError } from "@essential-budget/core/primitives";
import {
  bootstrapSchema,
  connectionContextSchema,
  sessionContextSchema,
  sameSession,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataTransport } from "./data-adapter.js";
import { boundedBody } from "./response-body.js";
import { interruptible } from "./async-request.js";
import { hostedUserCredential } from "./hosted-user.js";
import {
  dataHttpFailure,
  hostedDataConfiguration,
  hostedDataDestination,
} from "./hosted-data-policy.js";

const MAX_JSON_BYTES = 8 * 1024 * 1024;
interface HostedDataEffects {
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
  credentials(signal: AbortSignal): Promise<unknown>;
}

/** Uses only a publishable project key and the selected person's access token. */
export function createHostedDataTransport(
  input: unknown,
  effects: HostedDataEffects,
): DataTransport {
  const config = hostedDataConfiguration(input);
  let established: Readonly<SessionContext> | null = null;
  let bootstrapEpoch = Symbol();
  return {
    async execute(call) {
      let responseForCleanup: Response | undefined;
      const refresh = call.operation === "bootstrap.refresh";
      let epoch: symbol | undefined;
      try {
        const context =
          call.operation === "bootstrap"
            ? connectionContextSchema.safeParse(call.context)
            : sessionContextSchema.safeParse(call.context);
        if (!context.success) throw new DomainError("invalid_input");
        if (context.data.mode !== "hosted")
          throw new DomainError("capability_unavailable");
        if ("userId" in context.data && context.data.userId !== config.userId)
          throw new DomainError("unauthenticated");
        if (call.operation === "bootstrap") {
          established = null;
          bootstrapEpoch = Symbol();
        } else if (
          !established ||
          !sameSession(sessionContextSchema.parse(context.data), established)
        )
          throw new DomainError("cancelled");
        epoch = bootstrapEpoch;
        const url = hostedDataDestination(
          config.projectReference,
          call.operation,
        );
        const body = JSON.stringify(
          call.operation === "bootstrap" || refresh
            ? {}
            : { request: call.request },
        );
        if (new TextEncoder().encode(body).byteLength > MAX_JSON_BYTES)
          throw new DomainError("invalid_input");
        const credentials = await interruptible(
          effects.credentials(call.signal),
          call.signal,
        );
        const token = hostedUserCredential(
          credentials,
          config.userId,
          config.projectReference,
        );
        if (epoch !== bootstrapEpoch) throw new DomainError("cancelled");
        call.dispatched();
        const response = await interruptible(
          effects
            .fetch(url, {
              method: "POST",
              headers: {
                apikey: config.publishableKey,
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body,
              redirect: "error",
              credentials: "omit",
              cache: "no-store",
              signal: call.signal,
            })
            .then((received) => {
              if (call.signal.aborted)
                void received.body?.cancel().catch(() => {});
              return received;
            }),
          call.signal,
        );
        responseForCleanup = response;
        if (epoch !== bootstrapEpoch) throw new DomainError("cancelled");
        if (
          response.redirected ||
          response.url !== url ||
          (response.status >= 300 && response.status < 400)
        )
          throw new Error("Unexpected data response destination");
        if (response.status === 401 || response.status === 429)
          throw dataHttpFailure(response.status, null, call.operation);
        const bytes = await boundedBody(response, MAX_JSON_BYTES, call.signal);
        if (epoch !== bootstrapEpoch) throw new DomainError("cancelled");
        let value: unknown;
        try {
          if (
            response.headers
              .get("content-type")
              ?.split(";")[0]
              ?.trim()
              .toLowerCase() !== "application/json"
          )
            throw new Error("Expected JSON");
          value = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(bytes),
          );
        } catch {
          throw dataHttpFailure(response.status, null, call.operation);
        }
        if (response.status < 200 || response.status >= 300)
          throw dataHttpFailure(response.status, value, call.operation);
        // Bootstrap runs before a session context exists. Pin its subject to the
        // same credential selection before exposing it to the scope owner.
        if (call.operation === "bootstrap" || refresh) {
          const bootstrap = bootstrapSchema.safeParse(value);
          if (!bootstrap.success) throw new DomainError("retry_later");
          if (bootstrap.data.mode !== "hosted")
            throw new DomainError("capability_unavailable");
          const subject =
            bootstrap.data.state === "ready"
              ? bootstrap.data.user.id
              : bootstrap.data.userId;
          if (subject !== config.userId)
            throw new DomainError("unauthenticated");
          if (call.signal.aborted) throw new DomainError("cancelled");
          if (refresh) {
            // A prerequisite refresh shares the established lifetime with independent
            // reads. Failed or revoked refreshes still fence every earlier request.
            const expected = sessionContextSchema.parse(context.data);
            if (bootstrap.data.instanceId !== expected.instanceId)
              throw new DomainError("unauthenticated");
            if (bootstrap.data.state !== "ready") {
              established = null;
              bootstrapEpoch = Symbol();
              return value;
            }
          }
          if (bootstrap.data.state === "ready")
            established = Object.freeze(
              sessionContextSchema.parse({
                ...context.data,
                instanceId: bootstrap.data.instanceId,
                userId: subject,
              }),
            );
        }
        return value;
      } catch (error) {
        if (refresh && epoch !== undefined && epoch === bootstrapEpoch) {
          established = null;
          bootstrapEpoch = Symbol();
        }
        if (error instanceof DomainError) throw platformError(error.code);
        throw error;
      } finally {
        if (responseForCleanup?.body && !responseForCleanup.body.locked)
          void responseForCleanup.body.cancel().catch(() => {});
      }
    },
  };
}
